import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/age_rated_visibility.dart';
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

/// How many finished episodes one page asks for, the API's own default.
const _finishedPageSize = 20;

/// The most series one page of `ListMyRecentSeries` holds. Whether a series
/// has an episode in progress is only known once it is read, so the whole page
/// is asked for and the series without one are dropped from it.
const _recentSeriesPageSize = 100;

/// The episodes the reader left partway, then every episode they have
/// finished, most recent first in both. Both are read from the API, so an
/// episode read on the site or on another device is here too.
///
/// A row opens its episode, which the viewer opens on the page the reader
/// stopped on, and the button beside it opens the series.
class ReadingHistoryScreen extends StatelessWidget {
  const ReadingHistoryScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: AutospacedText(AppMessages.of(context).readingHistoryTitle),
      ),
      body: const SafeArea(child: _ReadingHistoryList()),
    );
  }
}

class _ReadingHistoryList extends StatefulWidget {
  const _ReadingHistoryList();

  @override
  State<_ReadingHistoryList> createState() => _ReadingHistoryListState();
}

class _ReadingHistoryListState extends State<_ReadingHistoryList> {
  final _inProgress = CatalogPager<_InProgressItem, Null>(_nothingAsked);
  final _finished = CatalogPager<EpisodeReadItem, Null>(_nothingAsked);

  late final Listenable _pagers = Listenable.merge([_inProgress, _finished]);

  CatalogRepository? _catalog;
  String? _readerId;
  String? _locale;

  /// The viewer sends what the reader read without waiting for it, the last
  /// page as it goes away, so a write can land after the reader is back here.
  StreamSubscription<void>? _progressWrites;

  /// How many screens opened from here the reader has not come back from yet.
  /// What is read in them is read back once, on the return, rather than at
  /// every page turned.
  var _screensOpen = 0;

  /// Whether this tab is the one on screen.
  var _active = true;

  /// Whether something was read on another tab since the lists were.
  var _stale = false;

  /// Reads the lists again whenever the reader, the locale, or the repository
  /// changes: the history is one reader's own, its titles are in the app's
  /// language, and the tokens under it belong to the repository that answered
  /// them.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final catalog = CatalogScope.of(context);
    final readerId = AuthScope.of(context).session?.userPublicId ?? '';
    final locale = Localizations.localeOf(context).toLanguageTag();
    _active = AppTabScope.isActive(context);
    if (!identical(catalog, _catalog)) {
      unawaited(_progressWrites?.cancel());
      _progressWrites = catalog.readingProgressWrites.listen(
        (_) => _onProgressWritten(),
      );
    }
    if (identical(catalog, _catalog) &&
        readerId == _readerId &&
        locale == _locale) {
      if (_active && _stale && _screensOpen == 0) {
        unawaited(_reread());
      }
      return;
    }
    _catalog = catalog;
    _readerId = readerId;
    _locale = locale;
    _stale = false;
    if (readerId.isEmpty) {
      _inProgress.clear();
      _finished.clear();
      return;
    }
    _inProgress.restart((token) async {
      final page = await catalog.listRecentSeries(
        limit: _recentSeriesPageSize,
        locale: locale,
        token: token,
      );
      return CatalogPageRead(
        items: [
          for (final item in page.series)
            if (item.position case final position?)
              (series: item.series, episode: item.episode, position: position),
        ],
      );
    });
    _finished.restart((token) async {
      final page = await catalog.listEpisodeReads(
        limit: _finishedPageSize,
        locale: locale,
        token: token,
      );
      return CatalogPageRead(items: page.reads, nextToken: page.nextToken);
    });
  }

  @override
  void dispose() {
    unawaited(_progressWrites?.cancel());
    _inProgress.dispose();
    _finished.dispose();
    super.dispose();
  }

  void _restart() {
    _inProgress.restart();
    _finished.restart();
  }

  Future<void> _refresh() =>
      Future.wait([_inProgress.refresh(), _finished.refresh()]);

  /// Reads both lists again behind the rows on screen.
  Future<void> _reread() async {
    if (_readerId?.isEmpty ?? true) {
      return;
    }
    _stale = false;
    await Future.wait([
      _inProgress.reread(),
      // An episode finished since goes to the top, and one read again stays
      // where it was, so the same first row is the same list.
      _finished.reread(
        isUnchanged: (items, page) =>
            items.firstOrNull?.episode.id == page.firstOrNull?.episode.id,
      ),
    ]);
  }

  void _onProgressWritten() {
    if (_screensOpen > 0) {
      return;
    }
    if (_active) {
      unawaited(_reread());
    } else {
      _stale = true;
    }
  }

  /// Opens [location], and reads the lists again once the reader is back.
  Future<void> _open(String location) async {
    _screensOpen++;
    try {
      await context.pushInTab<void>(location);
    } finally {
      _screensOpen--;
    }
    if (mounted && _screensOpen == 0) {
      await _reread();
    }
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    if (!AuthScope.of(context).isSignedIn) {
      return CatalogMessage(
        key: const ValueKey('reading-history-signed-out'),
        message: messages.readingHistorySignInPrompt,
        actionKey: const ValueKey('reading-history-sign-in'),
        actionLabel: messages.commonSignIn,
        onAction: () => context.pushInTab(AppRoutes.signIn),
      );
    }
    return ListenableBuilder(
      listenable: _pagers,
      builder: (context, _) => _buildLists(context, messages),
    );
  }

  Widget _buildLists(BuildContext context, AppMessages messages) {
    final inProgressRead = _inProgress.items;
    final inProgressFailure = _inProgress.failure;
    final finishedRead = _finished.items;
    final finishedFailure = _finished.failure;
    // Waits for both, so the episodes in progress do not push the finished
    // ones down from under a finger.
    if ((inProgressRead == null && inProgressFailure == null) ||
        (finishedRead == null && finishedFailure == null)) {
      return const Center(
        key: ValueKey('reading-history-loading'),
        child: CircularProgressIndicator(),
      );
    }
    final hasFooter = _finished.hasFooter;
    final hasNoRows =
        (inProgressRead?.isEmpty ?? true) &&
        (finishedRead?.isEmpty ?? true) &&
        !hasFooter;
    final failure = finishedFailure ?? inProgressFailure;
    if (hasNoRows && failure != null) {
      return CatalogMessage(
        key: const ValueKey('reading-history-error'),
        message: catalogFailureCopy(
          messages,
          failure,
          messages.readingHistoryFailed,
        ),
        actionKey: const ValueKey('reading-history-retry'),
        actionLabel: messages.commonRetry,
        onAction: _restart,
        failure: failure,
      );
    }
    // A list whose every row was left out is not an empty one, so the empty
    // message waits for one that holds nothing.
    if (hasNoRows) {
      return RefreshIndicator(
        onRefresh: _refresh,
        // Scrollable so the pull that reads the list again still starts.
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          children: [
            CatalogMessage(
              key: const ValueKey('reading-history-empty'),
              message: messages.readingHistoryEmpty,
            ),
          ],
        ),
      );
    }
    final inProgress = ageRatedVisible(
      context,
      inProgressRead ?? const <_InProgressItem>[],
      (item) => item.series.ageRating,
    );
    final finished = ageRatedVisible(
      context,
      finishedRead ?? const <EpisodeReadItem>[],
      (item) => item.series.ageRating,
    );
    return RefreshIndicator(
      onRefresh: _refresh,
      child: ReadableScrollPadding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        builder: (context, padding) => CustomScrollView(
          key: const ValueKey('reading-history-list'),
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            SliverPadding(
              padding: padding,
              sliver: SliverMainAxisGroup(
                slivers: [
                  if (inProgress.isNotEmpty || inProgressFailure != null)
                    _SectionHeading(messages.readingHistoryInProgressHeading),
                  if (inProgressFailure != null)
                    SliverToBoxAdapter(
                      child: RetryRow(
                        sectionKey: 'reading-history-in-progress',
                        message: catalogFailureCopy(
                          messages,
                          inProgressFailure,
                          messages.catalogContinueFailed,
                        ),
                        onRetry: _inProgress.restart,
                        failure: inProgressFailure,
                      ),
                    )
                  else
                    _inProgressRows(messages, inProgress),
                  if (finished.isNotEmpty || finishedFailure != null)
                    _SectionHeading(messages.readingHistoryFinishedHeading),
                  if (finishedFailure != null)
                    SliverToBoxAdapter(
                      child: RetryRow(
                        sectionKey: 'reading-history-finished',
                        message: catalogFailureCopy(
                          messages,
                          finishedFailure,
                          messages.readingHistoryFailed,
                        ),
                        onRetry: _finished.restart,
                        failure: finishedFailure,
                      ),
                    )
                  else
                    _finishedRows(messages, finished, hasFooter: hasFooter),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _inProgressRows(AppMessages messages, List<_InProgressItem> items) {
    return SliverList.separated(
      itemCount: items.length,
      separatorBuilder: (context, index) => const Divider(height: 1),
      itemBuilder: (context, index) {
        final (:series, :episode, :position) = items[index];
        return _ReadingHistoryRow(
          key: ValueKey('reading-history-in-progress-${episode.id}'),
          series: series,
          episode: episode,
          standing: messages.readingHistoryInProgressPage(
            count: position.pageCount,
            page: position.pageIndex + 1,
          ),
          onOpen: _open,
        );
      },
    );
  }

  Widget _finishedRows(
    AppMessages messages,
    List<EpisodeReadItem> reads, {
    required bool hasFooter,
  }) {
    return SliverList.separated(
      itemCount: reads.length + (hasFooter ? 1 : 0),
      separatorBuilder: (context, index) => const Divider(height: 1),
      itemBuilder: (context, index) {
        if (index >= reads.length - readAheadRows) {
          _finished.readMore();
        }
        if (index == reads.length) {
          return PageFooter(
            sectionKey: 'reading-history-more',
            message: _finished.moreFailure == null
                ? null
                : catalogFailureCopy(
                    messages,
                    _finished.moreFailure,
                    messages.readingHistoryFailed,
                  ),
            onRetry: _finished.retryMore,
            failure: _finished.moreFailure,
          );
        }
        final read = reads[index];
        return _ReadingHistoryRow(
          key: ValueKey('reading-history-row-${read.episode.id}'),
          series: read.series,
          episode: read.episode,
          standing: switch (read.readAt) {
            final readAt? => messages.readingHistoryFinishedAt(
              date: messages.formatDateTime(readAt),
            ),
            null => null,
          },
          onOpen: _open,
        );
      },
    );
  }
}

/// An episode the reader opened and has not finished. The API offers an
/// episode for every series they are in the middle of, and only a saved
/// position tells one they opened from the next one after an episode they
/// finished.
typedef _InProgressItem = ({
  SeriesItem series,
  EpisodeItem episode,
  SavedPosition position,
});

class _SectionHeading extends StatelessWidget {
  const _SectionHeading(this.heading);

  final String heading;

  @override
  Widget build(BuildContext context) {
    return SliverToBoxAdapter(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
        child: Semantics(
          header: true,
          child: AutospacedText(
            heading,
            style: Theme.of(context).textTheme.titleMedium,
          ),
        ),
      ),
    );
  }
}

class _ReadingHistoryRow extends StatelessWidget {
  const _ReadingHistoryRow({
    super.key,
    required this.series,
    required this.episode,
    required this.standing,
    required this.onOpen,
  });

  final SeriesItem series;
  final EpisodeItem episode;

  /// How far the reader got: the page they stopped on, or when they finished.
  final String? standing;

  final void Function(String location) onOpen;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final standing = this.standing;
    final title = [
      '#${messages.formatInteger(episode.orderIndex)}',
      if (episode.title.isNotEmpty) episode.title,
    ].join(' ');
    return ListTile(
      isThreeLine: true,
      leading: EpisodeCover(
        episodeId: episode.id,
        variants: episode.eyeCatchVariants,
        seriesVariants: series.eyeCatchVariants,
        requestHeaders: series.imageRequestHeaders,
      ),
      title: AutospacedText(title, locale: episode.textLocale),
      // Two lines rather than one joined text: the title is set in the
      // language it was served in, and the line under it in the app's.
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (series.title.isNotEmpty)
            AutospacedText(series.title, locale: series.textLocale),
          if (standing != null) AutospacedText(standing),
        ],
      ),
      trailing: AutospacedTooltip(
        message: messages.readingHistoryOpenSeries,
        child: IconButton(
          key: ValueKey('reading-history-series-${episode.id}'),
          icon: const Icon(Icons.library_books_outlined),
          onPressed: () => onOpen(AppRoutes.seriesDetailPath(series.id)),
        ),
      ),
      onTap: () => onOpen(AppRoutes.episodeViewerPath(series.id, episode.id)),
    );
  }
}

/// What a list reads before anyone is signed in to read it for.
Future<CatalogPageRead<T, Null>?> _nothingAsked<T>(String token) async =>
    CatalogPageRead(items: List<T>.empty());
