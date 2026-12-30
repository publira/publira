import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:in_app_purchase_android/billing_client_wrappers.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'package:in_app_purchase_platform_interface/in_app_purchase_platform_interface.dart';
import 'package:in_app_purchase_storekit/store_kit_2_wrappers.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/sign_up_requirements.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/pages/page_repository.dart';
import 'package:publira/pages/published_page.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/purchase/store_subscriber.dart';
import 'package:publira/purchase/store_transactions.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_in_app_purchase.dart';
import 'support/fake_page_repository.dart';
import 'support/fake_purchase.dart';
import 'support/pump_until.dart';

void main() {
  final series = fixtureSeries.first;
  final seriesId = series.id;

  /// The fixture series' last episode, the one that costs something.
  final paidEpisodeId = '$seriesId-ep-${series.episodeCount}';
  final viewerPath = AppRoutes.episodeViewerPath(seriesId, paidEpisodeId);

  const planId = 'plan-unlimited';
  const productId = 'plan_unlimited_monthly';
  final intentId = FakePurchaseRepository.subscriptionIntentFor(planId);
  const unlimited = SubscriptionPlan(
    id: planId,
    name: 'Unlimited',
    scope: SubscriptionPlanScope.all,
    appStoreProductId: productId,
    googlePlayProductId: 'plan_unlimited',
  );

  final locked = find.byKey(const ValueKey('episode-locked'));
  final pages = find.byKey(const ValueKey('episode-page-view'));
  final seePlans = find.byKey(const ValueKey('episode-see-plans'));
  final sheet = find.byKey(const ValueKey('subscription-plans'));
  final subscribe = find.byKey(
    const ValueKey('subscription-plan-subscribe-$planId'),
  );

  late GoRouter router;
  late AuthController auth;
  late FakeCatalogRepository catalog;
  late FakePurchaseRepository purchases;
  late FakeCheckoutLauncher launcher;
  late FakeInAppPurchasePlatform platform;
  late StoreSubscriber subscriber;
  late StorePurchaser purchaser;

  /// The clock the subscriber spaces out its retries by.
  late DateTime now;

  /// Another reader of the tenant, who signs in on the same device.
  const anotherReader = AuthSession(
    accessToken: 'another-access-token',
    userPublicId: 'SeedMMBRBBB2',
    userName: 'Another Member',
  );

  setUp(() {
    now = DateTime.utc(2026, 11, 28, 12);
    auth = fakeAuthController(session: fakeSession);
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(access: EpisodeAccess.locked),
    );
    purchases = FakePurchaseRepository(route: AppPurchaseRoute.store)
      ..plans = const [unlimited]
      ..onSubscriptionConfirmed = (_) {
        catalog.episodes = fixtureEpisodes(access: EpisodeAccess.entitled);
      };
    launcher = FakeCheckoutLauncher();
    platform = FakeInAppPurchasePlatform()
      ..subscriptions = {
        productId: (
          price: '¥980',
          period: const SK2SubscriptionPeriod(
            value: 1,
            unit: SK2SubscriptionPeriodUnit.month,
          ),
        ),
      };
    addTearDown(platform.close);
    subscriber = StoreSubscriber(
      platform: platform,
      store: InAppPurchaseStore.appStore,
      repository: purchases,
      applicationId: () async => 'com.example.reader',
      readerId: () => auth.session?.userPublicId ?? '',
      now: () => now,
    );
    addTearDown(subscriber.dispose);
    purchaser = StorePurchaser(
      platform: platform,
      store: InAppPurchaseStore.appStore,
      repository: purchases,
      readerId: () => auth.session?.userPublicId ?? '',
      isSubscription: subscriber.isSubscription,
    );
    addTearDown(purchaser.dispose);
  });

  group('StoreSubscriber', () {
    setUp(() async {
      await subscriber.start();
      await purchaser.start();
    });

    test('subscribes through the sheet and finishes the transaction once '
        'the server has it', () async {
      final outcome = await subscriber.subscribe(planId);

      expect(outcome, StoreSubscriptionOutcome.subscribed);
      expect(purchases.subscriptionIntents, [planId]);
      final param = platform.bought.single;
      expect(param.productDetails.id, productId);
      expect(param.applicationUserName, intentId);
      expect(purchases.subscriptionsConfirmed, ['jws-3000000000000001']);
      expect(platform.finished.single.purchaseID, '3000000000000001');
      // The purchase of an episode is not what the store charged.
      expect(purchases.confirmed, isEmpty);
    });

    test('answers a sheet the reader closed as cancelled', () async {
      platform.subscriptionSheet = (param) => [
        FakeInAppPurchasePlatform.orderWithoutTransaction(
          param.productDetails.id,
          PurchaseStatus.canceled,
        ),
      ];

      expect(
        await subscriber.subscribe(planId),
        StoreSubscriptionOutcome.cancelled,
      );
      expect(purchases.subscriptionsConfirmed, isEmpty);
    });

    test('keeps a subscription the server could not take, and confirms it on '
        'reconcile', () async {
      purchases.subscriptionConfirmFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );

      expect(
        await subscriber.subscribe(planId),
        StoreSubscriptionOutcome.pending,
      );
      expect(platform.finished, isEmpty);

      purchases.subscriptionConfirmFailure = null;
      now = now.add(const Duration(minutes: 1));
      final recorded = subscriber.recorded.first;
      await subscriber.reconcile();

      expect(await recorded, productId);
      expect(purchases.subscriptionsConfirmed, ['jws-3000000000000001']);
      expect(platform.finished.single.purchaseID, '3000000000000001');
    });

    test('holds a subscription whose confirmation is rate limited pending, and '
        'confirms it once the wait the server named is over', () async {
      const transaction = 'jws-3000000000000001';
      purchases.subscriptionConfirmFailure = const PurchaseFailure(
        PurchaseFailureKind.rateLimited,
        retryAfter: Duration(minutes: 5),
      );

      expect(
        await subscriber.subscribe(planId),
        StoreSubscriptionOutcome.pending,
      );
      expect(platform.finished, isEmpty);

      purchases.subscriptionConfirmFailure = null;
      now = now.add(const Duration(minutes: 1));
      await subscriber.reconcile();
      // A reader restoring before then is told the server is still refusing.
      await expectLater(
        subscriber.restore(),
        throwsA(
          isA<PurchaseFailure>().having(
            (failure) => failure.kind,
            'kind',
            PurchaseFailureKind.rateLimited,
          ),
        ),
      );
      expect(purchases.subscriptionConfirmAttempts, [transaction]);

      now = now.add(const Duration(minutes: 4));
      await subscriber.reconcile();
      expect(purchases.subscriptionConfirmAttempts, [transaction, transaction]);
      expect(purchases.subscriptionsConfirmed, [transaction]);
      expect(platform.finished.single.purchaseID, '3000000000000001');
    });

    for (final kind in [
      PurchaseFailureKind.serverFault,
      PurchaseFailureKind.sessionExpired,
    ]) {
      test('holds a subscription whose confirmation failed with $kind '
          'pending', () async {
        purchases.subscriptionConfirmFailure = PurchaseFailure(kind);

        expect(
          await subscriber.subscribe(planId),
          StoreSubscriptionOutcome.pending,
        );
        expect(platform.finished, isEmpty);
      });
    }

    test('sends a subscription the server refused for good again only for '
        'another reader', () async {
      const transaction = 'jws-3000000000000001';
      auth = fakeAuthController(
        session: fakeSession,
        repository: FakeAuthRepository(session: anotherReader),
      );
      purchases.subscriptionConfirmFailure = const PurchaseFailure(
        PurchaseFailureKind.transactionRefused,
      );

      await expectLater(
        subscriber.subscribe(planId),
        throwsA(
          isA<PurchaseFailure>().having(
            (failure) => failure.kind,
            'kind',
            PurchaseFailureKind.transactionRefused,
          ),
        ),
      );
      for (var i = 0; i < 2; i++) {
        now = now.add(const Duration(hours: 1));
        await subscriber.reconcile();
      }
      expect(purchases.subscriptionConfirmAttempts, [transaction]);
      expect(platform.finished, isEmpty);

      purchases.subscriptionConfirmFailure = null;
      await auth.signOut();
      await auth.signIn(email: 'another@example.com', password: 'memberpass');
      await subscriber.reconcile();

      expect(purchases.subscriptionConfirmAttempts, [transaction, transaction]);
      expect(purchases.subscriptionsConfirmed, [transaction]);
      expect(platform.finished.single.purchaseID, '3000000000000001');
    });

    test('sends a subscription refused while the tenant\'s store is not ready '
        'again once its wait is over', () async {
      const transaction = 'jws-3000000000000001';
      purchases.subscriptionConfirmFailure = const PurchaseFailure(
        PurchaseFailureKind.notSold,
      );
      await expectLater(
        subscriber.subscribe(planId),
        throwsA(
          isA<PurchaseFailure>().having(
            (failure) => failure.kind,
            'kind',
            PurchaseFailureKind.notSold,
          ),
        ),
      );

      // Staff fix the store's key.
      purchases.subscriptionConfirmFailure = null;
      now = now.add(const Duration(minutes: 1));
      await subscriber.reconcile();

      expect(purchases.subscriptionConfirmAttempts, [transaction, transaction]);
      expect(purchases.subscriptionsConfirmed, [transaction]);
    });

    test('sends a subscription the server refused for good again for a '
        'reader restoring', () async {
      const transaction = 'jws-3000000000000001';
      purchases.subscriptionConfirmFailure = const PurchaseFailure(
        PurchaseFailureKind.transactionRefused,
      );
      await expectLater(
        subscriber.subscribe(planId),
        throwsA(isA<PurchaseFailure>()),
      );

      await expectLater(
        subscriber.restore(),
        throwsA(
          isA<PurchaseFailure>().having(
            (failure) => failure.kind,
            'kind',
            PurchaseFailureKind.transactionRefused,
          ),
        ),
      );
      expect(purchases.subscriptionConfirmAttempts, [transaction, transaction]);
    });

    test('spaces out each retry further than the last, and sends one for a '
        'reader restoring before its wait is over', () async {
      const transaction = 'jws-3000000000000001';
      purchases.subscriptionConfirmFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );
      expect(
        await subscriber.subscribe(planId),
        StoreSubscriptionOutcome.pending,
      );

      now = now.add(const Duration(minutes: 1));
      await subscriber.reconcile();
      expect(purchases.subscriptionConfirmAttempts, hasLength(2));

      // It failed again, so a minute is no longer enough.
      now = now.add(const Duration(minutes: 1));
      await subscriber.reconcile();
      expect(purchases.subscriptionConfirmAttempts, hasLength(2));

      purchases.subscriptionConfirmFailure = null;
      expect(await subscriber.restore(), StoreRestoreOutcome.restored);
      expect(purchases.subscriptionConfirmAttempts, [
        transaction,
        transaction,
        transaction,
      ]);
      expect(purchases.subscriptionsConfirmed, [transaction]);
    });

    test('finishes a subscription held for another account once the store '
        'reports it again after it could not be finished', () async {
      const transaction = 'jws-3000000000000004';
      final purchase = FakeInAppPurchasePlatform.subscriptionTransaction(
        id: '3000000000000004',
        productId: productId,
        intentId: 'another-readers-intent',
      );
      purchases.subscriptionConfirmFailure = const PurchaseFailure(
        PurchaseFailureKind.otherAccount,
      );
      platform
        ..failingCompletions = 1
        ..report([purchase]);
      await subscriber.reconcile();
      expect(platform.finished, isEmpty);

      platform.report([purchase]);
      await subscriber.reconcile();

      expect(purchases.subscriptionConfirmAttempts, [transaction, transaction]);
      expect(platform.finished.single.purchaseID, '3000000000000004');
    });

    test('confirms a renewal the store reports on its own', () async {
      platform.report([
        FakeInAppPurchasePlatform.subscriptionTransaction(
          id: '3000000000000002',
          productId: productId,
          intentId: intentId,
        ),
      ]);
      await subscriber.reconcile();

      expect(purchases.subscriptionsConfirmed, ['jws-3000000000000002']);
      expect(purchases.confirmed, isEmpty);
    });

    test('asks again what a product is when the store could not say', () async {
      // A transaction that does not say whether it is of a subscription, as
      // Google Play's does not.
      final purchase = FakeInAppPurchasePlatform.orderWithoutTransaction(
        productId,
        PurchaseStatus.purchased,
      );
      platform.failingProductQueries = 1;

      expect(await subscriber.isSubscription(purchase), isFalse);
      expect(await subscriber.isSubscription(purchase), isTrue);
      final queries = platform.productQueries;
      expect(await subscriber.isSubscription(purchase), isTrue);
      // The answer the store gave is kept.
      expect(platform.productQueries, queries);
    });

    test(
      'buys a Google Play plan with the offer the reader may take',
      () async {
        PricingPhaseWrapper phase(String price, int micros, String period) =>
            PricingPhaseWrapper(
              billingCycleCount: 0,
              billingPeriod: period,
              formattedPrice: price,
              priceAmountMicros: micros,
              priceCurrencyCode: 'JPY',
              recurrenceMode: RecurrenceMode.infiniteRecurring,
            );
        platform.playSubscriptions = {
          'plan_unlimited': [
            SubscriptionOfferDetailsWrapper(
              basePlanId: 'monthly',
              offerTags: const [],
              offerIdToken: 'base-token',
              pricingPhases: [phase('¥980', 980000000, 'P1M')],
            ),
            SubscriptionOfferDetailsWrapper(
              basePlanId: 'monthly',
              offerId: 'free-week',
              offerTags: const [],
              offerIdToken: 'trial-token',
              pricingPhases: [
                phase('Free', 0, 'P1W'),
                phase('¥980', 980000000, 'P1M'),
              ],
            ),
          ],
        };
        final play = StoreSubscriber(
          platform: platform,
          store: InAppPurchaseStore.googlePlay,
          repository: purchases,
          applicationId: () async => 'com.example.reader',
          readerId: () => fakeSession.userPublicId,
        );
        addTearDown(play.dispose);
        await play.start();

        final offers = await play.offers(const [unlimited]);
        // What the plan bills once the trial has run out.
        expect(offers.single.price, '¥980');
        expect(
          offers.single.period,
          const StoreBillingPeriod(StoreBillingUnit.month, 1),
        );

        expect(
          await play.subscribe(planId),
          StoreSubscriptionOutcome.subscribed,
        );
        final product = platform.bought.single.productDetails;
        expect((product as GooglePlayProductDetails).offerToken, 'trial-token');
      },
    );

    test('restores what the store holds without finishing it again', () async {
      platform.entitlements = [
        FakeInAppPurchasePlatform.subscriptionTransaction(
          id: '3000000000000003',
          productId: productId,
          intentId: intentId,
          status: PurchaseStatus.restored,
        ),
      ];

      expect(await subscriber.restore(), StoreRestoreOutcome.restored);
      expect(platform.restores, 1);
      expect(purchases.subscriptionsConfirmed, ['jws-3000000000000003']);
      expect(platform.finished, isEmpty);
    });

    test(
      'says a subscription held for another account belongs to it',
      () async {
        platform.entitlements = [
          FakeInAppPurchasePlatform.subscriptionTransaction(
            id: '3000000000000004',
            productId: productId,
            intentId: 'another-readers-intent',
            status: PurchaseStatus.restored,
          ),
        ];
        purchases.subscriptionConfirmFailure = const PurchaseFailure(
          PurchaseFailureKind.otherAccount,
        );

        expect(await subscriber.restore(), StoreRestoreOutcome.otherAccount);
      },
    );

    test('finds nothing where the store holds no subscription', () async {
      expect(await subscriber.restore(), StoreRestoreOutcome.none);
      expect(purchases.subscriptionsConfirmed, isEmpty);
    });

    test('refuses to restore on a device that cannot pay', () async {
      platform.available = false;

      await expectLater(
        subscriber.restore(),
        throwsA(
          isA<PurchaseFailure>().having(
            (failure) => failure.kind,
            'kind',
            PurchaseFailureKind.storeUnavailable,
          ),
        ),
      );
    });

    test('offers the plans the store sells, at its price and period', () async {
      final offers = await subscriber.offers(const [
        unlimited,
        SubscriptionPlan(
          id: 'plan-missing',
          scope: SubscriptionPlanScope.all,
          appStoreProductId: 'plan_not_in_the_store',
        ),
        SubscriptionPlan(id: 'plan-web', scope: SubscriptionPlanScope.all),
      ]);

      expect(offers.map((offer) => offer.plan.id), [planId]);
      expect(offers.single.price, '¥980');
      expect(
        offers.single.period,
        const StoreBillingPeriod(StoreBillingUnit.month, 1),
      );
    });

    test('opens each store on its page of subscriptions', () async {
      expect(
        await subscriber.manageUrl(InAppPurchaseStore.appStore, productId),
        Uri.parse('https://apps.apple.com/account/subscriptions'),
      );
      expect(
        await subscriber.manageUrl(
          InAppPurchaseStore.googlePlay,
          'plan_unlimited',
        ),
        Uri.parse(
          'https://play.google.com/store/account/subscriptions'
          '?sku=plan_unlimited&package=com.example.reader',
        ),
      );
    });
  });

  test('reads the billing periods Google Play writes', () {
    expect(
      parseBillingPeriod('P1M'),
      const StoreBillingPeriod(StoreBillingUnit.month, 1),
    );
    expect(
      parseBillingPeriod('P3M'),
      const StoreBillingPeriod(StoreBillingUnit.month, 3),
    );
    expect(
      parseBillingPeriod('P1Y'),
      const StoreBillingPeriod(StoreBillingUnit.year, 1),
    );
    expect(
      parseBillingPeriod('P1W'),
      const StoreBillingPeriod(StoreBillingUnit.week, 1),
    );
    expect(parseBillingPeriod('P1Y6M'), isNull);
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String? initialLocation,
    AuthSession? session,
    FakeAuthRepository? authRepository,
    PageRepository? pages,
  }) async {
    tester.view
      ..physicalSize = const Size(400, 2400)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    router = createAppRouter(initialLocation: initialLocation ?? viewerPath);
    auth = fakeAuthController(session: session, repository: authRepository);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: auth,
        pages: pages,
        purchases: purchases,
        checkoutLauncher: launcher,
        storePurchaser: purchaser,
        storeSubscriber: subscriber,
        site: const PublicSite(host: 'localhost'),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  Future<void> pumpLocked(
    WidgetTester tester, {
    FakeAuthRepository? authRepository,
    PageRepository? pages,
  }) async {
    await pumpApp(
      tester,
      session: fakeSession,
      authRepository: authRepository,
      pages: pages,
    );
    await pumpUntilFound(tester, locked);
    await tester.pump(const Duration(milliseconds: 50));
  }

  /// Opens the plans and waits for the sheet to have slid up.
  Future<void> openPlans(WidgetTester tester) async {
    await tester.tap(seePlans);
    await pumpUntilFound(tester, subscribe);
    await tester.pump(const Duration(seconds: 1));
  }

  Finder snackBar(String text) =>
      find.descendant(of: find.byType(SnackBar), matching: find.text(text));

  void resume(WidgetTester tester) {
    tester.binding
      ..handleAppLifecycleStateChanged(AppLifecycleState.paused)
      ..handleAppLifecycleStateChanged(AppLifecycleState.resumed);
  }

  group('a locked episode on the store route', () {
    testWidgets('lists the plans in the app and opens the episode once the '
        'store has subscribed the reader', (tester) async {
      await pumpLocked(tester);

      await openPlans(tester);
      expect(
        find.descendant(of: sheet, matching: find.text('Unlimited')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: sheet, matching: find.text('¥980 a month')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: sheet, matching: find.text('Covers every work.')),
        findsOneWidget,
      );

      await tester.tap(subscribe);
      await pumpUntilFound(tester, pages);

      expect(platform.bought.single.applicationUserName, intentId);
      expect(purchases.subscriptionsConfirmed, ['jws-3000000000000001']);
      expect(launcher.opened, isEmpty);
    });

    testWidgets('keeps the plans open when the reader closes the payment '
        'sheet', (tester) async {
      platform.subscriptionSheet = (param) => [
        FakeInAppPurchasePlatform.orderWithoutTransaction(
          param.productDetails.id,
          PurchaseStatus.canceled,
        ),
      ];
      await pumpLocked(tester);

      await openPlans(tester);
      await tester.tap(subscribe);
      await pumpUntilTrue(tester, () => platform.bought.isNotEmpty);
      await tester.pump(const Duration(milliseconds: 50));

      expect(sheet, findsOneWidget);
      expect(purchases.subscriptionsConfirmed, isEmpty);
    });

    testWidgets('holds the other payments until a subscription the reader '
        'dismissed the plans in the middle of has settled', (tester) async {
      final gate = purchases.subscriptionStartGate = Completer<void>();
      final buy = find.byKey(ValueKey('episode-buy-$paidEpisodeId'));
      await pumpLocked(tester);

      await openPlans(tester);
      await tester.tap(subscribe);
      await pumpUntilTrue(
        tester,
        () => purchases.subscriptionIntents.isNotEmpty,
      );
      // The reader closes the plans while the server is still being asked.
      await tester.tapAt(const Offset(200, 1000));
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      expect(sheet, findsNothing);
      expect(tester.widget<ButtonStyleButton>(buy).onPressed, isNull);

      gate.complete();
      await pumpUntilFound(tester, pages);
      expect(purchases.subscriptionsConfirmed, ['jws-3000000000000001']);
    });

    testWidgets('says a subscription is being confirmed while the store '
        'holds it', (tester) async {
      platform.subscriptionSheet = (param) => [
        FakeInAppPurchasePlatform.orderWithoutTransaction(
          param.productDetails.id,
          PurchaseStatus.pending,
        ),
      ];
      await pumpLocked(tester);

      await openPlans(tester);
      await tester.tap(subscribe);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-purchase-confirming')),
      );

      expect(sheet, findsNothing);
    });

    testWidgets('leaves a subscription the server could not take alone on a '
        'resume straight after, and confirms it on a later one', (
      tester,
    ) async {
      purchases.subscriptionConfirmFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );
      await pumpLocked(tester);
      await openPlans(tester);
      await tester.tap(subscribe);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('episode-purchase-confirming')),
      );
      expect(purchases.subscriptionConfirmAttempts, hasLength(1));

      purchases.subscriptionConfirmFailure = null;
      resume(tester);
      await tester.pump(const Duration(milliseconds: 50));
      expect(purchases.subscriptionConfirmAttempts, hasLength(1));

      now = now.add(const Duration(minutes: 1));
      resume(tester);
      await pumpUntilFound(tester, pages);
      expect(purchases.subscriptionConfirmAttempts, hasLength(2));
      expect(purchases.subscriptionsConfirmed, ['jws-3000000000000001']);
    });

    for (final (kind, finished) in [
      // The server has the subscription, for the account it belongs to.
      (PurchaseFailureKind.otherAccount, ['3000000000000001']),
      (PurchaseFailureKind.transactionRefused, <String>[]),
      (PurchaseFailureKind.notSold, <String>[]),
      (PurchaseFailureKind.gone, <String>[]),
    ]) {
      testWidgets('says a new subscription whose confirmation was refused with '
          '$kind was completed but not applied', (tester) async {
        purchases.subscriptionConfirmFailure = PurchaseFailure(kind);
        await pumpLocked(tester);
        await openPlans(tester);
        await tester.tap(subscribe);
        await pumpUntilFound(
          tester,
          snackBar(
            'The store completed your subscription, but it could not be '
            'applied. Contact this site for help.',
          ),
        );
        await pumpUntilFound(tester, locked);
        await tester.pump(const Duration(seconds: 1));

        expect(sheet, findsNothing);
        expect(
          find.byKey(const ValueKey('episode-purchase-confirming')),
          findsNothing,
        );
        expect(purchases.subscriptionConfirmAttempts, ['jws-3000000000000001']);
        expect(
          platform.finished.map((purchase) => purchase.purchaseID),
          finished,
        );
      });
    }

    for (final (kind, message) in [
      (
        PurchaseFailureKind.unexpected,
        'Could not start the subscription. Try again later.',
      ),
      (
        PurchaseFailureKind.gone,
        'This plan cannot be subscribed to in the app right now. '
            'Try again later.',
      ),
    ]) {
      testWidgets('says a subscription refused with $kind before the payment '
          'sheet did not start', (tester) async {
        purchases.subscriptionStartFailure = PurchaseFailure(kind);
        await pumpLocked(tester);
        await openPlans(tester);
        await tester.tap(subscribe);
        await pumpUntilFound(tester, snackBar(message));

        expect(platform.bought, isEmpty);
      });
    }

    testWidgets('says so when the store sells none of the plans', (
      tester,
    ) async {
      platform.subscriptions = {};
      await pumpLocked(tester);

      await tester.tap(seePlans);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('subscription-plans-empty')),
      );

      expect(subscribe, findsNothing);
    });

    const terms = LegalPage(
      slug: '/legal/terms',
      title: 'Terms of service',
      versionId: 'terms-v1',
    );
    const privacy = LegalPage(
      slug: '/privacy',
      title: 'Privacy policy',
      versionId: 'privacy-v1',
    );
    const renewal =
        'The subscription renews automatically until you cancel it in your '
        'App Store account settings.';
    final termsLink = find.byKey(const ValueKey('subscription-plans-terms'));
    final privacyLink = find.byKey(
      const ValueKey('subscription-plans-privacy'),
    );
    final legal = find.byKey(const ValueKey('subscription-plans-legal'));

    FakePageRepository legalPages() => FakePageRepository(
      pages: const [
        PublishedPage(
          slug: '/legal/terms',
          title: 'Terms of service',
          contentMarkdown: 'The terms you agree to.',
          locale: 'en',
        ),
        PublishedPage(
          slug: '/privacy',
          title: 'Privacy policy',
          contentMarkdown: 'How the tenant handles personal information.',
          locale: 'en',
        ),
      ],
    );

    testWidgets('links to the terms of use and the privacy policy, and says '
        'the plan renews until it is cancelled in the store', (tester) async {
      final auth = FakeAuthRepository()
        ..termsPage = terms
        ..privacyPage = privacy;
      await pumpLocked(tester, authRepository: auth, pages: legalPages());

      await openPlans(tester);
      await pumpUntilFound(tester, legal);
      expect(find.text(renewal), findsOneWidget);

      await tester.ensureVisible(termsLink);
      await tester.tap(termsLink);
      await pumpUntilRouteSettled(tester, find.text('The terms you agree to.'));

      await tester.pageBack();
      await pumpUntilRouteSettled(tester, sheet);

      await tester.ensureVisible(privacyLink);
      await tester.tap(privacyLink);
      await pumpUntilFound(
        tester,
        find.text('How the tenant handles personal information.'),
      );
    });

    testWidgets('leaves the legal pages closed while a subscription is in '
        'flight', (tester) async {
      final gate = purchases.subscriptionStartGate = Completer<void>();
      final auth = FakeAuthRepository()
        ..termsPage = terms
        ..privacyPage = privacy;
      await pumpLocked(tester, authRepository: auth, pages: legalPages());

      await openPlans(tester);
      await pumpUntilFound(tester, legal);
      await tester.tap(subscribe);
      await pumpUntilTrue(
        tester,
        () => purchases.subscriptionIntents.isNotEmpty,
      );

      expect(tester.widget<ButtonStyleButton>(termsLink).onPressed, isNull);
      expect(tester.widget<ButtonStyleButton>(privacyLink).onPressed, isNull);
      await tester.ensureVisible(termsLink);
      await tester.tap(termsLink);
      await tester.pump();
      expect(find.text('The terms you agree to.'), findsNothing);
      expect(sheet, findsOneWidget);

      gate.complete();
      await pumpUntilRouteSettled(tester, pages);
      expect(sheet, findsNothing);
    });

    testWidgets('leaves out a page the tenant has not set', (tester) async {
      final auth = FakeAuthRepository()..termsPage = terms;
      await pumpLocked(tester, authRepository: auth, pages: legalPages());

      await openPlans(tester);
      await pumpUntilFound(tester, legal);

      expect(termsLink, findsOneWidget);
      expect(privacyLink, findsNothing);
      expect(find.text(renewal), findsOneWidget);
    });

    testWidgets('links to neither page when the tenant has set none', (
      tester,
    ) async {
      await pumpLocked(tester, authRepository: FakeAuthRepository());

      await openPlans(tester);
      await pumpUntilFound(tester, legal);

      expect(termsLink, findsNothing);
      expect(privacyLink, findsNothing);
      expect(find.text(renewal), findsOneWidget);
    });

    testWidgets('sells the plans without the links when the legal pages cannot '
        'be read', (tester) async {
      final auth = FakeAuthRepository()
        ..termsPage = terms
        ..privacyPage = privacy
        ..tenantLegalPagesFailure = const AuthFailure(AuthFailureKind.network);
      await pumpLocked(tester, authRepository: auth, pages: legalPages());

      await openPlans(tester);
      await pumpUntilFound(tester, legal);

      expect(auth.tenantLegalPagesLocales, ['en']);
      expect(termsLink, findsNothing);
      expect(privacyLink, findsNothing);
      expect(find.text(renewal), findsOneWidget);
      expect(tester.widget<ButtonStyleButton>(subscribe).onPressed, isNotNull);
    });

    testWidgets('offers no plan the app does not sell in this store', (
      tester,
    ) async {
      purchases.plans = const [
        SubscriptionPlan(
          id: planId,
          scope: SubscriptionPlanScope.all,
          googlePlayProductId: 'plan_unlimited',
        ),
      ];
      await pumpLocked(tester);

      expect(seePlans, findsNothing);
    });

    testWidgets('reports a plan the reader already holds', (tester) async {
      purchases.subscriptionStartFailure = const PurchaseFailure(
        PurchaseFailureKind.alreadyPurchased,
      );
      await pumpLocked(tester);

      await openPlans(tester);
      await tester.tap(subscribe);
      await pumpUntilFound(
        tester,
        snackBar('You already have a plan. See it on the account screen.'),
      );
      await tester.pump(const Duration(seconds: 1));
      expect(sheet, findsNothing);
    });
  });

  testWidgets('a locked episode on the web checkout route still sends the '
      'reader to the site for the plans', (tester) async {
    purchases.route = AppPurchaseRoute.externalCheckout;
    await pumpLocked(tester);

    await tester.tap(seePlans);
    await pumpUntilTrue(tester, () => launcher.opened.isNotEmpty);

    expect(launcher.opened, [Uri.parse('https://localhost/plans')]);
    expect(sheet, findsNothing);
  });

  group('the account screen', () {
    final plan = find.byKey(const ValueKey('account-plan'));
    final none = find.byKey(const ValueKey('account-plan-none'));
    final manageSubscription = find.byKey(
      const ValueKey('account-manage-subscription'),
    );
    final manageBilling = find.byKey(const ValueKey('account-manage-billing'));
    final restore = find.byKey(const ValueKey('account-restore-purchases'));

    MySubscription storeSubscription() => MySubscription(
      planName: 'Unlimited',
      status: SubscriptionStatus.active,
      currentPeriodEnd: DateTime.utc(2026, 12, 1, 12),
      store: InAppPurchaseStore.appStore,
      productId: productId,
    );

    Future<void> pumpAccount(WidgetTester tester) async {
      await pumpApp(
        tester,
        initialLocation: AppRoutes.account,
        session: fakeSession,
      );
      await pumpUntilFound(tester, find.byKey(const ValueKey('account-list')));
      await tester.pump(const Duration(milliseconds: 50));
    }

    testWidgets('opens the store to manage a plan the store bills', (
      tester,
    ) async {
      purchases.subscription = storeSubscription();
      await pumpAccount(tester);

      expect(
        find.descendant(
          of: plan,
          matching: find.text(
            'You subscribed through the App Store. Change or cancel the plan '
            'there.',
          ),
        ),
        findsOneWidget,
      );
      expect(manageBilling, findsNothing);
      expect(restore, findsOneWidget);
      await tester.tap(manageSubscription);
      await pumpUntilTrue(tester, () => launcher.opened.isNotEmpty);

      expect(launcher.opened, [
        Uri.parse('https://apps.apple.com/account/subscriptions'),
      ]);
    });

    testWidgets('restores a plan to a reader who holds none here', (
      tester,
    ) async {
      platform.entitlements = [
        FakeInAppPurchasePlatform.subscriptionTransaction(
          id: '3000000000000005',
          productId: productId,
          intentId: intentId,
          status: PurchaseStatus.restored,
        ),
      ];
      purchases.onSubscriptionConfirmed = (_) {
        purchases.subscription = storeSubscription();
      };
      await pumpAccount(tester);

      expect(
        find.descendant(
          of: none,
          matching: find.text(
            'Subscribed through the store on another device? Restore the '
            'plan here.',
          ),
        ),
        findsOneWidget,
      );
      await tester.tap(restore);
      await pumpUntilFound(tester, snackBar('Your plan has been restored.'));
      await pumpUntilFound(tester, plan);

      expect(purchases.subscriptionsConfirmed, ['jws-3000000000000005']);
      expect(find.text('Unlimited'), findsOneWidget);
    });

    testWidgets('says a restored subscription belongs to another account', (
      tester,
    ) async {
      platform.entitlements = [
        FakeInAppPurchasePlatform.subscriptionTransaction(
          id: '3000000000000006',
          productId: productId,
          intentId: 'another-readers-intent',
          status: PurchaseStatus.restored,
        ),
      ];
      purchases.subscriptionConfirmFailure = const PurchaseFailure(
        PurchaseFailureKind.otherAccount,
      );
      await pumpAccount(tester);

      await tester.tap(restore);
      await pumpUntilFound(
        tester,
        snackBar(
          'This subscription belongs to another account. Sign in with that '
          'account to read with it.',
        ),
      );
      expect(plan, findsNothing);
    });

    testWidgets('says when the store holds nothing to restore', (tester) async {
      await pumpAccount(tester);

      await tester.tap(restore);
      await pumpUntilFound(
        tester,
        snackBar('The store holds no subscription to restore.'),
      );
    });

    testWidgets('keeps billing for a plan the web checkout bills', (
      tester,
    ) async {
      purchases
        ..route = AppPurchaseRoute.externalCheckout
        ..subscription = MySubscription(
          planName: 'Unlimited',
          status: SubscriptionStatus.active,
          currentPeriodEnd: DateTime.utc(2026, 12, 1, 12),
        );
      await pumpAccount(tester);

      expect(manageBilling, findsOneWidget);
      expect(manageSubscription, findsNothing);
      expect(restore, findsNothing);
    });

    testWidgets('shows nothing to a reader with no plan on the web checkout '
        'route', (tester) async {
      purchases.route = AppPurchaseRoute.externalCheckout;
      await pumpAccount(tester);

      expect(none, findsNothing);
      expect(restore, findsNothing);
    });
  });

  group('a subscription the store says nothing it can confirm about', () {
    /// What a subscription the reader started has answered, `null` until it
    /// has.
    StoreSubscriptionOutcome? outcome;

    setUp(() => outcome = null);

    /// Opens the sheet for the plan and pumps until it is open. The two start
    /// listening to the store here rather than in [setUp], so what the store
    /// reports is handled on the test's clock.
    Future<void> open(WidgetTester tester) async {
      await subscriber.start();
      await purchaser.start();
      final opened = platform.bought.length;
      unawaited(subscriber.subscribe(planId).then((value) => outcome = value));
      await pumpUntilTrue(tester, () => platform.bought.length > opened);
    }

    /// Subscribes again as the store sells the plan, which the first order no
    /// longer keeps from opening.
    Future<void> expectNextSubscriptionOpens(WidgetTester tester) async {
      outcome = null;
      platform.subscriptionSheet = FakeInAppPurchasePlatform.subscribesAtOnce;
      await open(tester);
      await pumpUntilTrue(tester, () => outcome != null);
      expect(outcome, StoreSubscriptionOutcome.subscribed);
      expect(purchases.subscriptionIntents, [planId, planId]);
    }

    testWidgets('is pending once the store has reported nothing for a while', (
      tester,
    ) async {
      platform.subscriptionSheet = (_) => [];
      await open(tester);

      await tester.pump(
        StoreTransactions.unreportedWait - const Duration(seconds: 1),
      );
      expect(outcome, isNull);
      await tester.pump(const Duration(seconds: 1));
      await tester.pump();
      expect(outcome, StoreSubscriptionOutcome.pending);
      expect(purchases.subscriptionConfirmAttempts, isEmpty);

      await expectNextSubscriptionOpens(tester);
    });

    testWidgets('is pending at once when the store reports no transaction to '
        'send', (tester) async {
      platform.subscriptionSheet = (param) => [
        FakeInAppPurchasePlatform.subscriptionTransaction(
          id: '3000000000000002',
          productId: param.productDetails.id,
          intentId: param.applicationUserName!,
          serverVerificationData: '',
        ),
      ];
      await open(tester);

      await pumpUntilTrue(tester, () => outcome != null);
      expect(outcome, StoreSubscriptionOutcome.pending);
      expect(purchases.subscriptionConfirmAttempts, isEmpty);
      expect(platform.finished, isEmpty);

      await expectNextSubscriptionOpens(tester);
    });
  });
}
