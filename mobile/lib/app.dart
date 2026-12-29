import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:in_app_purchase_platform_interface/in_app_purchase_platform_interface.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:publira/announcements/announcement_board.dart';
import 'package:publira/announcements/dismissed_announcement_store.dart';
import 'package:publira/announcements/http_announcement_repository.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/auth/account_icon_picker.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/http_auth_repository.dart';
import 'package:publira/auth/legal_page_agreements.dart';
import 'package:publira/auth/native_provider_sign_in.dart';
import 'package:publira/auth/passkey.dart';
import 'package:publira/auth/platform_passkey_authenticator.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/auth/session_store.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/http_catalog_repository.dart';
import 'package:publira/coins/coin_repository.dart';
import 'package:publira/coins/http_coin_repository.dart';
import 'package:publira/comments/comment_repository.dart';
import 'package:publira/comments/http_comment_repository.dart';
import 'package:publira/config.dart';
import 'package:publira/contact/contact_repository.dart';
import 'package:publira/contact/http_contact_repository.dart';
import 'package:publira/content_views/anonymous_id_store.dart';
import 'package:publira/content_views/content_view_repository.dart';
import 'package:publira/content_views/http_content_view_repository.dart';
import 'package:publira/creator/creator_repository.dart';
import 'package:publira/creator/http_creator_repository.dart';
import 'package:publira/follow/follow_repository.dart';
import 'package:publira/follow/http_follow_repository.dart';
import 'package:publira/hdr/hdr_images.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/locale_negotiation.dart';
import 'package:publira/l10n/localizations.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/links/external_browser.dart';
import 'package:publira/links/incoming_links.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/links/share_sheet.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/notifications/http_notification_repository.dart';
import 'package:publira/notifications/notification_inbox.dart';
import 'package:publira/offline/episode_downloader.dart';
import 'package:publira/offline/file_offline_library.dart';
import 'package:publira/offline/offline_catalog_repository.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/offline/offline_scope.dart';
import 'package:publira/offline/progress_outbox.dart';
import 'package:publira/pages/http_page_repository.dart';
import 'package:publira/pages/page_repository.dart';
import 'package:publira/purchase/checkout_launcher.dart';
import 'package:publira/purchase/http_purchase_repository.dart';
import 'package:publira/purchase/payment_provider_choice.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/purchase/store_subscriber.dart';
import 'package:publira/push/http_push_repository.dart';
import 'package:publira/push/push_controller.dart';
import 'package:publira/push/push_device_store.dart';
import 'package:publira/push/push_messaging.dart';
import 'package:publira/push/push_scope.dart';
import 'package:publira/router.dart';
import 'package:publira/settings/age_rating_confirmation.dart';
import 'package:publira/tenant/app_support.dart';
import 'package:publira/tenant/app_update_screen.dart';
import 'package:publira/tenant/http_app_support_repository.dart';
import 'package:publira/tenant/tenant_availability.dart';
import 'package:publira/tenant/tenant_brand.dart';
import 'package:publira/tenant/tenant_brand_controller.dart';
import 'package:publira/tenant/tenant_brand_repository.dart';
import 'package:publira/tenant/tenant_theme.dart';
import 'package:publira/tenant/tenant_unavailable_screen.dart';
import 'package:publira/typography/autospaced_snack_bar_action.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/viewer/screen_captures.dart';
import 'package:publira/wait_free/http_wait_free_repository.dart';
import 'package:publira/wait_free/wait_free_repository.dart';

/// Root widget. Accepts [router], [catalog], and [auth] so tests can inject a
/// fresh [GoRouter], a fake or fixture-backed catalog, and a session that does
/// not touch the platform keychain.
///
/// The app renders in the locale [resolveAppLocale] decides, the way
/// `web-storefront` resolves one with the device standing in for the browser.
/// There is no in-app switcher: the device setting is the switch, and changing
/// it while the app runs re-renders every screen.
///
/// A session the API stopped accepting offers sign-in on the account tab.
class PubliraApp extends StatefulWidget {
  const PubliraApp({
    super.key,
    required this.router,
    required this.catalog,
    required this.auth,
    this.legalPageAgreements,
    this.providerSignIn,
    this.passkeyAuthenticator,
    this.iconPicker,
    this.comments,
    this.follows,
    this.contentViews,
    this.notifications,
    this.announcements,
    this.contact,
    this.creators,
    this.pages,
    this.purchases,
    this.checkoutLauncher,
    this.paymentProviderChoice,
    this.storePurchaser,
    this.storeSubscriber,
    this.coins,
    this.waitFree,
    this.offline,
    this.downloader,
    this.progress,
    this.push,
    this.ageRatingConfirmation,
    this.tenantDefaultLocale,
    this.tenantSupportedLocales,
    this.site,
    this.incomingLinks,
    this.share,
    this.browser,
    this.tenantBrand,
    this.tenantAvailability,
    this.appSupport,
    this.screenCaptures,
    this.hdrDisplay,
  });

  /// Wires the app to the public API described by [config].
  ///
  /// One [ConnectClient] serves the catalog and the auth calls alike, so every
  /// request carries whichever token the reader is signed in with, and one
  /// [TenantResolver] means the tenant is looked up once per run. [store] is
  /// the session's home, which an on-device test replaces so it does not carry
  /// a session from one test to the next, and is [sessionStoreFor] when left
  /// out.
  ///
  /// [offline] is what the device keeps for reading without a network, which
  /// an on-device test replaces so it does not carry saved episodes from one
  /// test to the next.
  ///
  /// [checkoutLauncher] opens a checkout page, which an on-device test
  /// replaces so a purchase does not leave the app for a real browser.
  ///
  /// [dismissedAnnouncements] remembers the banner the reader closed, which an
  /// on-device test replaces so a closed banner does not carry from one test
  /// to the next, and [paymentProviderChoice] the provider the reader last
  /// paid through on the web, which one replaces for the same reason.
  ///
  /// [anonymousIds] keeps the identifier a signed-out reader's views are
  /// counted under, which an on-device test replaces so one test's reader is
  /// not the next one's.
  ///
  /// [inAppPurchase] is the store's in-app purchase, which `main` hands over on
  /// iOS and Android. An on-device test leaves it out, and the app then offers
  /// no store purchase, since a test device has no store account to buy with.
  ///
  /// [messaging] is the device's notification service, which `main` resolves
  /// before the first frame because initializing Firebase is asynchronous. It
  /// is `null` for a build carrying no Firebase project, and push is off then.
  ///
  /// [hdrDisplay] says whether the screen shows HDR, which `main` reads before
  /// the first frame too. Images are asked for in SDR when it is left out.
  factory PubliraApp.fromConfig({
    Key? key,
    AppConfig? config,
    GoRouter? router,
    SessionStore? store,
    OfflineLibrary? offline,
    PushMessaging? messaging,
    InAppPurchasePlatform? inAppPurchase,
    PushDeviceStore pushDevices = const SecurePushDeviceStore(),
    AgeRatingConfirmationStore ageRatingConfirmation =
        const FileAgeRatingConfirmationStore(),
    IncomingLinks? incomingLinks,
    ShareSheet? share,
    ExternalBrowser browser = const PluginExternalBrowser(),
    CheckoutLauncher? checkoutLauncher,
    DismissedAnnouncementStore dismissedAnnouncements =
        const FileDismissedAnnouncementStore(),
    PaymentProviderChoiceStore paymentProviderChoice =
        const FilePaymentProviderChoiceStore(),
    AnonymousIdStore anonymousIds = const FileAnonymousIdStore(),
    ProviderSignIn? providerSignIn,
    PasskeyAuthenticator? passkeyAuthenticator,
    AccountIconPicker? iconPicker,
    HdrDisplay? hdrDisplay,
  }) {
    final resolved = config ?? AppConfig.fromEnvironment();
    final library =
        offline ?? FileOfflineLibrary(tenantHost: resolved.tenantHost);
    late final AuthController auth;
    late final TenantResolver tenants;
    late final LegalPageAgreements agreements;
    final availability = TenantAvailability(check: () => tenants.confirm());
    final client = ConnectClient(
      baseUrl: resolved.baseUrl,
      accessToken: () => auth.accessToken,
      availability: availability,
      onLegalPageAgreementRequired: () => agreements.reportRequired(),
      onAccessTokenRefused: (token) => auth.reportRefusedToken(token),
    );
    tenants = TenantResolver(client: client, tenantHost: resolved.tenantHost);
    auth = AuthController(
      repository: HttpAuthRepository(
        config: resolved,
        client: client,
        tenants: tenants,
      ),
      store: store ?? sessionStoreFor(resolved),
      imageRequestHeaders: resolved.publicImageRequestHeaders,
    );
    agreements = LegalPageAgreements(auth: auth);
    final purchaseStore = inAppPurchase == null
        ? null
        : deviceInAppPurchaseStore();
    final purchases = HttpPurchaseRepository(
      client: client,
      tenants: tenants,
      store: purchaseStore,
    );
    final storeSubscriber = inAppPurchase == null || purchaseStore == null
        ? null
        : StoreSubscriber(
            platform: inAppPurchase,
            store: purchaseStore,
            repository: purchases,
            applicationId: () =>
                PackageInfo.fromPlatform().then((info) => info.packageName),
            readerId: () => auth.session?.userPublicId ?? '',
          );
    final waitFree = HttpWaitFreeRepository(client: client, tenants: tenants);
    final catalog = OfflineCatalogRepository(
      origin: HttpCatalogRepository(
        config: resolved,
        client: client,
        tenants: tenants,
      ),
      library: library,
      readerId: () => auth.session?.userPublicId ?? '',
      imageRequestHeaders: resolved.publicImageRequestHeaders,
      waitFree: waitFree,
    );
    return PubliraApp(
      key: key,
      router: router ?? createAppRouter(),
      catalog: catalog,
      auth: auth,
      legalPageAgreements: agreements,
      providerSignIn:
          providerSignIn ??
          NativeProviderSignIn(
            googleIosClientId: resolved.googleIosClientId,
            tenantHost: resolved.tenantHost,
          ),
      // The passkey plugins implement only the app's own Android and iOS
      // builds.
      passkeyAuthenticator:
          passkeyAuthenticator ??
          (!kIsWeb &&
                  (defaultTargetPlatform == TargetPlatform.android ||
                      defaultTargetPlatform == TargetPlatform.iOS)
              ? PlatformPasskeyAuthenticator()
              : null),
      iconPicker: iconPicker ?? PluginAccountIconPicker(),
      comments: HttpCommentRepository(
        config: resolved,
        client: client,
        tenants: tenants,
      ),
      follows: HttpFollowRepository(client: client, tenants: tenants),
      contentViews: HttpContentViewRepository(
        client: client,
        tenants: tenants,
        anonymousIds: anonymousIds,
      ),
      notifications: NotificationInbox(
        repository: HttpNotificationRepository(
          client: client,
          tenants: tenants,
        ),
      ),
      announcements: AnnouncementBoard(
        repository: HttpAnnouncementRepository(
          client: client,
          tenants: tenants,
        ),
        dismissed: dismissedAnnouncements,
      ),
      contact: HttpContactRepository(client: client, tenants: tenants),
      creators: HttpCreatorRepository(
        config: resolved,
        client: client,
        tenants: tenants,
      ),
      pages: HttpPageRepository(client: client, tenants: tenants),
      purchases: purchases,
      checkoutLauncher: checkoutLauncher ?? const PluginCheckoutLauncher(),
      paymentProviderChoice: paymentProviderChoice,
      storePurchaser: storeSubscriber == null
          ? null
          : StorePurchaser(
              platform: storeSubscriber.platform,
              store: storeSubscriber.store,
              repository: purchases,
              readerId: () => auth.session?.userPublicId ?? '',
              isSubscription: storeSubscriber.isSubscription,
            ),
      storeSubscriber: storeSubscriber,
      coins: HttpCoinRepository(client: client, tenants: tenants),
      waitFree: waitFree,
      offline: library,
      downloader: EpisodeDownloader(
        catalog: catalog,
        library: library,
        readerId: () => auth.session?.userPublicId ?? '',
        hdrDisplay: hdrDisplay,
      ),
      progress: catalog.outbox,
      push: PushController(
        messaging: messaging,
        repository: HttpPushRepository(client: client, tenants: tenants),
        store: pushDevices,
      ),
      ageRatingConfirmation: AgeRatingConfirmationController(
        store: ageRatingConfirmation,
      ),
      tenantDefaultLocale: tenants.defaultLocale,
      tenantSupportedLocales: tenants.supportedLocales,
      site: PublicSite(host: resolved.tenantHost),
      incomingLinks: incomingLinks ?? PluginIncomingLinks(),
      share: share ?? const PluginShareSheet(),
      browser: browser,
      tenantBrand: TenantBrandController(
        repository: HttpTenantBrandRepository(
          config: resolved,
          client: client,
          tenants: tenants,
        ),
        tenantHost: resolved.tenantHost,
        library: library,
        imageRequestHeaders: resolved.publicImageRequestHeaders,
      ),
      tenantAvailability: availability,
      appSupport: AppSupport(
        release: resolved.release,
        repository: HttpAppSupportRepository(
          client: client,
          tenants: tenants,
          store: deviceInAppPurchaseStore(),
          applicationId: () =>
              PackageInfo.fromPlatform().then((info) => info.packageName),
        ),
      ),
      hdrDisplay: hdrDisplay,
      // Only the app's own Android and iOS sources report a screenshot.
      screenCaptures:
          !kIsWeb &&
              (defaultTargetPlatform == TargetPlatform.android ||
                  defaultTargetPlatform == TargetPlatform.iOS)
          ? ScreenCaptureNotices(captures: PlatformScreenCaptures())
          : null,
    );
  }

  final GoRouter router;
  final CatalogRepository catalog;
  final AuthController auth;

  /// The revised terms of service and privacy policy the signed-in reader has
  /// still to agree to, which every screen gives way to the agreement screen
  /// for until they have.
  ///
  /// [PubliraApp.fromConfig] always supplies the one its client reports
  /// refusals to. It is nullable for the direct constructor, which a widget
  /// test uses to build the app with a reader who never owes one.
  final LegalPageAgreements? legalPageAgreements;

  /// The platform's Apple, Google, and Microsoft sign-in.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// provider sign-in, and no screen then offers one.
  final ProviderSignIn? providerSignIn;

  /// The device's passkey authenticator.
  ///
  /// [PubliraApp.fromConfig] supplies one on Android and iOS. It is nullable
  /// for the other platforms and for the direct constructor, which a widget
  /// test uses to build the app with no passkeys, and no screen then offers
  /// one.
  final PasskeyAuthenticator? passkeyAuthenticator;

  /// Where the image a reader makes their icon comes from.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// picker, and the account screen then shows the icon without the controls
  /// that change it.
  final AccountIconPicker? iconPicker;

  /// The reader comments on an episode.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// comments at all, and the end of an episode then offers none.
  final CommentRepository? comments;

  /// The series and authors the reader follows.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// follows at all, and no screen then offers to follow anything.
  final FollowRepository? follows;

  /// Where a series or an episode the reader opened is counted.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app without
  /// recording any view.
  final ContentViewRepository? contentViews;

  /// The signed-in reader's notification inbox and its unread count.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// inbox at all, and no screen then leads to one.
  final NotificationInbox? notifications;

  /// The tenant's announcements and the pinned one the catalog shows as a
  /// banner.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// announcements at all, and no screen then shows a banner or leads to them.
  final AnnouncementBoard? announcements;

  /// The messages a reader sends the tenant's staff.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// contact form, and no screen then leads to one.
  final ContactRepository? contact;

  /// The pages of the Authors a reader's account is linked to.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app without
  /// them, and no screen then leads to one.
  final CreatorRepository? creators;

  /// The tenant's published pages.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// pages, and no link then resolves to one.
  final PageRepository? pages;

  /// Paid-episode checkout, and [checkoutLauncher] the page is opened with.
  ///
  /// [PubliraApp.fromConfig] always supplies both. They are nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// purchase at all, and a locked episode then offers none.
  final PurchaseRepository? purchases;
  final CheckoutLauncher? checkoutLauncher;

  /// The provider the reader last paid through on the web, which the next
  /// checkout's choice of provider starts on.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, and a widget test that leaves it out gets one held
  /// in memory for the run.
  final PaymentProviderChoiceStore? paymentProviderChoice;

  /// The store's in-app purchase, for a tenant whose app sells through it.
  ///
  /// [PubliraApp.fromConfig] supplies one when it is handed the store's
  /// platform on iOS or Android. The app starts it on launch and has it
  /// confirm what the store still holds on sign-in and on resume.
  final StorePurchaser? storePurchaser;

  /// The store's subscriptions, for a tenant whose app sells its plans
  /// through it, started, and confirming what the store still holds, as
  /// [storePurchaser] is.
  final StoreSubscriber? storeSubscriber;

  /// The tenant's coins and the reader's balance of them, which a locked
  /// episode is paid for with and the account screen leads to.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, and the app then shows nothing about coins.
  final CoinRepository? coins;

  /// The reader's wait-for-free tickets, which a locked episode of a series
  /// offering the rule is opened with.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, and a locked episode then offers no ticket.
  final WaitFreeRepository? waitFree;

  /// What the device holds for reading without a network.
  ///
  /// [PubliraApp.fromConfig] always supplies one, and it is that library which
  /// decides at runtime whether the platform can keep anything. It is nullable
  /// for the direct constructor, which a widget test uses to build the app
  /// with no offline behaviour at all.
  final OfflineLibrary? offline;

  /// Saves a whole episode for offline reading when the reader asks.
  ///
  /// [PubliraApp.fromConfig] always supplies one over [offline]. It is
  /// nullable for the direct constructor, and no episode row then offers to
  /// save one.
  final EpisodeDownloader? downloader;

  /// The reading progress made while the API could not be reached, sent on
  /// launch, on resume, and on sign-in, and dropped on sign-out.
  ///
  /// [PubliraApp.fromConfig] always supplies the one its catalog queues into.
  /// It is nullable for the direct constructor, which a widget test uses to
  /// build the app with nothing queued.
  final ProgressOutbox? progress;

  /// The new-episode notifications the reader can turn on.
  ///
  /// [PubliraApp.fromConfig] always supplies one, and the controller itself
  /// decides whether this build can deliver anything. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// notification behaviour at all.
  final PushController? push;

  /// The age rating this install has confirmed, which a rated series or
  /// episode asks before opening.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to start unconfirmed, or
  /// to inject a store that is already confirmed.
  final AgeRatingConfirmationController? ageRatingConfirmation;

  /// The tenant's default locale code, once the tenant lookup has learnt it.
  ///
  /// [PubliraApp.fromConfig] hands over what its [TenantResolver] reports; a
  /// widget test passes a [ValueNotifier] to act the answer out, or nothing,
  /// in which case only the device's own languages decide the locale.
  final ValueListenable<String?>? tenantDefaultLocale;

  /// The locale codes the tenant offers, once the tenant lookup has learnt
  /// them.
  ///
  /// Supplied the way [tenantDefaultLocale] is. Without it, or until it
  /// answers, the device's languages are matched against every catalog the
  /// app ships.
  final ValueListenable<List<String>?>? tenantSupportedLocales;

  /// The tenant site a share names and an incoming link is accepted from.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses when it is not exercising
  /// links or sharing.
  final PublicSite? site;

  /// Tenant URLs the OS hands the app.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// incoming links, or to inject a stream it writes itself.
  final IncomingLinks? incomingLinks;

  /// The platform share sheet a series or an episode is handed to, and the
  /// purchase history is exported through.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// share action, or to inject a sheet it can assert against.
  final ShareSheet? share;

  /// The system browser a page on another site is handed to.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app with no
  /// browser, or to inject one it can assert against.
  final ExternalBrowser? browser;

  /// The name, colours, and logo of the tenant the app was built for.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app in the
  /// brand defaults with no tenant name.
  final TenantBrandController? tenantBrand;

  /// Whether the API is serving the tenant, which every screen gives way to
  /// one saying the app is unavailable while it is not.
  ///
  /// [PubliraApp.fromConfig] always supplies the one its client reports to.
  /// It is nullable for the direct constructor, which a widget test uses to
  /// build the app with a tenant that is always served, or to inject one it
  /// suspends itself.
  final TenantAvailability? tenantAvailability;

  /// Whether the install serves the release the app was built from, which
  /// every screen gives way to one asking the reader to update while it does
  /// not.
  ///
  /// [PubliraApp.fromConfig] always supplies one. It is nullable for the
  /// direct constructor, which a widget test uses to build the app that every
  /// install serves, or to inject one it answers itself.
  final AppSupport? appSupport;

  /// The screenshots the episode viewer answers with a notice.
  ///
  /// [PubliraApp.fromConfig] supplies one everywhere but the web. It is
  /// nullable for the direct constructor, which a widget test uses to build
  /// the app with no captures, or to inject a stream it writes itself.
  final ScreenCaptureNotices? screenCaptures;

  /// Whether the screen shows HDR, by which images are asked for. They are asked
  /// for in SDR when it is `null`.
  final HdrDisplay? hdrDisplay;

  @override
  State<PubliraApp> createState() => _PubliraAppState();
}

class _PubliraAppState extends State<PubliraApp> with WidgetsBindingObserver {
  final _messengerKey = GlobalKey<ScaffoldMessengerState>();

  /// What the reader's session was the last time [_onAuthChanged] looked, so a
  /// sign-in and a sign-out can be told apart from the other changes the
  /// controller reports.
  late bool _wasSignedIn;

  /// Public id of the reader in [_onAuthChanged]'s last look, so the one who
  /// signed out can still be named once the session is gone.
  late String _readerId;

  /// The locale [_checkLegalPageAgreements] last asked in, `null` before it
  /// has asked.
  Locale? _legalPageAgreementsLocale;

  /// The locale [_refreshPinnedAnnouncement] last read the banner in, `null`
  /// before it has read it.
  Locale? _pinnedAnnouncementLocale;

  /// The confirmation this run owns when the widget did not pass one, so a
  /// widget test that does not care about ratings still has a store.
  AgeRatingConfirmationController? _ownedAgeRating;
  late AgeRatingConfirmationController _ageRating;

  /// The choice this run holds when the widget did not pass a store.
  final _ownedPaymentProviderChoice = MemoryPaymentProviderChoiceStore();

  PaymentProviderChoiceStore get _paymentProviderChoice =>
      widget.paymentProviderChoice ?? _ownedPaymentProviderChoice;

  StreamSubscription<Uri>? _incomingLinks;

  /// Whether the launch's attempt to bring the stored session back is over.
  /// Until it is, a tenant URL or a tapped notification is held in
  /// [_heldLocation] rather than opened.
  var _sessionRestored = false;

  /// Where a tenant URL or a tapped notification asked to go before the
  /// session was back, the latest one winning as it would have once opened.
  String? _heldLocation;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _wasSignedIn = widget.auth.isSignedIn;
    _readerId = widget.auth.session?.userPublicId ?? '';
    final passed = widget.ageRatingConfirmation;
    if (passed != null) {
      _ageRating = passed;
    } else {
      _ownedAgeRating = AgeRatingConfirmationController();
      _ageRating = _ownedAgeRating!;
    }
    widget.auth.addListener(_onAuthChanged);
    widget.auth.addSessionEndHandler(_onSessionEnd);
    final push = widget.push;
    if (push != null) {
      widget.auth.addSessionEndHandler(push.handleSessionEnd);
    }
    widget.legalPageAgreements?.addListener(_onLegalPageAgreementsChanged);
    widget.push?.addListener(_onPushChanged);
    if (widget.auth.isSignedIn) {
      unawaited(widget.notifications?.refresh());
      unawaited(widget.progress?.flush());
      unawaited(_checkLegalPageAgreements());
    }
    widget.tenantDefaultLocale?.addListener(_onTenantLocalesChanged);
    widget.tenantSupportedLocales?.addListener(_onTenantLocalesChanged);
    widget.tenantBrand?.addListener(_onTenantBrandChanged);
    widget.tenantAvailability?.addListener(_onTenantAvailabilityChanged);
    widget.appSupport?.addListener(_onAppSupportChanged);
    unawaited(_restore());
    unawaited(widget.appSupport?.check());
    unawaited(widget.storePurchaser?.start());
    unawaited(widget.storeSubscriber?.start());
    unawaited(widget.tenantBrand?.start());
    unawaited(_readAnnouncements());
  }

  /// Brings back what the device kept from the last run: the session, the
  /// age ratings confirmed, the notification registration, and the tenant
  /// URL that launched the app. The files the last run shared are swept
  /// instead, since nothing is sharing them any more.
  ///
  /// Each is attempted on its own, so one that fails costs the reader only
  /// what it brings back: a notification service or a link handler that
  /// cannot start does not leave a reader who was signed in signed out.
  Future<void> _restore() async {
    await Future.wait([
      _attempt(_restoreSession),
      _attempt(_ageRating.restore),
      _attempt(() async => widget.push?.start()),
      _attempt(_listenForLinks),
      _attempt(() async => widget.share?.forgetSharedFiles()),
    ]);
  }

  /// Runs one step of [_restore], reporting a failure instead of letting it
  /// end the others.
  static Future<void> _attempt(Future<void> Function() step) async {
    try {
      await step();
    } on Object catch (error, stack) {
      FlutterError.reportError(
        FlutterErrorDetails(
          exception: error,
          stack: stack,
          library: 'publira',
          context: ErrorDescription('while restoring the app at launch'),
        ),
      );
    }
  }

  /// Brings the stored session back, then opens what was held while it was
  /// on its way, which a restore that fails still does.
  Future<void> _restoreSession() async {
    try {
      await widget.auth.restore();
    } finally {
      _sessionRestored = true;
      final held = _heldLocation;
      _heldLocation = null;
      if (mounted && held != null) {
        widget.router.go(held);
      }
    }
  }

  /// Opens [location], or holds it until the session is back: a screen
  /// opened before then reads the API as a reader who is signed out, and the
  /// router decides whether the reader may stand on it without the session.
  void _go(String location) {
    if (!_sessionRestored) {
      _heldLocation = location;
      return;
    }
    widget.router.go(location);
  }

  /// Brings back the banner the reader closed before reading what is pinned,
  /// so a closed banner is never drawn for a frame on launch.
  Future<void> _readAnnouncements() async {
    final board = widget.announcements;
    if (board == null) {
      return;
    }
    await board.restore();
    await _refreshPinnedAnnouncement();
  }

  /// Opens the tenant URL that launched the app once the session is back,
  /// and listens for ones that arrive while it is already running.
  ///
  /// A platform that cannot hand links over is not a failure of the rest of
  /// the launch: sharing and in-app navigation still work, and only arriving
  /// from a tenant URL does not.
  Future<void> _listenForLinks() async {
    final links = widget.incomingLinks;
    if (links == null) {
      return;
    }
    _incomingLinks = links.changes.listen(_openLink, onError: (Object _) {});
    try {
      final initial = await links.initial;
      if (mounted && initial != null) {
        _openLink(initial);
      }
    } on Exception {
      // The initial platform lookup failed. Runtime links can still arrive.
    }
  }

  void _openLink(Uri uri) {
    final host = widget.site?.host;
    if (host == null) {
      return;
    }
    final location = appLocationFor(uri, tenantHost: host);
    if (location == null) {
      return;
    }
    _go(location);
  }

  @override
  void didUpdateWidget(PubliraApp oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.tenantDefaultLocale != oldWidget.tenantDefaultLocale) {
      oldWidget.tenantDefaultLocale?.removeListener(_onTenantLocalesChanged);
      widget.tenantDefaultLocale?.addListener(_onTenantLocalesChanged);
    }
    if (widget.tenantSupportedLocales != oldWidget.tenantSupportedLocales) {
      oldWidget.tenantSupportedLocales?.removeListener(_onTenantLocalesChanged);
      widget.tenantSupportedLocales?.addListener(_onTenantLocalesChanged);
    }
    if (widget.tenantAvailability != oldWidget.tenantAvailability) {
      oldWidget.tenantAvailability?.removeListener(
        _onTenantAvailabilityChanged,
      );
      widget.tenantAvailability?.addListener(_onTenantAvailabilityChanged);
    }
    if (widget.appSupport != oldWidget.appSupport) {
      oldWidget.appSupport?.removeListener(_onAppSupportChanged);
      widget.appSupport?.addListener(_onAppSupportChanged);
      unawaited(widget.appSupport?.check());
    }
    if (widget.legalPageAgreements != oldWidget.legalPageAgreements) {
      oldWidget.legalPageAgreements?.removeListener(
        _onLegalPageAgreementsChanged,
      );
      widget.legalPageAgreements?.addListener(_onLegalPageAgreementsChanged);
    }
    if (widget.tenantBrand != oldWidget.tenantBrand) {
      oldWidget.tenantBrand?.removeListener(_onTenantBrandChanged);
      widget.tenantBrand?.addListener(_onTenantBrandChanged);
      unawaited(widget.tenantBrand?.start());
    }
  }

  @override
  void dispose() {
    widget.appSupport?.removeListener(_onAppSupportChanged);
    widget.tenantAvailability?.removeListener(_onTenantAvailabilityChanged);
    widget.tenantBrand?.removeListener(_onTenantBrandChanged);
    widget.tenantSupportedLocales?.removeListener(_onTenantLocalesChanged);
    widget.tenantDefaultLocale?.removeListener(_onTenantLocalesChanged);
    widget.push?.removeListener(_onPushChanged);
    widget.legalPageAgreements?.removeListener(_onLegalPageAgreementsChanged);
    final push = widget.push;
    if (push != null) {
      widget.auth.removeSessionEndHandler(push.handleSessionEnd);
    }
    widget.auth.removeSessionEndHandler(_onSessionEnd);
    widget.auth.removeListener(_onAuthChanged);
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_incomingLinks?.cancel());
    _ownedAgeRating?.dispose();
    super.dispose();
  }

  /// The reader changed the device's language while the app was running, so
  /// the next frame renders in whatever it now asks for, and the banner is
  /// read again in it.
  @override
  void didChangeLocales(List<Locale>? locales) {
    setState(() {});
    _readPinnedAnnouncementAgain();
  }

  /// Reads the unread count and the pinned announcement again when the reader
  /// comes back to the app, which is when a notification they were sent or a
  /// banner pinned in the meantime would otherwise go unseen. It is also when
  /// a reader who read offline is most likely to be back on a network, and
  /// when a store transaction the server could not take is sent again, and
  /// when a session that expired while the app was suspended is let go, and
  /// when the install may have been upgraded past the app's release.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) {
      return;
    }
    widget.auth.expireIfPast();
    unawaited(widget.appSupport?.check());
    final availability = widget.tenantAvailability;
    if (availability != null && availability.suspended) {
      // Nothing else can be read until the tenant is served again, and coming
      // back to the app is when a reader expects to find out whether it is.
      unawaited(availability.recheck());
      return;
    }
    unawaited(_refreshPinnedAnnouncement());
    if (widget.auth.isSignedIn) {
      // A Tenant admin may have published a version asking every reader while
      // the app was in the background, or the reader agreed on the site.
      unawaited(_checkLegalPageAgreements());
      unawaited(widget.notifications?.refresh());
      unawaited(widget.progress?.flush());
      unawaited(widget.storePurchaser?.reconcile());
      unawaited(widget.storeSubscriber?.reconcile());
    }
  }

  /// The tenant lookup answered which languages the tenant offers and which
  /// is its default, so the next frame renders in one of them. A reader
  /// signed in from the device's session was asked about the legal pages
  /// before that answer, in a language the tenant may not offer, and is asked
  /// again in the one the app now renders in. The banner read before it is
  /// read again in that one too.
  void _onTenantLocalesChanged() {
    setState(() {});
    if (widget.auth.isSignedIn && _locale != _legalPageAgreementsLocale) {
      unawaited(_checkLegalPageAgreements());
    }
    _readPinnedAnnouncementAgain();
  }

  /// The tenant's colours and name arrived, off the device or from the API.
  void _onTenantBrandChanged() {
    setState(() {});
  }

  /// The API refused the tenant as suspended, or served it again.
  void _onTenantAvailabilityChanged() {
    setState(() {});
  }

  /// The install answered whether it serves the app's release.
  void _onAppSupportChanged() {
    setState(() {});
  }

  /// What the reader owes changed, so the router decides again whether the
  /// screen on top is one they may stand on.
  void _onLegalPageAgreementsChanged() {
    widget.router.refresh();
  }

  /// Reads what the signed-in reader owes, in the pages' translations the
  /// screens render in.
  Future<void> _checkLegalPageAgreements() async {
    final locale = _locale;
    _legalPageAgreementsLocale = locale;
    await widget.legalPageAgreements?.check(locale: locale.toLanguageTag());
  }

  /// Reads the pinned announcement in the translation the screens render in.
  Future<void> _refreshPinnedAnnouncement() async {
    final locale = _locale;
    _pinnedAnnouncementLocale = locale;
    await widget.announcements?.refreshPinned(locale: locale.toLanguageTag());
  }

  /// Reads the banner again when the app has come to render in a language
  /// other than the one it was read in. Before the launch's first read there
  /// is nothing to read again: that read waits for the banner the reader
  /// closed, and is made in whatever language the app renders in by then.
  void _readPinnedAnnouncementAgain() {
    final read = _pinnedAnnouncementLocale;
    if (read != null && read != _locale) {
      unawaited(_refreshPinnedAnnouncement());
    }
  }

  /// The locale every screen renders in, decided from the device's languages
  /// and what the tenant lookup has answered so far.
  Locale get _locale => resolveAppLocale(
    deviceLocales: WidgetsBinding.instance.platformDispatcher.locales,
    tenantDefaultLocale: widget.tenantDefaultLocale?.value,
    tenantSupportedLocales: widget.tenantSupportedLocales?.value,
  );

  /// Keeps the device's notification registration in step with the reader who
  /// holds the session, and tells the reader once when a session the app had
  /// stored turned out to be gone, offering the way back in rather than
  /// signing them in silently.
  ///
  /// It is also where the device lets go of a reader. Their signing out, and
  /// the deletion of their account, which signs them out, take off it what
  /// was theirs alone and would otherwise pass to whoever holds the device
  /// next: the progress they left unsent, the legal pages they agreed to, the
  /// notification inbox and the device's registration for pushes, the
  /// payment provider they paid through, and every file they shared. Kept are
  /// the episodes and positions saved for them, which are closed to every
  /// other reader and are what they read offline once they sign back in; a
  /// deleted account never does, so [_onSessionEnd] takes those as well.
  /// Kept too is what the device holds for whoever uses it, signed in or not,
  /// as a browser's cookies are kept for the site: the catalog and the free
  /// bodies saved from it, the anonymous id views are counted under, the age
  /// ratings confirmed, and the banner closed.
  ///
  /// A session the API refused or that expired is not the reader's own word,
  /// so the progress left unsent and the payment provider stay for the same
  /// reader signing back in. The shared files go whenever the reader changes,
  /// however it changed.
  void _onAuthChanged() {
    final readerId = widget.auth.session?.userPublicId ?? '';
    if (readerId != _readerId) {
      final previous = _readerId;
      _readerId = readerId;
      unawaited(widget.share?.forgetSharedFiles());
      if (readerId.isNotEmpty) {
        unawaited(_checkLegalPageAgreements());
        unawaited(widget.progress?.flush());
      } else {
        widget.legalPageAgreements?.forget();
        if (!widget.auth.expired) {
          // Signing out is the reader's own word. A session the API refused
          // keeps its queue, so signing back in as the same reader sends it.
          unawaited(widget.progress?.forget(previous));
          unawaited(_paymentProviderChoice.clear());
        }
      }
    }
    final signedIn = widget.auth.isSignedIn;
    if (signedIn != _wasSignedIn) {
      _wasSignedIn = signedIn;
      if (signedIn) {
        // Only the sign-in is heard here. Taking the device off on the way out
        // needs the session, so it is the session end handler's, which
        // [AuthController] starts while the session is still in hand.
        unawaited(widget.push?.handleSignedIn());
        unawaited(widget.notifications?.refresh());
        // A transaction the store reported before there was a session could
        // not be confirmed.
        unawaited(widget.storePurchaser?.reconcile());
        unawaited(widget.storeSubscriber?.reconcile());
      } else {
        widget.notifications?.reset();
      }
    }
    if (!widget.auth.acknowledgeExpiry()) {
      return;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      // The messenger sits above `Localizations`, so its context cannot answer
      // for the copy; the catalog is picked the way the frame was.
      final messages = AppMessages.forLocale(_locale);
      if (messages == null) {
        return;
      }
      _messengerKey.currentState?.showSnackBar(
        SnackBar(
          content: AutospacedText(messages.errorsRpcUnauthenticated),
          action: AutospacedSnackBarAction(
            label: messages.commonSignIn,
            // The account tab's, which is where a reader goes to sign in, so
            // every other tab keeps the screen it was on.
            onPressed: () =>
                widget.router.go(AppTab.account.locate(AppRoutes.signIn)),
          ),
        ),
      );
    });
  }

  /// Takes off the device what was saved for a reader whose account the API
  /// has just deleted, which [_onAuthChanged] keeps for one who only signed
  /// out.
  ///
  /// It is heard here rather than there because only the session end says
  /// the account went with it.
  Future<void> _onSessionEnd(
    AuthSession session, {
    required bool accountDeleted,
  }) async {
    if (!accountDeleted) {
      return;
    }
    await widget.offline?.forgetReader(readerId: session.userPublicId);
  }

  /// Draws a notification that arrived while the app was in front, which FCM
  /// leaves to the app, and follows a tap on one the OS drew.
  void _onPushChanged() {
    final push = widget.push;
    if (push == null) {
      return;
    }
    final route = push.acknowledgePendingRoute();
    if (route != null) {
      // A payload naming no route the app can open still opened the app, so
      // the reader lands on the catalog rather than nowhere. The route opens
      // on the tab it belongs to, which a push onto the tab on screen would
      // not.
      _go(route.isEmpty ? AppRoutes.catalog : route);
    }
    final message = push.acknowledgeForegroundMessage();
    if (message == null) {
      return;
    }
    // Every push is also a row in the inbox.
    unawaited(widget.notifications?.refresh());
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final messages = AppMessages.forLocale(_locale);
      if (messages == null) {
        return;
      }
      final target = message.route;
      _messengerKey.currentState?.showSnackBar(
        SnackBar(
          content: AutospacedText(
            message.body.isEmpty ? message.title : message.body,
            key: const ValueKey('push-foreground-message'),
          ),
          action: target.isEmpty
              ? null
              : AutospacedSnackBarAction(
                  label: messages.pushOpen,
                  onPressed: () => widget.router.go(target),
                ),
        ),
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final site = widget.site;
    final brand = widget.tenantBrand?.brand;
    final availability = widget.tenantAvailability;
    final support = widget.appSupport;
    Widget app = MaterialApp.router(
      title: brand?.name ?? '',
      scaffoldMessengerKey: _messengerKey,
      locale: _locale,
      supportedLocales: AppMessages.supportedLocales,
      localizationsDelegates: appLocalizationsDelegates,
      theme: tenantLightTheme(brand?.palette ?? TenantPalette.standard),
      darkTheme: tenantDarkTheme(
        brand?.palette ?? TenantPalette.standard,
        brand?.darkPalette,
      ),
      routerConfig: widget.router,
      // In place of the navigator rather than over it, so the screens a
      // resumed tenant comes back to are built again and read afresh, not left
      // showing the refusals they were answered with. A suspension comes
      // first: updating the app would not bring the tenant back.
      builder: availability == null && support == null
          ? null
          : (context, child) {
              if (availability != null && availability.suspended) {
                return TenantUnavailableScreen(availability: availability);
              }
              if (support != null && !support.served) {
                return AppUpdateScreen(support: support);
              }
              return child ?? const SizedBox.shrink();
            },
    );
    if (site != null) {
      app = LinkScope(
        site: PublicSite(
          host: site.host,
          defaultLocale: widget.tenantDefaultLocale?.value,
        ),
        share: widget.share,
        browser: widget.browser,
        child: HdrScope(display: widget.hdrDisplay, child: app),
      );
    }
    return TenantBrandScope(
      controller: widget.tenantBrand,
      child: AuthScope(
        controller: widget.auth,
        child: LegalPageAgreementScope(
          agreements: widget.legalPageAgreements,
          child: ProviderSignInScope(
            signIn: widget.providerSignIn,
            child: PasskeyAuthenticatorScope(
              authenticator: widget.passkeyAuthenticator,
              child: AccountIconPickerScope(
                picker: widget.iconPicker,
                child: PushScope(
                  controller: widget.push,
                  child: OfflineScope(
                    library: widget.offline,
                    downloader: widget.downloader,
                    child: CatalogScope(
                      repository: widget.catalog,
                      child: CommentScope(
                        repository: widget.comments,
                        child: FollowScope(
                          repository: widget.follows,
                          child: ContentViewScope(
                            repository: widget.contentViews,
                            child: NotificationScope(
                              inbox: widget.notifications,
                              child: AnnouncementScope(
                                board: widget.announcements,
                                child: ContactScope(
                                  repository: widget.contact,
                                  child: PageScope(
                                    repository: widget.pages,
                                    child: PurchaseScope(
                                      repository: widget.purchases,
                                      launcher: widget.checkoutLauncher,
                                      paymentProviderChoice:
                                          _paymentProviderChoice,
                                      storePurchaser: widget.storePurchaser,
                                      storeSubscriber: widget.storeSubscriber,
                                      child: CoinScope(
                                        repository: widget.coins,
                                        child: WaitFreeScope(
                                          repository: widget.waitFree,
                                          child: AgeRatingConfirmationScope(
                                            controller: _ageRating,
                                            child: ScreenCaptureScope(
                                              notices: widget.screenCaptures,
                                              child: CreatorScope(
                                                repository: widget.creators,
                                                child: app,
                                              ),
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
