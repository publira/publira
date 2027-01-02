import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/age_rated_visibility.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/episode_row.dart';
import 'package:publira/catalog/paged_rows.dart';
import 'package:publira/catalog/reread_on_return.dart';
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
/// stopped on, and the menu beside it opens the series or takes the episode
/// out of the history. The app bar clears the whole history.
class ReadingHistoryScreen extends StatefulWidget {
  const ReadingHistoryScreen({super.key});

  @override
  State<ReadingHistoryScreen> createState() => _ReadingHistoryScreenState();
}

class _ReadingHistoryScreenState extends State<ReadingHistoryScreen>
    with RereadOnReturn {
  final _inProgress = CatalogPager<_InProgressItem, Null, CatalogFailure>(
    _nothingAsked,
  );
  final _finished = CatalogPager<EpisodeReadItem, Null, CatalogFailure>(
    _nothingAsked,
  );

  late final Listenable _pagers = Listenable.merge([_inProgress, _finished]);

  CatalogRepository? _catalog;
  String? _readerId;
  String? _locale;

  /// Public ids of the episodes being taken out of the history.
  final _removing = <String>{};

  var _clearing = false;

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
    if (identical(catalog, _catalog) &&
        readerId == _readerId &&
        locale == _locale) {
      return;
    }
    _catalog = catalog;
    if (readerId != _readerId) {
      _removing.clear();
      _clearing = false;
    }
    _readerId = readerId;
    _locale = locale;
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

  @override
  Future<void> reread() async {
    if (_readerId?.isEmpty ?? true) {
      return;
    }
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

  Future<void> _remove(SeriesItem series, EpisodeItem episode) async {
    final messages = AppMessages.of(context);
    setState(() => _removing.add(episode.id));
    final removed = await _erase(
      (catalog) => catalog.removeFromReadingHistory(
        series.id,
        episode.id,
        episodeInternalId: episode.internalId,
      ),
      done: messages.readingHistoryRemoved(
        title: episodeRowTitle(messages, episode),
      ),
      failed: messages.readingHistoryRemoveFailed,
    );
    if (removed == null) {
      return;
    }
    setState(() => _removing.remove(episode.id));
    if (removed) {
      _inProgress.removeWhere((item) => item.episode.id == episode.id);
      _finished.removeWhere((read) => read.episode.id == episode.id);
    }
  }

  Future<void> _clear() async {
    final messages = AppMessages.of(context);
    final readerId = _readerId;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        key: const ValueKey('reading-history-clear-dialog'),
        title: AutospacedText(messages.readingHistoryClearConfirmTitle),
        content: AutospacedText(messages.readingHistoryClearConfirmDescription),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: AutospacedText(messages.commonCancel),
          ),
          FilledButton(
            key: const ValueKey('reading-history-clear-confirm'),
            onPressed: () => Navigator.of(context).pop(true),
            child: AutospacedText(messages.readingHistoryClear),
          ),
        ],
      ),
    );
    // Another reader's history stands here when the session changed under the
    // dialog, and nobody has confirmed clearing that one.
    if (confirmed != true || !mounted || readerId != _readerId) {
      return;
    }
    setState(() => _clearing = true);
    final cleared = await _erase(
      (catalog) => catalog.clearReadingHistory(),
      done: messages.readingHistoryCleared,
      failed: messages.readingHistoryClearFailed,
    );
    if (cleared == null) {
      return;
    }
    setState(() => _clearing = false);
    if (cleared) {
      _inProgress.empty();
      _finished.empty();
    }
  }

  /// Runs [erase] and tells the reader how it went, [done] or why not with
  /// [failed] for a refusal that has no closer words. Answers whether it went
  /// through, or `null` once the screen no longer shows the history of the
  /// reader who asked, who is told nothing.
  Future<bool?> _erase(
    Future<void> Function(CatalogRepository catalog) erase, {
    required String done,
    required String failed,
  }) async {
    final messages = AppMessages.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final readerId = _readerId;
    CatalogFailure? failure;
    try {
      await erase(_catalog!);
    } on CatalogFailure catch (error) {
      failure = error;
    }
    if (!mounted || readerId != _readerId) {
      return null;
    }
    messenger.showSnackBar(
      SnackBar(
        content: AutospacedText(
          failure == null
              ? done
              : catalogFailureCopy(messages, failure, failed),
        ),
      ),
    );
    return failure == null;
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return ListenableBuilder(
      listenable: _pagers,
      builder: (context, _) => Scaffold(
        appBar: AppBar(
          title: AutospacedText(messages.readingHistoryTitle),
          actions: [
            if (_holdsRows)
              AutospacedTooltip(
                message: messages.readingHistoryClear,
                child: IconButton(
                  key: const ValueKey('reading-history-clear'),
                  icon: const Icon(Icons.delete_sweep_outlined),
                  onPressed: _clearing ? null : () => unawaited(_clear()),
                ),
              ),
          ],
        ),
        body: SafeArea(child: _buildBody(context, messages)),
      ),
    );
  }

  /// Whether there is anything to clear, rows left out for their age rating
  /// and pages not read yet included.
  bool get _holdsRows =>
      (_inProgress.items?.isNotEmpty ?? false) ||
      (_finished.items?.isNotEmpty ?? false) ||
      _finished.hasFooter;

  Widget _buildBody(BuildContext context, AppMessages messages) {
    if (!AuthScope.of(context).isSignedIn) {
      return CatalogMessage(
        key: const ValueKey('reading-history-signed-out'),
        message: messages.readingHistorySignInPrompt,
        actionKey: const ValueKey('reading-history-sign-in'),
        actionLabel: messages.commonSignIn,
        onAction: () => context.pushInTab(AppRoutes.signIn),
      );
    }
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
    final hasNoRows =
        (inProgressRead?.isEmpty ?? true) &&
        (finishedRead?.isEmpty ?? true) &&
        !_finished.hasFooter;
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
                    _finishedRows(messages, finished),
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
        return _row(
          messages,
          key: ValueKey('reading-history-in-progress-${episode.id}'),
          series: series,
          episode: episode,
          standing: messages.readingHistoryInProgressPage(
            count: position.pageCount,
            page: position.pageIndex + 1,
          ),
        );
      },
    );
  }

  Widget _finishedRows(AppMessages messages, List<EpisodeReadItem> reads) {
    final rows = PagedRows(
      pager: _finished,
      items: reads,
      sectionKey: 'reading-history-more',
      failureCopy: (failure) =>
          catalogFailureCopy(messages, failure, messages.readingHistoryFailed),
      itemBuilder: (read) => _row(
        messages,
        key: ValueKey('reading-history-row-${read.episode.id}'),
        series: read.series,
        episode: read.episode,
        standing: switch (read.readAt) {
          final readAt? => messages.readingHistoryFinishedAt(
            date: messages.formatDateTime(readAt),
          ),
          null => null,
        },
      ),
    );
    return SliverList.separated(
      itemCount: rows.count,
      separatorBuilder: (context, index) => const Divider(height: 1),
      itemBuilder: rows.build,
    );
  }

  /// A row of either list. [standing] is how far the reader got: the page they
  /// stopped on, or when they finished.
  Widget _row(
    AppMessages messages, {
    required Key key,
    required SeriesItem series,
    required EpisodeItem episode,
    required String? standing,
  }) {
    return EpisodeRow(
      key: key,
      series: series,
      episode: episode,
      detail: standing,
      trailing: MenuAnchor(
        menuChildren: [
          MenuItemButton(
            key: ValueKey('reading-history-series-${episode.id}'),
            onPressed: () =>
                openAndReread(AppRoutes.seriesDetailPath(series.id)),
            child: AutospacedText(messages.readingHistoryOpenSeries),
          ),
          MenuItemButton(
            key: ValueKey('reading-history-remove-${episode.id}'),
            onPressed: _clearing || _removing.contains(episode.id)
                ? null
                : () => unawaited(_remove(series, episode)),
            child: AutospacedText(messages.readingHistoryRemove),
          ),
        ],
        builder: (context, menu, child) => AutospacedTooltip(
          message: messages.readingHistoryActions(
            title: episodeRowTitle(messages, episode),
          ),
          child: IconButton(
            key: ValueKey('reading-history-actions-${episode.id}'),
            icon: const Icon(Icons.more_vert),
            onPressed: () => menu.isOpen ? menu.close() : menu.open(),
          ),
        ),
      ),
      onOpen: openAndReread,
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

/// What a list reads before anyone is signed in to read it for.
Future<CatalogPageRead<T, Null>?> _nothingAsked<T>(String token) async =>
    CatalogPageRead(items: List<T>.empty());
