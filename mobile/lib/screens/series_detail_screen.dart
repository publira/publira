import 'dart:async';

import 'package:clock/clock.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/age_rating_gate.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/one_off_read.dart';
import 'package:publira/catalog/window_end_timer.dart';
import 'package:publira/content_views/content_view_recorder.dart';
import 'package:publira/content_views/content_view_repository.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/offline/episode_downloader.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/offline/offline_scope.dart';
import 'package:publira/purchase/payment_lock.dart';
import 'package:publira/purchase/promotion_code.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/selling_terms.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/series_detail/episode_offers.dart';
import 'package:publira/screens/series_detail/related_series_shelf.dart';
import 'package:publira/screens/series_detail/series_episode_row.dart';
import 'package:publira/screens/series_detail/series_header.dart';
import 'package:publira/screens/series_detail/series_remainder.dart';
import 'package:publira/screens/series_detail/series_volumes.dart';
import 'package:publira/screens/series_detail/series_wait_free.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/wait_free/wait_free_failure.dart';
import 'package:publira/wait_free/wait_free_repository.dart';

/// Series detail. Loads the published series and its episodes from the API,
/// and shows its loading, not-found, and network-error states.
class SeriesDetailScreen extends StatefulWidget {
  const SeriesDetailScreen({
    super.key,
    required this.seriesId,
    this.checkout,
    this.checkoutVolumeId = '',
  });

  final String seriesId;

  /// How a checkout of one of the series' volumes or of the rest of it ended,
  /// when the browser has just handed one back.
  final CheckoutOutcome? checkout;

  /// The public id of the volume [checkout] was of, empty for the rest of the
  /// series.
  final String checkoutVolumeId;

  @override
  State<SeriesDetailScreen> createState() => _SeriesDetailScreenState();
}

/// One series as this screen opens it, with the rating the reader's birth
/// date already proves.
class _OpenSeries {
  const _OpenSeries({required this.detail, this.provenRating});

  final SeriesDetail detail;
  final SeriesAgeRating? provenRating;
}

class _SeriesDetailScreenState extends State<SeriesDetailScreen> {
  late Future<_OpenSeries?> _future;
  var _started = false;
  var _accessToken = '';

  /// The app's locale the series is read in, as a BCP 47 tag.
  var _locale = '';

  /// Reloads whenever the reader signs in or out, because the rating a birth
  /// date proves belongs to the reader who was signed in when it was read,
  /// and whenever the locale changes, which the title and synopsis are read
  /// in.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final auth = AuthScope.of(context);
    final locale = Localizations.localeOf(context).toLanguageTag();
    if (_started && auth.accessToken == _accessToken && locale == _locale) {
      return;
    }
    _started = true;
    _accessToken = auth.accessToken;
    _locale = locale;
    _future = _load(CatalogScope.of(context), auth);
  }

  void _reload() {
    setState(() {
      _future = _load(CatalogScope.of(context), AuthScope.of(context));
    });
  }

  /// The series, and what the reader's birth date proves when it carries a
  /// rating to gate. A birth date that cannot be read proves nothing, which
  /// leaves the confirmation standing rather than failing the screen.
  Future<_OpenSeries?> _load(
    CatalogRepository catalog,
    AuthController auth,
  ) async {
    final detail = await catalog.getSeries(widget.seriesId, locale: _locale);
    if (detail == null) {
      return null;
    }
    if (!isRestrictedAgeRating(detail.series.ageRating) || !auth.isSignedIn) {
      return _OpenSeries(detail: detail);
    }
    try {
      final age = await auth.readReaderAge();
      return _OpenSeries(
        detail: detail,
        provenRating: age.provenAgeRating(clock.now()),
      );
    } on AuthFailure {
      return _OpenSeries(detail: detail);
    }
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return OneOffReadBuilder<_OpenSeries>(
      future: _future,
      builder: (context, read) {
        final series = switch (read) {
          OneOffReadLoaded(:final value) => value.detail.series,
          _ => null,
        };
        return Scaffold(
          appBar: AppBar(
            title: AutospacedText(
              series?.title ?? messages.seriesTitle,
              locale: series?.textLocale,
            ),
            actions: [
              if (series != null && LinkScope.maybeOf(context)?.share != null)
                ShareAction(
                  key: const ValueKey('series-share'),
                  path: AppRoutes.seriesDetailPath(series.id),
                  title: series.title,
                  credits: series.creators,
                ),
            ],
          ),
          body: OneOffReadBody(
            read: read,
            sectionKey: 'series-detail',
            notFound: CatalogMessage(
              key: const ValueKey('series-not-found'),
              message: messages.seriesNotFound(id: widget.seriesId),
              actionLabel: messages.commonBackToCatalog,
              onAction: () => context.go(AppRoutes.catalog),
            ),
            failureCopy: (failure) => catalogFailureCopy(
              messages,
              failure,
              messages.seriesLoadFailed,
              notSaved: messages.seriesOfflineNotSaved,
            ),
            onRetry: _reload,
            builder: (context, open) => AgeRatingGate(
              rating: open.detail.series.ageRating,
              seriesTitle: open.detail.series.title,
              provenRating: open.provenRating,
              child: ContentViewRecorder(
                kind: ContentViewKind.series,
                targetId: open.detail.series.internalId,
                child: _SeriesDetailBody(
                  detail: open.detail,
                  checkout: widget.checkout,
                  checkoutVolumeId: widget.checkoutVolumeId,
                  onReloadCatalog: _reload,
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _SeriesDetailBody extends StatefulWidget {
  const _SeriesDetailBody({
    required this.detail,
    required this.onReloadCatalog,
    required this.checkout,
    required this.checkoutVolumeId,
  });

  final SeriesDetail detail;
  final VoidCallback onReloadCatalog;
  final CheckoutOutcome? checkout;
  final String checkoutVolumeId;

  @override
  State<_SeriesDetailBody> createState() => _SeriesDetailBodyState();
}

class _SeriesDetailBodyState extends State<_SeriesDetailBody> {
  /// Episodes this device could open right now without a network. Empty on a
  /// run with no library, which is what leaves the badge off.
  var _saved = const <String>{};
  var _readerId = '';
  var _started = false;

  /// What this reader holds of the series and what the rest of it would cost
  /// them. `null` until the API has answered, and for good when it cannot,
  /// which leaves every row, volume, and the rest of the series offering no
  /// purchase rather than one the reader may not need.
  SeriesPurchaseState? _holdings;

  /// Whether the latest read of [_holdings] failed, which the volumes and the
  /// offer of the rest of the series say where their purchase would be, as
  /// the storefront does: without it no volume can tell one already the
  /// reader's from one to buy.
  var _holdingsFailed = false;

  /// Whether a read of [_holdings] has shown what the last checkout paid for
  /// to be the reader's. Kept apart from [_holdings], so that a later read
  /// that fails does not put the payment back to being confirmed.
  var _checkoutRecorded = false;

  /// What this reader may do with each episode, keyed by public id.
  Map<String, EpisodeAccess> get _access => _holdings?.access ?? const {};

  /// The tenant's selling terms, which the rows and the volumes offer a
  /// purchase by.
  var _terms = SellingTerms.none;
  Future<Map<String, String>>? _storePrices;

  /// What the code the reader entered makes of the volumes, which the field
  /// reports and the volumes' buttons read their price from.
  PromotionCodeState _promotion = const NoPromotionCode();

  /// Shared by the field and the volumes' buttons, so a checkout does not
  /// start without a code that is still being quoted.
  final _volumePaymentLock = PaymentLock();

  /// How many reads of [_access] this screen has started, so that only the
  /// latest one's answer is shown: the read the screen opened with can answer
  /// after the one the return from the viewer made, with an episode locked
  /// that a ticket has since opened.
  var _purchaseReads = 0;

  /// Fires when the soonest free window or campaign open on an episode of this
  /// series closes, which is when its row is priced again and what the reader
  /// may do with it has to be asked again.
  Timer? _windowClose;

  /// Where this reader stands in the series. Nothing for a guest, until the
  /// API has answered, and for good when it cannot, which leaves the reading
  /// action on the first episode: what a failure costs is the reader's place,
  /// and "start here" is a better answer than a notice where the action was.
  var _progress = SeriesProgress.none;

  /// How many reads of [_progress] this screen has started. Only the latest
  /// one's answer is shown, since an earlier one may answer after it with a
  /// place the reader has moved on from.
  var _progressReads = 0;

  /// How many episodes this screen has opened that the reader has not come
  /// back from yet. Their writes are not read back while they are open: the
  /// return asks once for all of them, rather than one read per page turned.
  var _episodesOpen = 0;

  /// This reader's own rating of the series, the mean of the scores they gave
  /// its episodes. `null` for a guest, until the API has answered, and for a
  /// reader who has reacted to none of them.
  double? _ownRating;

  /// Whether the latest read of [_ownRating] failed, which the screen says
  /// where the rating would be, as the storefront does: unlike a place in the
  /// series, a rating has no stand-in that would not read as the reader's own.
  var _ownRatingFailed = false;

  /// How many reads of [_ownRating] this screen has started, so that only the
  /// latest one's answer is shown.
  var _ownRatingReads = 0;

  /// Where this reader's wait-for-free ticket on the series stands. `null` for
  /// a guest, on a series that offers none, and until the API has answered.
  WaitFreeTicketState? _ticket;

  /// Whether the latest read of [_ticket] failed, which the screen says under
  /// the rule: a ticket that cannot be checked is neither ready nor recharging.
  var _ticketFailed = false;

  /// How many reads of [_ticket] this screen has started, so that only the
  /// latest one's answer is shown.
  var _ticketReads = 0;

  /// Whether this screen is the one on show. The ticket is read each time it
  /// comes back rather than when [_openEpisode] returns: a link straight to an
  /// episode puts this screen under the viewer without opening it from here,
  /// and another tab can hold the same series and use the ticket there.
  var _onTop = false;

  CatalogRepository? _catalog;

  /// The viewer sends what the reader read without waiting for it, the last
  /// page as it goes away after the return, so a write that lands once the
  /// reader is back is read back then rather than lost to the read the return
  /// made before it.
  StreamSubscription<void>? _progressWrites;

  /// A reaction pressed just before the reader came back can land after the
  /// return has read the rating, so it is read again once it has landed.
  StreamSubscription<void>? _reactionWrites;

  OfflineLibrary? _library;

  /// Saved episodes change under this screen too — a save it started that
  /// finishes, or a deletion on the downloads screen — so the marks follow the
  /// library rather than the moment the screen opened.
  StreamSubscription<void>? _libraryChanges;

  @override
  void initState() {
    super.initState();
    _scheduleWindowClose();
  }

  @override
  void didUpdateWidget(_SeriesDetailBody oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.detail, widget.detail)) {
      _scheduleWindowClose();
      unawaited(_loadTicket(_readerId));
    }
    // A return link to the series the reader bought from differs only in its
    // query, which go_router answers with this same state, still scrolled to
    // the purchase the reader tapped. The notice of how it ended stands at the
    // top, so the list is taken back there.
    if (widget.checkout != oldWidget.checkout ||
        widget.checkoutVolumeId != oldWidget.checkoutVolumeId) {
      _checkoutRecorded = false;
      if (widget.checkout != null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          final top = _topKey.currentContext;
          if (top != null) {
            Scrollable.maybeOf(top)?.position.jumpTo(0);
          }
        });
      }
      final purchase = PurchaseScope.maybeOf(context)?.repository;
      if (purchase != null) {
        unawaited(_loadPurchase(purchase, _readerId));
        unawaited(_confirmCheckout(purchase));
      }
    }
  }

  /// The list's first sliver, whose context reaches the scroll position. It is
  /// laid out at any offset, unlike the rows inside it.
  final _topKey = GlobalKey();

  /// Reads what the reader holds again after each of
  /// [checkoutConfirmationDelays] until it shows the purchase, for a reader the
  /// browser has just sent back from paying: the webhook that records the
  /// purchase races the return.
  Future<void> _confirmCheckout(PurchaseRepository purchase) async {
    if (widget.checkout != CheckoutOutcome.success || _readerId.isEmpty) {
      return;
    }
    for (final delay in checkoutConfirmationDelays) {
      await Future<void>.delayed(delay);
      if (!mounted ||
          widget.checkout != CheckoutOutcome.success ||
          _checkoutRecorded) {
        return;
      }
      await _loadPurchase(purchase, _readerId);
    }
  }

  /// Sets [_windowClose] for the soonest free window or campaign still open,
  /// or for none when no episode has one. A row is drawn free, discounted, or
  /// priced at build time, so without it a screen left open past the close
  /// would keep saying the episode is free or cheaper than it is. A window the
  /// free-after-publication rule opened never closes on its own, so it is no
  /// candidate.
  void _scheduleWindowClose() {
    _windowClose?.cancel();
    final now = clock.now();
    DateTime? soonest;
    for (final episode in widget.detail.episodes) {
      for (final end in [
        if (!episode.freeWindowIsOpenEnded) episode.freeUntil,
        episode.campaign?.endsAt,
      ]) {
        if (end != null &&
            end.isAfter(now) &&
            (soonest == null || end.isBefore(soonest))) {
          soonest = end;
        }
      }
    }
    if (soonest == null) {
      _windowClose = null;
      return;
    }
    final closesAt = soonest;
    _windowClose = windowEndTimer(
      end: closesAt,
      onStep: () {
        if (mounted) {
          _scheduleWindowClose();
        }
      },
      onEnd: () {
        if (!mounted) {
          return;
        }
        if (_terms.sellsInStore &&
            widget.detail.episodes.any(
              (episode) =>
                  episode.storeProductId.isNotEmpty &&
                  episode.campaign?.endsAt == closesAt,
            )) {
          widget.onReloadCatalog();
          return;
        }
        setState(_scheduleWindowClose);
        final purchase = PurchaseScope.maybeOf(context)?.repository;
        if (purchase != null) {
          unawaited(_loadPurchase(purchase, _readerId));
        }
      },
    );
  }

  @override
  void dispose() {
    _volumePaymentLock.dispose();
    _windowClose?.cancel();
    unawaited(_libraryChanges?.cancel());
    unawaited(_progressWrites?.cancel());
    unawaited(_reactionWrites?.cancel());
    super.dispose();
  }

  /// Which episodes are readable depends on who is signed in, so a sign-in or
  /// a sign-out asks the library again rather than keeping the last answer.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final readerId = AuthScope.of(context).session?.userPublicId ?? '';
    final onTop =
        (ModalRoute.isCurrentOf(context) ?? true) &&
        AppTabScope.isActive(context);
    final uncovered = onTop && !_onTop;
    _onTop = onTop;
    final catalog = CatalogScope.of(context);
    final library = OfflineScope.maybeOf(context);
    // A library swapped under the screen is listened to and read again the
    // way a new reader is, so the marks never come from the library before it.
    final changedLibrary = library != _library;
    if (changedLibrary) {
      unawaited(_libraryChanges?.cancel());
      _library = library;
      _libraryChanges = library?.changes.listen(
        (_) => unawaited(_loadSaved(library, _readerId)),
      );
    }
    final changedCatalog = !identical(catalog, _catalog);
    if (changedCatalog) {
      unawaited(_progressWrites?.cancel());
      _progressWrites = catalog.readingProgressWrites.listen((_) {
        if (_episodesOpen == 0) {
          unawaited(_loadProgress(catalog, _readerId));
        }
      });
      unawaited(_reactionWrites?.cancel());
      _reactionWrites = catalog.reactionWrites.listen((_) {
        if (_episodesOpen == 0) {
          unawaited(_loadOwnRating(catalog, _readerId));
        }
      });
    }
    _catalog = catalog;
    if (_started && readerId == _readerId) {
      if (changedLibrary && library != null) {
        unawaited(_loadSaved(library, readerId));
      }
      if (changedCatalog) {
        unawaited(_loadProgress(catalog, readerId));
        unawaited(_loadOwnRating(catalog, readerId));
      }
      if (uncovered) {
        unawaited(_loadTicket(readerId));
      }
      return;
    }
    _started = true;
    _readerId = readerId;
    // The last reader's place and rating are not this one's, whether or not
    // the API answers for the new one.
    _progress = SeriesProgress.none;
    _ownRating = null;
    _ownRatingFailed = false;
    _ticket = null;
    _ticketFailed = false;
    _checkoutRecorded = false;
    _promotion = const NoPromotionCode();
    unawaited(_loadProgress(catalog, readerId));
    unawaited(_loadOwnRating(catalog, readerId));
    unawaited(_loadTicket(readerId));
    final purchase = PurchaseScope.maybeOf(context)?.repository;
    if (purchase != null) {
      unawaited(_loadPurchase(purchase, readerId));
      unawaited(_confirmCheckout(purchase));
    }
    if (library == null) {
      return;
    }
    unawaited(_loadSaved(library, readerId));
  }

  /// Which episodes this reader would have to buy, and whether the tenant
  /// sells them. Both are asked again on a sign-in or a sign-out, because a
  /// purchase belongs to the reader who holds it.
  Future<void> _loadPurchase(
    PurchaseRepository purchase,
    String readerId,
  ) async {
    final read = ++_purchaseReads;
    final (holdings, terms) = await (
      purchase
          .seriesEpisodeAccess(widget.detail.series.internalId)
          .then<SeriesPurchaseState?>((holdings) => holdings)
          .onError<PurchaseFailure>((_, _) => null),
      readSellingTerms(purchase),
    ).wait;
    if (!mounted || read != _purchaseReads || readerId != _readerId) {
      return;
    }
    final now = clock.now();
    final storePrices = terms.acceptsPayments && terms.sellsInStore
        ? PurchaseScope.maybeOf(context)?.storePurchaser?.prices({
            for (final episode in widget.detail.episodes)
              if (holdings?.access[episode.id] == EpisodeAccess.locked &&
                  episode.price > 0 &&
                  episode.purchaseSurface != EpisodePurchaseSurface.web)
                EpisodeOffers.storeProductFor(episode, now),
          })
        : null;
    setState(() {
      _holdings = holdings;
      _holdingsFailed = holdings == null;
      _checkoutRecorded =
          _checkoutRecorded || (holdings != null && _ownsCheckedOut(holdings));
      _terms = terms;
      _storePrices = storePrices;
    });
  }

  /// Whether what the checkout the browser handed back was of is the reader's
  /// by [holdings]. A volume the series no longer lists is not known to be.
  bool _ownsCheckedOut(SeriesPurchaseState holdings) {
    final volumeId = widget.checkoutVolumeId;
    return volumeId.isEmpty
        ? holdings.ownsEverySold(widget.detail.episodes)
        : widget.detail.volumes.any(
            (volume) => volume.publicId == volumeId && holdings.owns(volume),
          );
  }

  /// Takes the outcome of the last checkout out of the screen's location as
  /// the reader starts another. Two successful returns from buying the same
  /// thing land on the same location, which a screen still showing the last
  /// one would not see as a change, and so would neither read what the reader
  /// holds again nor say the new payment is being confirmed.
  void _checkoutOpened() {
    if (widget.checkout != null) {
      context.go(AppRoutes.seriesDetailPath(widget.detail.series.id));
    }
  }

  /// Reads what the reader holds again, for an offer the API turned down
  /// because it was out of date.
  void _reloadPurchase() {
    final purchase = PurchaseScope.maybeOf(context)?.repository;
    if (purchase != null) {
      unawaited(_loadPurchase(purchase, _readerId));
    }
  }

  /// Where [readerId] stands in the series. A guest has no place to keep, so
  /// nothing is asked for one.
  Future<void> _loadProgress(CatalogRepository catalog, String readerId) async {
    final seriesId = widget.detail.series.internalId;
    if (readerId.isEmpty || seriesId.isEmpty) {
      return;
    }
    final read = ++_progressReads;
    final SeriesProgress progress;
    try {
      progress = await catalog.getSeriesProgress(
        seriesId,
        locale: Localizations.localeOf(context).toLanguageTag(),
      );
    } on CatalogFailure {
      return;
    }
    if (!mounted ||
        read != _progressReads ||
        readerId != _readerId ||
        !identical(catalog, _catalog)) {
      return;
    }
    setState(() {
      _progress = progress;
    });
  }

  /// This reader's own rating of the series. A guest has reacted to nothing,
  /// so nothing is asked for one.
  Future<void> _loadOwnRating(
    CatalogRepository catalog,
    String readerId,
  ) async {
    final seriesId = widget.detail.series.internalId;
    if (readerId.isEmpty || seriesId.isEmpty) {
      return;
    }
    final read = ++_ownRatingReads;
    double? rating;
    var failed = false;
    try {
      rating = await catalog.getMySeriesRating(seriesId);
    } on CatalogFailure {
      failed = true;
    }
    if (!mounted ||
        read != _ownRatingReads ||
        readerId != _readerId ||
        !identical(catalog, _catalog)) {
      return;
    }
    setState(() {
      _ownRating = rating;
      _ownRatingFailed = failed;
    });
  }

  /// Where [readerId]'s wait-for-free ticket on the series stands. A guest
  /// holds none, so nothing is asked for one.
  Future<void> _loadTicket(String readerId) async {
    final waitFree = WaitFreeScope.maybeOf(context);
    if (!_onTop ||
        waitFree == null ||
        widget.detail.waitFree == null ||
        readerId.isEmpty) {
      return;
    }
    final read = ++_ticketReads;
    WaitFreeTicketState? ticket;
    var failed = false;
    try {
      ticket = await waitFree.ticketState(widget.detail.series.internalId);
    } on WaitFreeFailure catch (failure) {
      failed = switch (failure.kind) {
        // The app signs the reader out on the first, and a series that no
        // longer offers the rule has no ticket to check.
        WaitFreeFailureKind.sessionExpired ||
        WaitFreeFailureKind.notOffered ||
        WaitFreeFailureKind.gone => false,
        _ => true,
      };
    }
    if (!mounted || read != _ticketReads || readerId != _readerId) {
      return;
    }
    setState(() {
      _ticket = ticket;
      _ticketFailed = failed;
    });
  }

  /// Opens [location] in the viewer, and asks where the reader stands, how
  /// they rate the series, and which episodes they may open again once they
  /// come back: the viewer is where all three move, the last through a
  /// wait-for-free ticket used on its gate.
  Future<void> _openEpisode(String location) async {
    _episodesOpen++;
    try {
      await context.pushInTab<void>(location);
    } finally {
      _episodesOpen--;
    }
    final catalog = _catalog;
    if (!mounted || catalog == null) {
      return;
    }
    final purchase = PurchaseScope.maybeOf(context)?.repository;
    await (
      _loadProgress(catalog, _readerId),
      _loadOwnRating(catalog, _readerId),
      purchase == null
          ? Future<void>.value()
          : _loadPurchase(purchase, _readerId),
    ).wait;
  }

  /// Saves [episode] with every page, and tells the reader how that ended.
  Future<void> _saveOffline(
    EpisodeDownloader downloader,
    EpisodeItem episode,
  ) async {
    final messages = AppMessages.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final locale = Localizations.localeOf(context).toLanguageTag();
    String copy;
    try {
      await downloader.save(
        widget.detail.series.id,
        episode.id,
        locale: locale,
      );
      copy = messages.seriesSaveOfflineSaved(title: episode.title);
    } on EpisodeDownloadFailure catch (failure) {
      copy = switch (failure.kind) {
        EpisodeDownloadFailureKind.network => messages.seriesSaveOfflineFailed(
          title: episode.title,
        ),
        EpisodeDownloadFailureKind.notReadable =>
          messages.seriesErrorsSaveOfflineNotReadable(title: episode.title),
        EpisodeDownloadFailureKind.storage =>
          messages.seriesErrorsSaveOfflineNoStorage(title: episode.title),
      };
    }
    // The save outlives the screen, and so does the messenger it reports to,
    // unless the whole app was replaced while it ran.
    if (messenger.mounted) {
      messenger.showSnackBar(SnackBar(content: AutospacedText(copy)));
    }
  }

  /// Whether [episode] is one this reader could keep, which is what a row
  /// offers to save.
  ///
  /// The access the API answered decides where there is one. Without it — a
  /// build with no purchases, or an answer that failed — only a free episode is
  /// offered, since a paid one would most likely be refused. A guest is offered
  /// nothing on a series behind an age rating, whose episodes the device keeps
  /// only for a signed-in reader.
  bool _canSave(EpisodeItem episode) {
    if (_readerId.isEmpty &&
        isRestrictedAgeRating(widget.detail.series.ageRating)) {
      return false;
    }
    return switch (_access[episode.id]) {
      EpisodeAccess.free || EpisodeAccess.entitled => true,
      null => episode.price <= 0,
      _ => false,
    };
  }

  Future<void> _loadSaved(OfflineLibrary library, String readerId) async {
    final saved = await library.readableEpisodeIds(
      widget.detail.series.id,
      readerId: readerId,
    );
    // The reader may have signed in or out while the library was answering,
    // in which case this answer is about somebody else.
    if (!mounted || readerId != _readerId) {
      return;
    }
    setState(() {
      _saved = saved;
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final series = widget.detail.series;
    final volumes = widget.detail.volumes;
    final episodes = widget.detail.episodes;
    final downloader = OfflineScope.downloaderOf(context);
    final offers = EpisodeOffers(holdings: _holdings, terms: _terms);
    final waitFree = widget.detail.waitFree;
    bool waitFreeExcludes(EpisodeItem episode) =>
        waitFree != null && !waitFree.covers(episode.internalId);

    return CustomScrollView(
      key: const ValueKey('series-detail-body'),
      slivers: [
        SliverPadding(
          key: _topKey,
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
          sliver: SeriesHeader(
            series: series,
            nextEpisodeScheduledAt: widget.detail.nextEpisodeScheduledAt,
            checkout: widget.checkout,
            checkoutRecorded: _checkoutRecorded,
            ownRating: _ownRating,
            ownRatingFailed: _ownRatingFailed,
            offer: _progress.offerIn(episodes),
            onRead: (episode) => unawaited(
              _openEpisode(AppRoutes.episodeViewerPath(series.id, episode.id)),
            ),
            onCheckAgain: _reloadPurchase,
          ),
        ),
        if (volumes.isNotEmpty)
          SliverPadding(
            key: const ValueKey('series-volumes'),
            padding: const EdgeInsets.symmetric(horizontal: 16),
            sliver: SeriesVolumes(
              series: series,
              volumes: volumes,
              holdings: _holdings,
              holdingsFailed: _holdingsFailed,
              terms: _terms,
              promotion: _promotion,
              lock: _volumePaymentLock,
              onPromotionChanged: (promotion) => setState(() {
                _promotion = promotion;
              }),
              onOpened: _checkoutOpened,
              onRefused: _reloadPurchase,
            ),
          ),
        SliverPadding(
          key: const ValueKey('series-episodes'),
          padding: const EdgeInsets.fromLTRB(16, 24, 16, 8),
          sliver: SliverList.list(
            children: [
              AutospacedText(
                messages.seriesEpisodesHeading,
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              if (waitFree != null)
                SeriesWaitFree(
                  rule: waitFree,
                  marksEpisodes: episodes.any(waitFreeExcludes),
                  ticket: _ticket,
                  ticketFailed: _ticketFailed,
                ),
              SeriesRemainder(
                seriesInternalId: series.internalId,
                episodes: episodes,
                holdings: _holdings,
                holdingsFailed: _holdingsFailed,
                terms: _terms,
                onOpened: _checkoutOpened,
                onRefused: _reloadPurchase,
              ),
              if (episodes.isEmpty)
                AutospacedText(messages.seriesEpisodesEmpty)
              else
                for (final episode in episodes)
                  SeriesEpisodeRow(
                    key: ValueKey('episode-tile-${episode.id}'),
                    episode: episode,
                    series: series,
                    offers: offers,
                    finished: _progress.finishedEpisodeIds.contains(episode.id),
                    waitFreeExcluded: waitFreeExcludes(episode),
                    saved: _saved.contains(episode.id),
                    storePrices: _storePrices,
                    downloader: _canSave(episode) ? downloader : null,
                    onOpen: (location) => unawaited(_openEpisode(location)),
                    onSave: (downloader) =>
                        unawaited(_saveOffline(downloader, episode)),
                  ),
            ],
          ),
        ),
        // A shelf runs to the edges of the screen, as every one on the catalog
        // does, so the covers scroll out from under the side rather than
        // stopping short of it.
        SliverPadding(
          padding: const EdgeInsets.only(bottom: 8),
          sliver: SliverToBoxAdapter(child: RelatedSeriesShelf(series: series)),
        ),
      ],
    );
  }
}
