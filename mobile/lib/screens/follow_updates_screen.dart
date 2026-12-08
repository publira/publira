import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/age_rated_visibility.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/episode_cover.dart';
import 'package:publira/catalog/paged_series_sliver.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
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

class _FollowUpdatesListState extends State<_FollowUpdatesList> {
  final _pager = CatalogPager<FollowUpdateItem, Null>(_nothingAsked);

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
      return;
    }
    _pager.restart((token) async {
      final page = await catalog.listFollowUpdates(
        limit: _pageSize,
        locale: locale,
        token: token,
      );
      return CatalogPageRead(items: page.updates, nextToken: page.nextToken);
    });
  }

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  /// Reads the list again from the top, since the screen stays mounted while
  /// the reader follows something on another tab.
  Future<void> _refresh() => _pager.refresh();

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    if (!AuthScope.of(context).isSignedIn) {
      return CatalogMessage(
        key: const ValueKey('follow-updates-signed-out'),
        message: messages.followUpdatesSignInPrompt,
        actionKey: const ValueKey('follow-updates-sign-in'),
        actionLabel: messages.commonSignIn,
        onAction: () => context.pushInTab(AppRoutes.signIn),
      );
    }
    return ListenableBuilder(
      listenable: _pager,
      builder: (context, _) {
        // A session the API refuses is refused for every page, so it takes
        // the whole screen, where the way out is to sign in again.
        final failure =
            _pager.failure ??
            (_pager.moreFailure?.kind == CatalogFailureKind.sessionExpired
                ? _pager.moreFailure
                : null);
        if (failure != null) {
          final signIn = failure.kind == CatalogFailureKind.sessionExpired;
          return CatalogMessage(
            key: const ValueKey('follow-updates-error'),
            message: catalogFailureCopy(
              messages,
              failure,
              messages.followUpdatesFailed,
            ),
            actionKey: ValueKey(
              signIn ? 'follow-updates-sign-in' : 'follow-updates-retry',
            ),
            actionLabel: signIn ? messages.commonSignIn : messages.commonRetry,
            onAction: signIn
                ? () => context.pushInTab(AppRoutes.signIn)
                : _pager.restart,
            failure: failure,
          );
        }
        final read = _pager.items;
        if (read == null) {
          return const Center(
            key: ValueKey('follow-updates-loading'),
            child: CircularProgressIndicator(),
          );
        }
        final hasFooter = _pager.hasFooter;
        // A list whose every row was left out is not an empty one, so the
        // empty message waits for one that holds nothing.
        if (read.isEmpty && !hasFooter) {
          return RefreshIndicator(
            onRefresh: _refresh,
            // Scrollable so the pull that reads the list again still starts.
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                CatalogMessage(
                  key: const ValueKey('follow-updates-empty'),
                  message: messages.followUpdatesEmpty,
                ),
              ],
            ),
          );
        }
        final updates = ageRatedVisible(
          context,
          read,
          (item) => item.series.ageRating,
        );
        return RefreshIndicator(
          onRefresh: _refresh,
          child: ReadableScrollPadding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            builder: (context, padding) => ListView.separated(
              key: const ValueKey('follow-updates-list'),
              physics: const AlwaysScrollableScrollPhysics(),
              padding: padding,
              itemCount: updates.length + (hasFooter ? 1 : 0),
              separatorBuilder: (context, index) => const Divider(height: 1),
              itemBuilder: (context, index) {
                if (index >= updates.length - readAheadRows) {
                  _pager.readMore();
                }
                if (index == updates.length) {
                  return PageFooter(
                    sectionKey: 'follow-updates-more',
                    message: _pager.moreFailure == null
                        ? null
                        : catalogFailureCopy(
                            messages,
                            _pager.moreFailure,
                            messages.followUpdatesFailed,
                          ),
                    onRetry: _pager.retryMore,
                    failure: _pager.moreFailure,
                  );
                }
                return _FollowUpdateRow(update: updates[index]);
              },
            ),
          ),
        );
      },
    );
  }
}

class _FollowUpdateRow extends StatelessWidget {
  const _FollowUpdateRow({required this.update});

  final FollowUpdateItem update;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final series = update.series;
    final episode = update.episode;
    final title = [
      '#${messages.formatInteger(episode.orderIndex)}',
      if (episode.title.isNotEmpty) episode.title,
    ].join(' ');
    return ListTile(
      key: ValueKey('follow-updates-row-${episode.id}'),
      isThreeLine: true,
      leading: EpisodeCover(
        episodeId: episode.id,
        variants: episode.eyeCatchVariants,
        seriesVariants: series.eyeCatchVariants,
        requestHeaders: series.imageRequestHeaders,
      ),
      title: AutospacedText(title, locale: episode.textLocale),
      // Two lines rather than one joined text: the title is set in the
      // language it was served in, and the date in the app's.
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (series.title.isNotEmpty)
            AutospacedText(series.title, locale: series.textLocale),
          if (update.publishedAt case final publishedAt?)
            AutospacedText(
              messages.followUpdatesPublishedAt(
                date: messages.formatDateTime(publishedAt),
              ),
            ),
        ],
      ),
      trailing: AutospacedTooltip(
        message: messages.followUpdatesOpenSeries,
        child: IconButton(
          key: ValueKey('follow-updates-series-${episode.id}'),
          icon: const Icon(Icons.library_books_outlined),
          onPressed: () =>
              context.pushInTab(AppRoutes.seriesDetailPath(series.id)),
        ),
      ),
      onTap: () =>
          context.pushInTab(AppRoutes.episodeViewerPath(series.id, episode.id)),
    );
  }
}

/// What the list reads before anyone is signed in to read it for.
Future<CatalogPageRead<FollowUpdateItem, Null>?> _nothingAsked(
  String token,
) async => const CatalogPageRead(items: []);
