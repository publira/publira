import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/episode_row.dart';
import 'package:publira/catalog/episode_row_marks.dart';
import 'package:publira/catalog/paged_list.dart';
import 'package:publira/catalog/reread_on_return.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

/// How many episodes one page of the list asks for, the API's own default.
const _pageSize = 20;

/// The episodes published in the series and by the authors the reader follows,
/// most recently published first, read from the same follow record the site's
/// My Page shows.
///
/// A row opens its episode, and the button beside it opens the series.
class FollowUpdatesScreen extends StatelessWidget {
  const FollowUpdatesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: AutospacedText(AppMessages.of(context).followUpdatesTitle),
      ),
      body: const SafeArea(child: _FollowUpdatesList()),
    );
  }
}

class _FollowUpdatesList extends StatefulWidget {
  const _FollowUpdatesList();

  @override
  State<_FollowUpdatesList> createState() => _FollowUpdatesListState();
}

class _FollowUpdatesListState extends State<_FollowUpdatesList>
    with RereadOnReturn {
  late final _pager = CatalogPager<FollowUpdateItem, Null, CatalogFailure>(
    _readPage,
  );

  CatalogRepository? _catalog;
  String? _readerId;
  String? _locale;

  /// Reads the list again whenever the reader, the locale, or the repository
  /// changes: what is followed is one reader's own, its titles are in the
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
    } else {
      _pager.restart();
    }
  }

  Future<CatalogPageRead<FollowUpdateItem, Null>> _readPage(
    String token,
  ) async {
    final page = await _catalog!.listFollowUpdates(
      limit: _pager.limitFor(token, pageSize: _pageSize),
      locale: _locale!,
      token: token,
    );
    return CatalogPageRead(items: page.updates, nextToken: page.nextToken);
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
    return ListenableBuilder(
      listenable: _pager,
      builder: (context, child) => EpisodeRowPricing(
        episodes: [
          for (final update in _pager.items ?? const <FollowUpdateItem>[])
            (episode: update.episode, access: update.access),
        ],
        onWindowEnd: () => unawaited(reread()),
        child: child!,
      ),
      child: PagedList(
        pager: _pager,
        sectionKey: 'follow-updates',
        listKey: const ValueKey('follow-updates-list'),
        emptyMessage: messages.followUpdatesEmpty,
        failureCopy: (failure) =>
            catalogFailureCopy(messages, failure, messages.followUpdatesFailed),
        readable: true,
        signInPrompt: messages.followUpdatesSignInPrompt,
        // The screen stays mounted while the reader follows something on
        // another tab, so what they followed appears once they ask for it.
        onRefresh: _pager.refresh,
        ageRatingOf: (update) => update.series.ageRating,
        itemBuilder: (update) => EpisodeRow(
          key: ValueKey('follow-updates-row-${update.episode.id}'),
          series: update.series,
          episode: update.episode,
          detail: switch (update.publishedAt) {
            final publishedAt? => messages.followUpdatesPublishedAt(
              date: messages.formatDateTime(publishedAt),
            ),
            null => null,
          },
          marks: EpisodeRowMarks(
            episode: update.episode,
            access: update.access,
            finished: update.finished,
          ),
          finished: update.finished,
          trailing: AutospacedTooltip(
            message: messages.followUpdatesOpenSeries,
            child: IconButton(
              key: ValueKey('follow-updates-series-${update.episode.id}'),
              icon: const Icon(Icons.library_books_outlined),
              onPressed: () =>
                  openAndReread(AppRoutes.seriesDetailPath(update.series.id)),
            ),
          ),
          onOpen: openAndReread,
        ),
      ),
    );
  }
}
