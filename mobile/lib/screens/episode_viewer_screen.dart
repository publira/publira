import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/reader_age.dart';
import 'package:publira/catalog/age_rating_gate.dart';
import 'package:publira/catalog/campaign_price_note.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/creator_credits.dart';
import 'package:publira/catalog/free_until_badge.dart';
import 'package:publira/catalog/window_end_timer.dart';
import 'package:publira/coins/coin_gate_section.dart';
import 'package:publira/coins/coin_repository.dart';
import 'package:publira/coins/coin_shop.dart';
import 'package:publira/comments/comment_failure.dart';
import 'package:publira/comments/comment_repository.dart';
import 'package:publira/content_views/content_view_recorder.dart';
import 'package:publira/content_views/content_view_repository.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/my_purchase.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/models/tenant_invoice.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/offline/offline_scope.dart';
import 'package:publira/purchase/buy_episode_button.dart';
import 'package:publira/purchase/payment_lock.dart';
import 'package:publira/purchase/promotion_code.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/purchase/store_subscriber.dart';
import 'package:publira/purchase/subscription_offer.dart';
import 'package:publira/purchase/subscription_plans_sheet.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/viewer/episode_end_panel.dart';
import 'package:publira/viewer/episode_gate_frame.dart';
import 'package:publira/viewer/episode_read_recorder.dart';
import 'package:publira/viewer/episode_reader.dart';
import 'package:publira/viewer/filled_button_on_black.dart';
import 'package:publira/viewer/reading_position.dart';
import 'package:publira/viewer/screen_capture_notice.dart';
import 'package:publira/wait_free/wait_free_offer.dart';
import 'package:publira/wait_free/wait_free_repository.dart';

/// One episode as this screen opens it: its body, and the page the reader
/// stopped on last time.
class _OpenEpisode {
  const _OpenEpisode({
    required this.detail,
    required this.startPage,
    this.readerHasBirthDate = false,
    this.provenRating,
    this.waitFree,
    this.plans = const [],
    this.coins,
  });

  final EpisodeDetail detail;
  final int startPage;

  /// Whether the reader has a birth date on their account, which tells "we
  /// hold no date for you" apart from "the date we hold is too recent".
  final bool readerHasBirthDate;

  /// What that date proves, which opens the rating gate without asking.
  final SeriesAgeRating? provenRating;

  /// What a locked body's gate says about wait-for-free, or `null` when it
  /// says nothing about it.
  final WaitFreeOffer? waitFree;

  /// The plans the tenant sells that open a locked body, which its gate
  /// offers.
  final List<SubscriptionPlan> plans;

  /// What a locked body's gate offers for the tenant's coins, or `null` when
  /// it says nothing about them.
  final CoinGateOffer? coins;
}

/// Episode reader. Loads the body of one published episode, the images
/// `GetEpisodeDetail` answers with, and hands its pages to [EpisodeReader].
/// Beside its loading, not-found, and network-error states, it shows guidance
/// for a locked paid episode (`EPISODE_ACCESS_LOCKED`) and for an episode
/// without pages.
///
/// The reading position is the screen's rather than the pager's: it is read
/// beside the body, and the page the reader leaves on is recorded as the
/// screen goes away, which the pager inside it is not there to see. A
/// signed-in reader opens on the page `GetMyReadingPosition` answers with,
/// which is the same position `web-storefront` writes, and the page they rest
/// on is recorded with `SaveReadingPosition`. A guest has no position and opens
/// on the first page.
///
/// Taking the episode either side of this one, from the bottom bar or from the
/// [EpisodeEndPanel], replaces this screen rather than stacking a second
/// reader on it.
///
/// A body still locked after a checkout the browser reported paid is read
/// again after each of [checkoutConfirmationDelays], and then the screen says
/// the purchase is being confirmed and offers to check again.
class EpisodeViewerScreen extends StatefulWidget {
  const EpisodeViewerScreen({
    super.key,
    required this.seriesId,
    required this.episodeId,
    this.checkout,
    this.tip,
  });

  final String seriesId;
  final String episodeId;

  /// How a checkout of this episode ended, when the browser has just handed
  /// one back.
  final CheckoutOutcome? checkout;

  /// How a checkout of a tip to this episode's Authors ended, when the
  /// browser has just handed one back. The reader is thanked for one that
  /// went through and told that one cancelled charged nothing; neither
  /// changes what the screen shows.
  final CheckoutOutcome? tip;

  @override
  State<EpisodeViewerScreen> createState() => _EpisodeViewerScreenState();
}

class _EpisodeViewerScreenState extends State<EpisodeViewerScreen>
    with WidgetsBindingObserver {
  late Future<_OpenEpisode?> _future;
  var _started = false;
  var _accessToken = '';
  var _readerId = '';

  /// The app's locale the body is read in, as a BCP 47 tag, which names the
  /// series and the episode in the title bar.
  var _locale = '';

  /// The page on screen, `null` until the reader has turned one. A body read
  /// again for a new locale opens on it, rather than on a position whose
  /// write may not have landed yet.
  int? _pageOnScreen;

  /// Episodes of this series the device could open right now, which is what
  /// marks the next one as saved. Empty on a run with no library, which is
  /// what leaves the mark off.
  var _saved = const <String>{};

  /// Whether the end of the episode offers its comments.
  ///
  /// It starts off and is turned on by the tenant's answer, which is read
  /// beside the body so it is in hand long before the reader has finished
  /// reading. A lookup that fails still offers them: the answer that takes the
  /// offer away is the tenant having turned commenting off, and a reader whose
  /// connection dropped is told that on the comments screen rather than
  /// quietly losing the way to it.
  var _commentsOffered = false;

  /// Whether a locked body offers a purchase. It starts off and is turned on
  /// only by the tenant saying it takes payments, so a lookup that fails
  /// offers nothing it could not complete.
  var _acceptsPayments = false;

  /// The tenant's currency, `null` until it is read or when it cannot be.
  String? _currency;

  /// Whether the tenant states a tax rate, which the prices here then say
  /// they include. False while it could not be read.
  var _taxIncluded = false;

  AppPurchaseRoute? _purchaseRoute;
  bool get _sellsOnWeb => _purchaseRoute == AppPurchaseRoute.externalCheckout;
  bool get _sellsInStore => _purchaseRoute == AppPurchaseRoute.store;

  /// Whether the tenant holds a promotion code, so the purchase offers a
  /// field for one. False while it could not be read.
  var _acceptsPromotionCodes = false;

  /// What the code the reader entered makes of the sales on the gate, which
  /// the field reports and the purchase buttons read their price from.
  PromotionCodeState _promotion = const NoPromotionCode();

  /// Records the page the reader rests on, for the session that is signed in
  /// now. It holds the repository rather than the context, because the last
  /// page is recorded as the screen goes away, when an inherited widget can no
  /// longer be looked up.
  ReadingPositionSaver? _saver;

  /// Records that the reader finished the episode, for the session that is
  /// signed in now.
  EpisodeReadRecorder? _recorder;

  /// The episode's internal id, which the saver and the recorder send. Known
  /// once the body has been read, which is before either has a page to send.
  String _episodeInternalId = '';

  /// Whether the reader was handed to the plans in the browser, so the body is
  /// read again once they come back to the app: they may have subscribed
  /// there.
  var _awaitingPlan = false;

  /// Whether the reader asked to give a birth date, which the account tab
  /// takes, and whether this tab has since gone off screen for it. The date is
  /// read back once the tab is on screen again.
  var _awaitingBirthDate = false;
  var _leftForBirthDate = false;

  /// Fires when the soonest campaign open on this episode or the next one
  /// ends. The gate and the offer at the end are priced at build time, so
  /// without it a screen left open past the end would keep quoting a campaign
  /// price the checkout no longer charges.
  Timer? _campaignEnd;

  /// Shared by the gate's ways to pay for the episode, so one chosen keeps
  /// the others from starting until it has settled.
  final _paymentLock = PaymentLock();

  /// The store's recorded packs, heard so that a gate still short of coins
  /// reads the balance again once a pack held pending is granted.
  StreamSubscription<String>? _packsRecorded;
  StorePurchaser? _listenedPurchaser;

  /// The store's recorded subscriptions, heard so that a gate a plan held
  /// pending would open reads the body again once the plan is recorded.
  StreamSubscription<String>? _plansRecorded;
  StoreSubscriber? _listenedSubscriber;

  /// Whether the body last read is locked, which is when a granted pack can
  /// change what the screen offers.
  var _bodyLocked = false;

  @override
  void initState() {
    super.initState();
    // A reader who leaves the app on a page never pops this screen, and the
    // page they left on is the one they expect to come back to.
    WidgetsBinding.instance.addObserver(this);
  }

  /// Reloads whenever the reader signs in or out, because who is asking is
  /// what decides whether this body comes back at all — and where they last
  /// stopped in it — and whenever the locale changes, which the titles are
  /// read in.
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final purchaser = PurchaseScope.maybeOf(context)?.storePurchaser;
    if (!identical(purchaser, _listenedPurchaser)) {
      _listenedPurchaser = purchaser;
      unawaited(_packsRecorded?.cancel());
      _packsRecorded = purchaser?.recorded.where(isCoinPackProduct).listen((_) {
        if (mounted && _bodyLocked) {
          _reload();
        }
      });
    }
    final subscriber = PurchaseScope.maybeOf(context)?.storeSubscriber;
    if (!identical(subscriber, _listenedSubscriber)) {
      _listenedSubscriber = subscriber;
      unawaited(_plansRecorded?.cancel());
      _plansRecorded = subscriber?.recorded.listen((_) {
        if (mounted && _bodyLocked) {
          _reload();
        }
      });
    }
    final catalog = CatalogScope.of(context);
    final accessToken = AuthScope.of(context).accessToken;
    final locale = Localizations.localeOf(context).toLanguageTag();
    final active = AppTabScope.isActive(context);
    if (_awaitingBirthDate && !active) {
      _leftForBirthDate = true;
    }
    final returned = _leftForBirthDate && active;
    if (returned) {
      _awaitingBirthDate = false;
      _leftForBirthDate = false;
    }
    if (_started && accessToken == _accessToken) {
      final relocalized = locale != _locale;
      if (relocalized) {
        _locale = locale;
        _saver?.flush();
      }
      if (returned || relocalized) {
        _future = _load(
          catalog,
          AuthScope.of(context),
          waitFree: WaitFreeScope.maybeOf(context),
          purchase: PurchaseScope.maybeOf(context)?.repository,
          storePurchaser: PurchaseScope.maybeOf(context)?.storePurchaser,
          coins: CoinScope.maybeOf(context),
          resumeAt: relocalized ? _pageOnScreen : null,
        );
      }
      return;
    }
    if (!_started) {
      _reportTip();
    }
    _started = true;
    _accessToken = accessToken;
    _locale = locale;
    _pageOnScreen = null;
    _readerId = AuthScope.of(context).session?.userPublicId ?? '';
    // A code is quoted for the reader who entered it.
    _promotion = const NoPromotionCode();
    // A saver belongs to the session it records against. The page the reader
    // before this one was on is theirs and cannot be written with this
    // session, so a waiting page is dropped rather than carried over, and the
    // pages this reader turns to are recorded from nothing.
    _saver?.dispose();
    _saver = ReadingPositionSaver(
      send: (pageIndex) => catalog.saveReadingPosition(
        widget.seriesId,
        widget.episodeId,
        pageIndex,
        episodeInternalId: _episodeInternalId,
      ),
    );
    _recorder = EpisodeReadRecorder(
      send: () => catalog.markEpisodeAsRead(
        widget.episodeId,
        episodeInternalId: _episodeInternalId,
      ),
    );
    _future = _load(
      catalog,
      AuthScope.of(context),
      waitFree: WaitFreeScope.maybeOf(context),
      purchase: PurchaseScope.maybeOf(context)?.repository,
      storePurchaser: PurchaseScope.maybeOf(context)?.storePurchaser,
      coins: CoinScope.maybeOf(context),
      confirmPurchase: widget.checkout == CheckoutOutcome.success,
    );
    final purchase = PurchaseScope.maybeOf(context)?.repository;
    if (purchase != null) {
      unawaited(_loadAcceptsPayments(purchase));
    }
    final comments = CommentScope.maybeOf(context);
    if (comments != null) {
      unawaited(_loadCommentMode(comments));
    }
    final library = OfflineScope.maybeOf(context);
    if (library != null) {
      unawaited(_loadSaved(library, _readerId));
    }
  }

  /// Asks the device which episodes of this series it holds, so the offer at
  /// the end of the body can say whether the next one is already there.
  ///
  /// Which episodes are readable depends on who is signed in, so this is asked
  /// again whenever the session changes rather than kept from the last reader.
  Future<void> _loadSaved(OfflineLibrary library, String readerId) async {
    final saved = await library.readableEpisodeIds(
      widget.seriesId,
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

  /// Asks the tenant whether it takes comments at all, which is what decides
  /// that the end of the episode offers them.
  Future<void> _loadCommentMode(CommentRepository comments) async {
    bool offered;
    try {
      offered = (await comments.commentMode()).takesComments;
    } on CommentFailure {
      // Nobody could be asked, which is not the tenant saying no.
      offered = true;
    }
    if (!mounted) {
      return;
    }
    setState(() {
      _commentsOffered = offered;
    });
  }

  Future<void> _loadAcceptsPayments(PurchaseRepository purchase) async {
    // Either read failing offers no purchase, and a currency that cannot be
    // read shows no price.
    final (accepts, currency, route, invoice, promotionCodes) = await (
      purchase.acceptsPayments().onError<PurchaseFailure>((_, _) => false),
      purchase
          .currency()
          .then<String?>((currency) => currency)
          .onError<PurchaseFailure>((_, _) => null),
      purchase
          .appPurchaseRoute()
          .then<AppPurchaseRoute?>((route) => route)
          .onError<PurchaseFailure>((_, _) => null),
      purchase.invoice().onError<PurchaseFailure>((_, _) => TenantInvoice.none),
      purchase.acceptsPromotionCodes().onError<PurchaseFailure>(
        (_, _) => false,
      ),
    ).wait;
    if (!mounted) {
      return;
    }
    setState(() {
      _acceptsPayments =
          accepts &&
          (route == AppPurchaseRoute.store ||
              route == AppPurchaseRoute.externalCheckout && currency != null);
      _currency = currency;
      _taxIncluded = invoice.taxIncluded;
      _purchaseRoute = route;
      _acceptsPromotionCodes = promotionCodes;
    });
  }

  @override
  void dispose() {
    _paymentLock.dispose();
    unawaited(_packsRecorded?.cancel());
    unawaited(_plansRecorded?.cancel());
    _campaignEnd?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    _saver?.flush();
    _saver?.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden) {
      _saver?.flush();
    }
    if (state == AppLifecycleState.resumed && _awaitingPlan) {
      _awaitingPlan = false;
      _reload();
    }
  }

  /// The body and the page to open it on.
  ///
  /// The position is read once the body is: the API knows the episode by the
  /// internal id the body read returns.
  ///
  /// [confirmPurchase] reads a body that is still locked again after each of
  /// [checkoutConfirmationDelays], for a reader the browser has just sent
  /// back from paying.
  ///
  /// A body that stays locked is asked what [waitFree] offers on it,
  /// [purchase] whether a plan opens it, and [coins] what the reader's coins
  /// and the packs [storePurchaser] sells do for it, before the gate is drawn
  /// rather than after, so the gate does not change under a reader already
  /// reaching for its button.
  ///
  /// [resumeAt] is the page to open on in place of the one recorded, for a
  /// body read again while the reader is in it.
  Future<_OpenEpisode?> _load(
    CatalogRepository catalog,
    AuthController auth, {
    WaitFreeRepository? waitFree,
    PurchaseRepository? purchase,
    StorePurchaser? storePurchaser,
    CoinRepository? coins,
    bool confirmPurchase = false,
    int? resumeAt,
  }) async {
    final locale = _locale;
    var detail = await catalog.getEpisode(
      widget.seriesId,
      widget.episodeId,
      locale: locale,
    );
    if (confirmPurchase) {
      for (final delay in checkoutConfirmationDelays) {
        if (detail?.access != EpisodeAccess.locked) {
          break;
        }
        await Future<void>.delayed(delay);
        if (!mounted) {
          break;
        }
        detail = await catalog.getEpisode(
          widget.seriesId,
          widget.episodeId,
          locale: locale,
        );
      }
    }
    if (detail == null) {
      return null;
    }
    _episodeInternalId = detail.episode.internalId;
    _bodyLocked = detail.access == EpisodeAccess.locked;
    if (mounted) {
      _scheduleCampaignEnd(detail);
    }
    final saved = resumeAt ?? await _savedPageIndex(catalog);
    // Asked only where the answer decides what is shown: a rating to gate, or
    // a body withheld over an age.
    final age =
        detail.access == EpisodeAccess.ageRestricted ||
            isRestrictedAgeRating(detail.ageRating)
        ? await _readerAge(auth)
        : null;
    final offer = waitFree == null
        ? null
        : await readWaitFreeOffer(
            catalog: catalog,
            waitFree: waitFree,
            detail: detail,
            signedIn: auth.isSignedIn,
            locale: locale,
          );
    final plans = purchase == null
        ? const <SubscriptionPlan>[]
        : await subscriptionPlansOpening(
            purchase: purchase,
            catalog: catalog,
            detail: detail,
            locale: locale,
          );
    final coinOffer = coins == null || purchase == null
        ? null
        : await readCoinGateOffer(
            coins: coins,
            purchase: purchase,
            purchaser: storePurchaser,
            detail: detail,
            signedIn: auth.isSignedIn,
            locale: locale,
          );
    return _OpenEpisode(
      detail: detail,
      startPage: resumePageIndex(saved, detail.images.length),
      readerHasBirthDate: age?.hasBirthDate ?? false,
      provenRating: age?.provenAgeRating(DateTime.now()),
      waitFree: offer,
      plans: plans,
      coins: coinOffer,
    );
  }

  /// Sets [_campaignEnd] for the soonest campaign still open on [detail] or
  /// on the episode after it, or for none when neither has one.
  void _scheduleCampaignEnd(EpisodeDetail detail) {
    _campaignEnd?.cancel();
    final now = DateTime.now();
    DateTime? soonest;
    for (final campaign in [
      detail.episode.campaign,
      detail.nextEpisode?.campaign,
    ]) {
      final end = campaign?.endsAt;
      if (end != null &&
          end.isAfter(now) &&
          (soonest == null || end.isBefore(soonest))) {
        soonest = end;
      }
    }
    if (soonest == null) {
      _campaignEnd = null;
      return;
    }
    final ended = soonest;
    _campaignEnd = windowEndTimer(
      end: ended,
      onStep: () {
        if (mounted) {
          _scheduleCampaignEnd(detail);
        }
      },
      onEnd: () {
        if (mounted) {
          if (ended == detail.episode.campaign?.endsAt &&
              detail.episode.storeProductId.isNotEmpty &&
              _bodyLocked) {
            _promotion = const NoPromotionCode();
            _reload();
            return;
          }
          setState(() {
            // A code was quoted against the campaign's price, and the checkout
            // now takes it off the regular one, so the quote names nothing the
            // reader would be charged.
            if (ended == detail.episode.campaign?.endsAt) {
              _promotion = const NoPromotionCode();
            }
            _scheduleCampaignEnd(detail);
          });
        }
      },
    );
  }

  /// A read that fails answers as an account holding no date. The gate then
  /// points at the one thing the reader can still do rather than telling them
  /// their age is the problem.
  Future<ReaderAge?> _readerAge(AuthController auth) async {
    try {
      return await auth.readReaderAge();
    } on AuthFailure {
      return null;
    }
  }

  /// Where the reader stopped, or `null` when nothing says.
  ///
  /// A position that could not be read is not what makes an episode
  /// unreadable: the reader opens at the first page.
  Future<int?> _savedPageIndex(CatalogRepository catalog) async {
    try {
      return await catalog.getReadingPosition(
        widget.seriesId,
        widget.episodeId,
        episodeInternalId: _episodeInternalId,
      );
    } on CatalogFailure {
      return null;
    }
  }

  /// Sends a store transaction the server could not take yet again before
  /// reading the body, since only that confirmation opens it, without waiting
  /// for the wait a retry is spaced out by: the reader asked for it.
  Future<void> _checkAgain() async {
    await PurchaseScope.maybeOf(
      context,
    )?.storePurchaser?.reconcile(immediately: true);
    if (mounted) {
      _reload();
    }
  }

  void _reload() {
    setState(() {
      _future = _load(
        CatalogScope.of(context),
        AuthScope.of(context),
        waitFree: WaitFreeScope.maybeOf(context),
        purchase: PurchaseScope.maybeOf(context)?.repository,
        storePurchaser: PurchaseScope.maybeOf(context)?.storePurchaser,
        coins: CoinScope.maybeOf(context),
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return FutureBuilder<_OpenEpisode?>(
      future: _future,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return _shell(
            title: messages.viewerTitle,
            body: const Center(
              key: ValueKey('episode-viewer-loading'),
              child: CircularProgressIndicator(color: Colors.white),
            ),
          );
        }
        if (snapshot.hasError) {
          return _shell(
            title: messages.viewerTitle,
            body: _ViewerMessage(
              key: const ValueKey('episode-viewer-error'),
              message: _errorCopy(messages, snapshot.error),
              action: RetryHold(
                key: ObjectKey(snapshot.error),
                wait: failureRetryAfter(snapshot.error),
                builder: (context, held) => FilledButton(
                  style: filledButtonOnBlack,
                  onPressed: held ? null : _reload,
                  child: AutospacedText(messages.commonRetry),
                ),
              ),
            ),
          );
        }
        final open = snapshot.data;
        if (open == null) {
          return _shell(
            title: messages.viewerTitle,
            body: _ViewerMessage(
              key: const ValueKey('episode-not-found'),
              message: messages.viewerNotFound(id: widget.episodeId),
              action: FilledButton(
                onPressed: () => context.goInTab(
                  AppRoutes.seriesDetailPath(widget.seriesId),
                ),
                child: AutospacedText(messages.viewerBackToSeries),
              ),
            ),
          );
        }
        return _shell(
          title: open.detail.episode.title,
          titleLocale: open.detail.episode.textLocale,
          credits: open.detail.creators,
          share: LinkScope.maybeOf(context)?.share == null
              ? null
              : ShareAction(
                  key: const ValueKey('episode-share'),
                  path: AppRoutes.episodeViewerPath(
                    widget.seriesId,
                    widget.episodeId,
                  ),
                  title: open.detail.episode.title,
                  workTitle: open.detail.seriesTitle,
                  credits: open.detail.creators,
                ),
          // A reader the tenant's age rule stops is told so first: a rating
          // they declared here would not open the pages for them.
          body: open.detail.access == EpisodeAccess.ageRestricted
              ? _ageRestricted(messages, open)
              : AgeRatingGate(
                  rating: open.detail.ageRating,
                  seriesTitle: open.detail.seriesTitle,
                  provenRating: open.provenRating,
                  child: ContentViewRecorder(
                    kind: ContentViewKind.episode,
                    targetId: open.detail.episode.internalId,
                    child: _body(messages, open),
                  ),
                ),
        );
      },
    );
  }

  Widget _body(AppMessages messages, _OpenEpisode open) {
    final detail = open.detail;
    if (detail.access == EpisodeAccess.locked) {
      return _locked(
        messages,
        detail,
        open.waitFree,
        plans: open.plans,
        coins: open.coins,
      );
    }
    if (detail.images.isEmpty) {
      return _ViewerMessage(
        key: const ValueKey('episode-empty'),
        message: messages.viewerNoPages,
      );
    }
    final next = detail.nextEpisode;
    final previous = detail.previousEpisode;
    return ScreenCaptureNotice(
      episodeId: widget.episodeId,
      child: EpisodeReader(
        images: detail.images,
        imageHeaders: detail.imageRequestHeaders,
        imageOrigin: detail.imageRequestOrigin,
        readingDirection: detail.readingDirection,
        spreadStartIndex: detail.spreadStartIndex,
        initialPageIndex: open.startPage,
        onPageChanged: (pageIndex) {
          _pageOnScreen = pageIndex;
          _saver?.save(pageIndex);
        },
        onFinished: () => _recorder?.record(),
        endScreen: EpisodeEndPanel(
          detail: detail,
          nextSavedOffline: next != null && _saved.contains(next.id),
          acceptsPayments: _acceptsPayments,
          currency: _currency,
          taxIncluded: _taxIncluded,
          onOpenNext: _open,
          onOpenComments: _commentsOffered ? _openComments : null,
          onBackToSeries: () =>
              context.goInTab(AppRoutes.seriesDetailPath(widget.seriesId)),
        ),
        onNextEpisode: next == null ? null : () => _open(next),
        onPreviousEpisode: previous == null ? null : () => _open(previous),
        pageStore: OfflineScope.maybeOf(context),
      ),
    );
  }

  /// Tells the reader how the tip the browser handed back ended, once the
  /// screen is up to show it.
  void _reportTip() {
    final tip = widget.tip;
    if (tip == null) {
      return;
    }
    final messages = AppMessages.of(context);
    final message = switch (tip) {
      CheckoutOutcome.success => messages.tipThanks,
      CheckoutOutcome.cancelled => messages.tipCancelled,
    };
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: AutospacedText(message)));
      }
    });
  }

  /// What stands where the pages would be while the episode is not the
  /// reader's: its blurred opening pages, and over them why, the
  /// wait-for-free ticket, the purchase, and the plans that open it where the
  /// series and the tenant offer them, and the nearest later episode the
  /// reader could read instead.
  ///
  /// The plans are offered where a plan the tenant sells opens the episode:
  /// on the site in the browser where the tenant sells through its web
  /// checkout, and in a sheet of the app where it sells through the store,
  /// which lists the plans the store sells. An app on the store route sends
  /// nobody to the site for one.
  ///
  /// The tenant's coins are offered on the store route alone, and lead where
  /// the reader's coins pay for the episode: the purchase stands beside them
  /// in outline then.
  ///
  /// An episode that opens its first pages as a preview shows them first, and
  /// the gate is the screen after the last of them, saying the preview has
  /// ended: the reader meets it where the free part stops.
  Widget _locked(
    AppMessages messages,
    EpisodeDetail detail,
    WaitFreeOffer? waitFree, {
    required List<SubscriptionPlan> plans,
    CoinGateOffer? coins,
  }) {
    final signedIn = AuthScope.of(context).isSignedIn;
    // The browser reported the payment and the API has not recorded it yet.
    if (signedIn && widget.checkout == CheckoutOutcome.success) {
      return _gate(
        detail,
        key: const ValueKey('episode-purchase-confirming'),
        message: messages.purchaseConfirming,
        actions: [
          OutlinedButton(
            key: const ValueKey('episode-purchase-check-again'),
            onPressed: () => unawaited(_checkAgain()),
            child: AutospacedText(messages.purchaseCheckAgain),
          ),
        ],
      );
    }
    final sold =
        _acceptsPayments &&
        detail.episode.price > 0 &&
        PurchaseScope.maybeOf(context) != null;
    // The app must not steer the reader to an outside checkout, so it names
    // the website without linking to it.
    final soldOnWeb =
        sold && detail.episode.purchaseSurface == EpisodePurchaseSurface.web;
    void onStorePurchase() => context.pushReplacementInTab(
      AppRoutes.episodeViewerPath(
        widget.seriesId,
        widget.episodeId,
        checkout: CheckoutOutcome.success,
      ),
    );
    final campaign = detail.episode.campaignAt(DateTime.now());
    final basePrice = campaign?.price ?? detail.episode.price;
    final coinSection = coins != null && CoinGateSection.shows(coins)
        ? CoinGateSection(
            offer: coins,
            episodeInternalId: detail.episode.internalId,
            rentalPeriodHours: detail.episode.rentalPeriodHours,
            onOpened: _reload,
            onChanged: _reload,
            lock: _paymentLock,
          )
        : null;
    final buySale = PromotionCodeSale.episode(detail.episode.internalId);
    final buyQuote = _promotion.quoteOf(buySale);
    final storeProductId = _sellsInStore
        ? episodeStoreProductId(detail.episode.storeProductId, basePrice)
        : null;
    final buy = sold && !soldOnWeb
        ? BuyEpisodeButton(
            episodeId: widget.episodeId,
            episodeInternalId: detail.episode.internalId,
            price: buyQuote?.price ?? basePrice,
            listPrice: buyQuote?.listPrice,
            storeProductId: storeProductId == null || buyQuote == null
                ? storeProductId
                : episodeStoreProductId(
                    buyQuote.storeProductId,
                    buyQuote.price,
                  ),
            storeListProductId: buyQuote == null ? '' : storeProductId ?? '',
            promotionCode: _promotion.codeFor(buySale),
            onPromotionCodeRefused: _refusePromotionCode,
            currency: _currency,
            taxIncluded: _taxIncluded,
            onAlreadyPurchased: _reload,
            onStorePurchase: onStorePurchase,
            outlined: coins is CoinOffer && coins.leads,
            lock: _paymentLock,
          )
        : null;
    // A rented episode is offered both ways, each naming what it costs, since
    // the choice is between those two prices.
    final rentSale = PromotionCodeSale.episode(
      detail.episode.internalId,
      kind: PurchaseKind.rental,
    );
    final rentQuote = _promotion.quoteOf(rentSale);
    final rent = buy != null && _sellsOnWeb && detail.episode.isRented
        ? BuyEpisodeButton(
            episodeId: widget.episodeId,
            episodeInternalId: detail.episode.internalId,
            price: rentQuote?.price ?? detail.episode.rentalPrice,
            listPrice: rentQuote?.listPrice,
            promotionCode: _promotion.codeFor(rentSale),
            onPromotionCodeRefused: _refusePromotionCode,
            rentalPeriodHours: detail.episode.rentalPeriodHours,
            currency: _currency!,
            taxIncluded: _taxIncluded,
            onAlreadyPurchased: _reload,
            onStorePurchase: onStorePurchase,
            lock: _paymentLock,
          )
        : null;
    final promotionCodeField = buy != null && signedIn && _acceptsPromotionCodes
        ? PromotionCodeField(
            sales: [buySale, if (rent != null) rentSale],
            store: _sellsInStore,
            state: _promotion,
            onChanged: (state) => setState(() {
              _promotion = state;
            }),
            lock: _paymentLock,
          )
        : null;
    // A ready ticket opens the body for nothing, so the gate leads with it
    // rather than with why the body is closed, which a reader holding the
    // ticket would read as a refusal. A checkout the reader just cancelled is
    // still said first, with the ticket under it.
    final ticketLeads =
        waitFree is WaitFreeReady &&
        widget.checkout != CheckoutOutcome.cancelled;
    final String message;
    if (waitFree is WaitFreeReady && ticketLeads) {
      message = waitFreeReadyMessage(messages, waitFree, DateTime.now());
    } else if (widget.checkout == CheckoutOutcome.cancelled) {
      message = messages.purchaseCancelled;
    } else if (soldOnWeb) {
      message = signedIn
          ? messages.viewerLockedSoldOnWeb
          : messages.viewerLockedSoldOnWebSignedOut;
    } else if (signedIn) {
      message = messages.viewerLocked;
    } else {
      message = messages.viewerLockedSignedOut;
    }
    // A ready ticket opens the body for nothing, so it comes before the
    // purchase that opens it for a price.
    final ticket = waitFree is WaitFreeReady
        ? UseWaitFreeTicketButton(
            episodeInternalId: detail.episode.internalId,
            onOpened: _reload,
            onRefused: _reload,
          )
        : null;
    final site = LinkScope.maybeOf(context)?.site;
    final subscriber = PurchaseScope.maybeOf(context)?.storeSubscriber;
    final storePlans = subscriber == null
        ? const <SubscriptionPlan>[]
        : [
            for (final plan in plans)
              if (plan.productIdIn(subscriber.store).isNotEmpty) plan,
          ];
    final VoidCallback? onSeePlans;
    if (!_acceptsPayments || PurchaseScope.maybeOf(context) == null) {
      onSeePlans = null;
    } else if (_sellsOnWeb) {
      onSeePlans = plans.isNotEmpty && site != null
          ? () => unawaited(_openPlans(site))
          : null;
    } else {
      onSeePlans = subscriber != null && storePlans.isNotEmpty
          ? () => unawaited(_openStorePlans(subscriber, storePlans))
          : null;
    }
    final seePlans = onSeePlans == null
        ? null
        : ListenableBuilder(
            listenable: _paymentLock,
            builder: (context, _) => OutlinedButton(
              key: const ValueKey('episode-see-plans'),
              onPressed: _paymentLock.held ? null : onSeePlans,
              child: AutospacedText(messages.purchaseSeePlans),
            ),
          );
    final Widget? accessAction;
    if (buy != null) {
      accessAction = buy;
    } else if (!signedIn) {
      accessAction = FilledButton(
        onPressed: () => context.pushInTab(AppRoutes.signIn),
        child: AutospacedText(messages.commonSignIn),
      );
    } else {
      accessAction = null;
    }
    // The free episode is a way around this one rather than into it, so it is
    // a link under the actions rather than a third button beside them.
    final nextFree = detail.nextFreeEpisode;
    final afterPreview = detail.previewPages.isNotEmpty;
    final gate = _gate(
      detail,
      key: const ValueKey('episode-locked'),
      afterPreview: afterPreview,
      badge: buy == null || campaign == null
          ? null
          : CampaignPriceNote(
              key: const ValueKey('episode-campaign'),
              price: detail.episode.price,
              currency: _sellsInStore ? null : _currency,
              endsAt: campaign.endsAt,
              alignment: WrapAlignment.center,
            ),
      title: ticketLeads
          ? messages.viewerWaitFreeReadyTitle
          : afterPreview
          ? messages.viewerPreviewEndedTitle
          : messages.viewerLockedTitle,
      message: message,
      notice: switch ((waitFree, coinSection)) {
        (_, final coinSection?) when ticketLeads => coinSection,
        (_, null) when ticketLeads => null,
        (null, null) => null,
        (final waitFree?, null) => WaitFreeNotice(
          offer: waitFree,
          onRecharged: _reload,
        ),
        (null, final coinSection?) => coinSection,
        (final waitFree?, final coinSection?) => Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            WaitFreeNotice(offer: waitFree, onRecharged: _reload),
            const SizedBox(height: 16),
            coinSection,
          ],
        ),
      },
      actions: [
        ?ticket,
        ?accessAction,
        ?rent,
        ?promotionCodeField,
        ?seePlans,
        _backToSeries(messages),
      ],
      footer: nextFree == null
          ? null
          : TextButton(
              key: const ValueKey('episode-next-free'),
              onPressed: () => _open(nextFree),
              child: AutospacedText(
                messages.viewerNextFreeEpisode(
                  number: messages.formatInteger(nextFree.orderIndex),
                ),
                textAlign: TextAlign.center,
              ),
            ),
    );
    return afterPreview ? _preview(detail, gate) : gate;
  }

  /// Puts the buttons back at their prices and says why, for a code that
  /// stopped working between being quoted and being used.
  void _refusePromotionCode(PurchaseFailureKind reason) {
    setState(() {
      _promotion = RefusedPromotionCode(code: _promotion.code, reason: reason);
    });
  }

  /// [detail]'s preview pages in the reader, with [gate] as the screen after
  /// the last of them.
  ///
  /// They are turned as a body is, in the episode's reading direction and
  /// paired from its spread start, and the counter counts them alone. Nothing
  /// of the reading is kept: no page is saved to the device, no position is
  /// recorded, and reaching the gate is not finishing the episode, so a
  /// reader who buys it opens the body on its first page. One the browser
  /// hands back from a checkout opens on the gate they left from.
  Widget _preview(EpisodeDetail detail, Widget gate) {
    final next = detail.nextEpisode;
    final previous = detail.previousEpisode;
    return ScreenCaptureNotice(
      episodeId: widget.episodeId,
      child: EpisodeReader(
        key: const ValueKey('episode-preview'),
        images: detail.previewPages,
        imageHeaders: detail.imageRequestHeaders,
        imageOrigin: detail.imageRequestOrigin,
        readingDirection: detail.readingDirection,
        spreadStartIndex: detail.spreadStartIndex,
        opensOnEndScreen: widget.checkout != null,
        endScreen: gate,
        onNextEpisode: next == null ? null : () => _open(next),
        onPreviousEpisode: previous == null ? null : () => _open(previous),
      ),
    );
  }

  /// What stands where the pages would be when the tenant makes a reader
  /// prove an age for this series and they have not: the blurred opening
  /// pages, with the age gate over them.
  ///
  /// Its three states are the three things that can be missing: the session,
  /// the birth date, or the years themselves. Unlike a locked episode it offers
  /// no free one to read instead: the rule covers the whole series, so every
  /// episode of it is closed the same way.
  Widget _ageRestricted(AppMessages messages, _OpenEpisode open) {
    final String message;
    final Widget? ageAction;
    if (!AuthScope.of(context).isSignedIn) {
      message = messages.viewerAgeRestrictedGuest;
      ageAction = FilledButton(
        onPressed: () => context.pushInTab(AppRoutes.signIn),
        child: AutospacedText(messages.commonSignIn),
      );
    } else if (open.readerHasBirthDate) {
      message = messages.viewerAgeRestrictedTooYoung;
      ageAction = null;
    } else {
      message = messages.viewerAgeRestrictedNoBirthDate;
      ageAction = FilledButton(
        onPressed: _addBirthDate,
        child: AutospacedText(messages.viewerAgeRestrictedAddBirthDate),
      );
    }
    // A reader who can still prove their age is told the episode is free
    // for now, since proving it in time is what reads it for nothing. One the
    // rule stops for good is not offered what they cannot take.
    final freeUntil = open.detail.episode.isFreeAt(DateTime.now())
        ? open.detail.episode.freeUntil
        : null;
    return _gate(
      open.detail,
      key: const ValueKey('episode-age-restricted'),
      badge: freeUntil == null || open.readerHasBirthDate
          ? null
          : FreeUntilBadge(
              key: const ValueKey('episode-free-until'),
              freeUntil: freeUntil,
            ),
      title: messages.viewerAgeRestrictedTitle,
      message: message,
      actions: [?ageAction, _backToSeries(messages)],
    );
  }

  /// A gate drawn over [detail]'s blurred opening pages, or, [afterPreview],
  /// on the reader's dark screen past the preview pages, where the reader has
  /// just seen those pages whole and the controls are drawn over its bottom.
  Widget _gate(
    EpisodeDetail detail, {
    required Key key,
    required String message,
    bool afterPreview = false,
    Widget? badge,
    String? title,
    Widget? notice,
    List<Widget> actions = const [],
    Widget? footer,
  }) {
    return EpisodeGateFrame(
      key: key,
      previewImages: afterPreview ? const [] : detail.previewImages,
      previewHeaders: detail.previewImageRequestHeaders,
      readingDirection: detail.readingDirection,
      bottomInset: afterPreview ? readerControlsClearance : 0,
      badge: badge,
      title: title,
      message: message,
      notice: notice,
      actions: actions,
      footer: footer,
    );
  }

  /// Hands the reader to the plans on the tenant's site, in the browser a
  /// checkout opens in, where they choose a plan and pay for it.
  Future<void> _openPlans(PublicSite site) async {
    final purchase = PurchaseScope.maybeOf(context);
    if (purchase == null) {
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final messages = AppMessages.of(context);
    final url = site.uriFor(
      subscriptionPlansPath,
      locale: Localizations.localeOf(context).toLanguageTag(),
    );
    _awaitingPlan = true;
    if (!await purchase.launcher!.open(url)) {
      _awaitingPlan = false;
      messenger.showSnackBar(
        SnackBar(content: AutospacedText(messages.purchasePlansOpenFailed)),
      );
    }
  }

  /// Lists [plans] in a sheet of the app, as the store sells them, and
  /// subscribes the reader to the one they choose with the store's payment
  /// sheet. A subscription the store took is confirmed as a purchase is: the
  /// gate says the payment is being confirmed, and the body is read again
  /// until it opens.
  Future<void> _openStorePlans(
    StoreSubscriber subscriber,
    List<SubscriptionPlan> plans,
  ) async {
    if (!_paymentLock.acquire()) {
      return;
    }
    Future<StoreSubscriptionOutcome>? subscribing;
    Object? result;
    try {
      result = await showSubscriptionPlansSheet(
        context,
        plans: plans,
        subscriber: subscriber,
        subscribe: (planId) => subscribing = subscriber.subscribe(planId),
      );
      // A sheet dismissed while a subscription was under way leaves it
      // running: the lock stays held, and its outcome is the screen's to
      // report, until it settles.
      final pending = subscribing;
      if (result == null && pending != null) {
        try {
          final outcome = await pending;
          result = outcome == StoreSubscriptionOutcome.cancelled
              ? null
              : outcome;
        } on PurchaseFailure catch (failure) {
          result = failure;
        }
      }
    } finally {
      _paymentLock.release();
    }
    if (!mounted) {
      return;
    }
    final messages = AppMessages.of(context);
    void report(String message) => ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: AutospacedText(message)));
    switch (result) {
      case StoreSubscriptionOutcome.subscribed ||
          StoreSubscriptionOutcome.pending:
        context.pushReplacementInTab(
          AppRoutes.episodeViewerPath(
            widget.seriesId,
            widget.episodeId,
            checkout: CheckoutOutcome.success,
          ),
        );
      case PurchaseFailure(:final kind):
        switch (kind) {
          case PurchaseFailureKind.sessionExpired:
            // The app has signed the reader out and offers the way back in.
            break;
          case PurchaseFailureKind.alreadyPurchased:
            // The reader holds a plan already, which may be the one that
            // opens the episode.
            report(messages.purchaseAlreadySubscribed);
            _reload();
          case PurchaseFailureKind.network:
            report(messages.errorsRpcUnavailable);
          case PurchaseFailureKind.rateLimited:
            report(messages.errorsRpcRateLimited);
          case PurchaseFailureKind.storeUnavailable:
            report(messages.purchaseStoreUnavailable);
          case PurchaseFailureKind.notSold || PurchaseFailureKind.gone:
            report(messages.purchaseSubscriptionUnavailable);
            _reload();
          case PurchaseFailureKind.notSettled ||
              PurchaseFailureKind.otherAccount ||
              PurchaseFailureKind.transactionRefused ||
              PurchaseFailureKind.promotionCodeInvalid ||
              PurchaseFailureKind.promotionCodeExpired ||
              PurchaseFailureKind.promotionCodeExhausted ||
              PurchaseFailureKind.promotionCodeAlreadyRedeemed ||
              PurchaseFailureKind.promotionCodeNotApplicable ||
              PurchaseFailureKind.promotionCodeNotInApp ||
              PurchaseFailureKind.promotionCodeRateLimited ||
              PurchaseFailureKind.serverFault ||
              PurchaseFailureKind.unexpected:
            report(messages.purchaseSubscriptionFailed);
        }
      case _:
      // The sheet was dismissed.
    }
  }

  Widget _backToSeries(AppMessages messages) {
    return OutlinedButton(
      key: const ValueKey('episode-gate-series'),
      onPressed: () =>
          context.goInTab(AppRoutes.seriesDetailPath(widget.seriesId)),
      child: AutospacedText(messages.viewerBackToSeries),
    );
  }

  /// Opens the account tab, where the date is recorded, and reads the episode
  /// again once the reader comes back to this one.
  void _addBirthDate() {
    _awaitingBirthDate = true;
    context.go(AppRoutes.account);
  }

  /// Opens what the other readers of this episode had to say about it, which
  /// the reader reaches once they have read it themselves.
  void _openComments() {
    context.pushInTab(
      AppRoutes.episodeCommentsPath(widget.seriesId, widget.episodeId),
    );
  }

  /// Opens [episode] in place of this one.
  ///
  /// The viewer replaces itself rather than stacking, so a reader who has gone
  /// through several episodes leaves the last of them for the series screen
  /// they opened the first from, instead of walking back through every episode
  /// they read.
  void _open(EpisodeNeighbor episode) {
    context.pushReplacementInTab(
      AppRoutes.episodeViewerPath(widget.seriesId, episode.id),
    );
  }

  /// The reader is dark so a page carries the screen; every state of this
  /// route shares that shell to keep the transition from one to the next from
  /// flashing.
  Widget _shell({
    required String title,
    required Widget body,
    Locale? titleLocale,
    List<SeriesCreator> credits = const [],
    Widget? share,
  }) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        // The episode's own credits under its title, never the series': an
        // artist who took over part way through is on the episodes they drew.
        title: credits.isEmpty
            ? AutospacedText(title, locale: titleLocale)
            : Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  AutospacedText(
                    title,
                    locale: titleLocale,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  CreatorCredits(
                    key: const ValueKey('episode-credits'),
                    credits: credits,
                    style: Theme.of(context).textTheme.bodySmall,
                    roleColor: Colors.white70,
                    nameColor: Colors.white,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        actions: [?share],
      ),
      body: body,
    );
  }

  String _errorCopy(AppMessages messages, Object? error) {
    if (error is! CatalogFailure) {
      return messages.viewerLoadFailed;
    }
    return switch (error.kind) {
      CatalogFailureKind.network => messages.errorsRpcUnavailable,
      CatalogFailureKind.notSaved => messages.viewerOfflineNotSaved,
      CatalogFailureKind.saveExpired => messages.viewerSaveExpired,
      CatalogFailureKind.sessionExpired => messages.errorsRpcUnauthenticated,
      CatalogFailureKind.rateLimited => messages.errorsRpcRateLimited,
      CatalogFailureKind.unexpected => messages.viewerLoadFailed,
    };
  }
}

class _ViewerMessage extends StatelessWidget {
  const _ViewerMessage({super.key, required this.message, this.action});

  final String message;

  /// The one thing the reader can do about [message], if there is one.
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            AutospacedText(
              message,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white),
            ),
            if (action case final action?) ...[
              const SizedBox(height: 16),
              action,
            ],
          ],
        ),
      ),
    );
  }
}
