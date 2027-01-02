import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/age_rated_visibility.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/episode_row_marks.dart';
import 'package:publira/catalog/eye_catch.dart';
import 'package:publira/catalog/eye_catch_cover.dart';
import 'package:publira/catalog/paged_rows.dart';
import 'package:publira/catalog/reread_on_return.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// How many series one page of the list asks for, the API's own default.
const _pageSize = 20;

/// The series the reader is in the middle of, newest activity first, each
/// opening the episode the API names to continue from.
///
/// It is the catalog's continue-reading row as a whole list, read from
/// `ListMyRecentSeries` one cursor page at a time. The API answers it for a
/// session alone, so a guest is offered the way to sign in instead.
class ContinueReadingList extends StatefulWidget {
  const ContinueReadingList({super.key});

  @override
  State<ContinueReadingList> createState() => _ContinueReadingListState();
}

class _ContinueReadingListState extends State<ContinueReadingList>
    with RereadOnReturn {
  final _pager = CatalogPager<RecentSeriesItem, Null, CatalogFailure>(
    _nothingAsked,
  );

  CatalogRepository? _catalog;
  String? _readerId;
  String? _locale;

  /// Reads the list again whenever the reader, the locale, or the repository
  /// changes: the list is one reader's own history, its titles are in the
  /// app's language, and the tokens under it belong to the repository that
  /// answered them.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final catalog = CatalogScope.of(context);
    final readerId = AuthScope.of(context).session?.userPublicId ?? '';
    final locale = Localizations.localeOf(context).toLanguageTag();
    if (identical(catalog, _catalog) &&
        readerId == _readerId &&
        locale == _locale) {
      return;
    }
    _catalog = catalog;
    _readerId = readerId;
    _locale = locale;
    if (readerId.isEmpty) {
      _pager.clear();
      return;
    }
    _pager.restart((token) async {
      final page = await catalog.listRecentSeries(
        limit: _pager.limitFor(token, pageSize: _pageSize),
        locale: locale,
        token: token,
      );
      return CatalogPageRead(items: page.series, nextToken: page.nextToken);
    });
  }

  @override
  Future<void> reread() async {
    if (_readerId?.isNotEmpty ?? false) {
      await _pager.reread();
    }
  }

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    if (!AuthScope.of(context).isSignedIn) {
      return CatalogMessage(
        key: const ValueKey('library-continue-signed-out'),
        message: messages.libraryContinueSignInPrompt,
        actionKey: const ValueKey('library-continue-sign-in'),
        actionLabel: messages.commonSignIn,
        onAction: () => context.pushInTab(AppRoutes.signIn),
      );
    }
    return ListenableBuilder(
      listenable: _pager,
      builder: (context, _) {
        final failure = _pager.failure;
        if (failure != null) {
          return CatalogMessage(
            key: const ValueKey('library-continue-error'),
            message: catalogFailureCopy(
              messages,
              failure,
              messages.catalogContinueFailed,
            ),
            actionKey: const ValueKey('library-continue-retry'),
            actionLabel: messages.commonRetry,
            onAction: _pager.restart,
            failure: failure,
          );
        }
        final read = _pager.items;
        if (read == null) {
          return const Center(
            key: ValueKey('library-continue-loading'),
            child: CircularProgressIndicator(),
          );
        }
        // A list whose every row was left out is not an empty one, so the
        // empty message waits for one that holds nothing.
        if (read.isEmpty && !_pager.hasFooter) {
          return CatalogMessage(
            key: const ValueKey('library-continue-empty'),
            message: messages.libraryContinueEmpty,
          );
        }
        final items = ageRatedVisible(
          context,
          read,
          (item) => item.series.ageRating,
        );
        final rows = PagedRows(
          pager: _pager,
          items: items,
          columns: columnCount(context),
          sectionKey: 'library-continue-more',
          failureCopy: (failure) => catalogFailureCopy(
            messages,
            failure,
            messages.commonMoreSeriesFailed,
          ),
          itemBuilder: (item) =>
              _ContinueReadingRow(item: item, onOpen: openAndReread),
        );
        return EpisodeRowPricing(
          episodes: [
            for (final item in items)
              (episode: item.episode, access: item.access),
          ],
          onWindowEnd: () => unawaited(reread()),
          child: ListView.separated(
            key: const ValueKey('library-continue-list'),
            padding: const EdgeInsets.symmetric(vertical: 8),
            itemCount: rows.count,
            separatorBuilder: (context, index) => const Divider(height: 1),
            itemBuilder: rows.build,
          ),
        );
      },
    );
  }
}

class _ContinueReadingRow extends StatelessWidget {
  const _ContinueReadingRow({required this.item, required this.onOpen});

  final RecentSeriesItem item;

  /// Opens the location of the episode.
  final ValueChanged<String> onOpen;

  @override
  Widget build(BuildContext context) {
    final series = item.series;
    final episode = item.episode;
    return ListTile(
      key: ValueKey('library-continue-${series.id}'),
      // The width a 3:4 cover can take inside the leading slot, as the
      // catalog's rows use.
      leading: SizedBox(
        width: 42,
        child: EyeCatchCover(
          kind: 'series',
          id: series.id,
          variants: series.eyeCatchVariants,
          requestHeaders: series.imageRequestHeaders,
          preferredTypes: const [eyeCatchPortrait],
          aspectRatio: 3 / 4,
        ),
      ),
      title: AutospacedText(series.title, locale: series.textLocale),
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (episode.title.isNotEmpty)
            AutospacedText(
              episode.title,
              locale: episode.textLocale,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          EpisodeRowMarks(episode: episode, access: item.access),
        ],
      ),
      trailing: const Icon(Icons.chevron_right),
      onTap: () => onOpen(AppRoutes.episodeViewerPath(series.id, episode.id)),
    );
  }
}

/// What the list reads before anyone is signed in to read it for.
Future<CatalogPageRead<RecentSeriesItem, Null>?> _nothingAsked(
  String token,
) async => const CatalogPageRead(items: []);
