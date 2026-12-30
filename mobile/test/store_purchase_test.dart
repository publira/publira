import 'dart:async';

import 'package:clock/clock.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:in_app_purchase_platform_interface/in_app_purchase_platform_interface.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/coins/coin_repository.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/purchase/store_transactions.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_in_app_purchase.dart';
import 'support/fake_purchase.dart';
import 'support/pump_until.dart';

void main() {
  final seriesId = fixtureSeries.first.id;

  /// The fixture series' last episode, the one that costs something.
  final paidEpisodeId = '$seriesId-ep-${fixtureSeries.first.episodeCount}';
  final viewerPath = AppRoutes.episodeViewerPath(seriesId, paidEpisodeId);
  final intentId = FakePurchaseRepository.intentFor(
    fixtureInternalId(paidEpisodeId),
  );

  final locked = find.byKey(const ValueKey('episode-locked'));
  final pages = find.byKey(const ValueKey('episode-page-view'));
  final buy = find.byKey(ValueKey('episode-buy-$paidEpisodeId'));
  final confirming = find.byKey(const ValueKey('episode-purchase-confirming'));

  late GoRouter router;
  late AuthController auth;
  late FakeCatalogRepository catalog;
  late FakePurchaseRepository purchases;
  late FakeCheckoutLauncher launcher;
  late FakeInAppPurchasePlatform platform;
  late StorePurchaser purchaser;

  /// The clock the purchaser spaces out its retries by.
  late DateTime now;

  setUp(() {
    now = DateTime.utc(2026, 11, 28, 12);
    auth = fakeAuthController();
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(access: EpisodeAccess.locked),
    );
    purchases = FakePurchaseRepository(route: AppPurchaseRoute.store)
      ..onConfirmed = () {
        catalog.episodes = fixtureEpisodes(access: EpisodeAccess.entitled);
      };
    launcher = FakeCheckoutLauncher();
    platform = FakeInAppPurchasePlatform();
    addTearDown(platform.close);
    purchaser = StorePurchaser(
      platform: platform,
      store: InAppPurchaseStore.appStore,
      repository: purchases,
      readerId: () => auth.session?.userPublicId ?? '',
      now: () => now,
    );
    addTearDown(purchaser.dispose);
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String? initialLocation,
    AuthSession? session,
    FakeAuthRepository? authRepository,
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
        purchases: purchases,
        checkoutLauncher: launcher,
        storePurchaser: purchaser,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  void resume(WidgetTester tester) {
    tester.binding
      ..handleAppLifecycleStateChanged(AppLifecycleState.paused)
      ..handleAppLifecycleStateChanged(AppLifecycleState.resumed);
  }

  Finder snackBar(String text) =>
      find.descendant(of: find.byType(SnackBar), matching: find.text(text));

  group('a tenant that sells through the store', () {
    testWidgets('opens the episode once the server has the payment', (
      tester,
    ) async {
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);

      await tester.tap(buy);
      await pumpUntilFound(tester, pages);

      expect(purchases.storeIntents, [fixtureInternalId(paidEpisodeId)]);
      final param = platform.bought.single;
      expect(param.productDetails.id, 'episode_500');
      expect(param.applicationUserName, intentId);
      // StoreKit's plugin refuses an order that asks for anything else.
      expect(platform.autoConsumed, [true]);
      expect(purchases.confirmed, ['jws-2000000000000001']);
      expect(platform.finished.single.purchaseID, '2000000000000001');
      expect(purchases.checkouts, isEmpty);
      expect(launcher.opened, isEmpty);
    });

    testWidgets('opens the product of the campaign price open now', (
      tester,
    ) async {
      final campaign = EpisodeCampaign(
        price: 300,
        endsAt: clock.now().add(const Duration(days: 3)),
      );
      catalog.episodes = fixtureEpisodes(
        access: EpisodeAccess.locked,
        campaign: campaign,
      );
      // The server answers the product of the price it charges now.
      purchases.storeProductId = 'episode_300';
      platform.products = {'episode_500', 'episode_300'};
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);

      expect(
        find.descendant(of: buy, matching: find.text('Buy for ¥300')),
        findsOne,
      );
      await tester.tap(buy);
      await pumpUntilFound(tester, pages);

      final product = platform.bought.single.productDetails;
      expect(product.id, 'episode_300');
      expect(product.price, '¥300');
    });

    testWidgets('leaves a transaction the server could not take unfinished', (
      tester,
    ) async {
      purchases.confirmFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);

      await tester.tap(buy);
      await pumpUntilFound(tester, confirming);
      expect(platform.finished, isEmpty);

      // Checking again sends the transaction again, rather than waiting for
      // the store to report it on the next launch.
      purchases.confirmFailure = null;
      await tester.tap(
        find.byKey(const ValueKey('episode-purchase-check-again')),
      );
      await pumpUntilFound(tester, pages);
      expect(purchases.confirmed, ['jws-2000000000000001']);
      expect(platform.finished, hasLength(1));
    });

    testWidgets('sends a transaction the server could not take on resume', (
      tester,
    ) async {
      purchases.confirmFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);
      await tester.tap(buy);
      await pumpUntilFound(tester, confirming);

      purchases.confirmFailure = null;
      now = now.add(const Duration(minutes: 1));
      resume(tester);
      await pumpUntilTrue(tester, () => platform.finished.isNotEmpty);

      expect(purchases.confirmed, ['jws-2000000000000001']);
    });

    testWidgets('spaces out each retry further than the last', (tester) async {
      purchases.confirmFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);
      await tester.tap(buy);
      await pumpUntilFound(tester, confirming);
      expect(purchases.confirmAttempts, hasLength(1));

      // A resume straight after the failure leaves it for later.
      resume(tester);
      await tester.pump(const Duration(milliseconds: 50));
      expect(purchases.confirmAttempts, hasLength(1));

      now = now.add(const Duration(minutes: 1));
      resume(tester);
      await pumpUntilTrue(tester, () => purchases.confirmAttempts.length == 2);

      // It failed again, so a minute is no longer enough.
      now = now.add(const Duration(minutes: 1));
      resume(tester);
      await tester.pump(const Duration(milliseconds: 50));
      expect(purchases.confirmAttempts, hasLength(2));

      purchases.confirmFailure = null;
      now = now.add(const Duration(minutes: 1));
      resume(tester);
      await pumpUntilTrue(tester, () => platform.finished.isNotEmpty);
      expect(purchases.confirmAttempts, hasLength(3));
      expect(purchases.confirmed, ['jws-2000000000000001']);
    });

    testWidgets('says a purchase whose confirmation is rate limited is being '
        'confirmed, and confirms it once the wait the server named is over', (
      tester,
    ) async {
      purchases.confirmFailure = const PurchaseFailure(
        PurchaseFailureKind.rateLimited,
        retryAfter: Duration(minutes: 5),
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);
      await tester.tap(buy);
      await pumpUntilFound(tester, confirming);
      expect(find.byType(SnackBar), findsNothing);
      expect(purchases.confirmAttempts, hasLength(1));

      // Neither the purchaser's own wait running out nor a reader asking to
      // check again sends it before the server's.
      purchases.confirmFailure = null;
      now = now.add(const Duration(minutes: 1));
      resume(tester);
      await tester.pump(const Duration(milliseconds: 50));
      unawaited(purchaser.reconcile(immediately: true));
      await tester.pump(const Duration(milliseconds: 50));
      expect(purchases.confirmAttempts, hasLength(1));

      now = now.add(const Duration(minutes: 4));
      resume(tester);
      await pumpUntilTrue(tester, () => platform.finished.isNotEmpty);
      expect(purchases.confirmAttempts, hasLength(2));
      expect(purchases.confirmed, ['jws-2000000000000001']);
      expect(platform.finished, hasLength(1));
    });

    for (final kind in [
      PurchaseFailureKind.serverFault,
      PurchaseFailureKind.sessionExpired,
    ]) {
      testWidgets('says a purchase whose confirmation failed with $kind is '
          'being confirmed', (tester) async {
        purchases.confirmFailure = PurchaseFailure(kind);
        await pumpApp(tester, session: fakeSession);
        await pumpUntilFound(tester, buy);
        await tester.tap(buy);
        await pumpUntilFound(tester, confirming);
        expect(find.byType(SnackBar), findsNothing);
        expect(platform.finished, isEmpty);
      });
    }

    for (final kind in [
      PurchaseFailureKind.gone,
      PurchaseFailureKind.otherAccount,
      PurchaseFailureKind.transactionRefused,
      PurchaseFailureKind.unexpected,
    ]) {
      testWidgets('says a purchase whose confirmation was refused with $kind '
          'was charged but not applied, and leaves it with the store', (
        tester,
      ) async {
        purchases.confirmFailure = PurchaseFailure(kind);
        await pumpApp(tester, session: fakeSession);
        await pumpUntilFound(tester, buy);
        await tester.tap(buy);
        await pumpUntilFound(
          tester,
          snackBar(
            'The store charged you, but the payment could not be applied. '
            'Contact this site for help.',
          ),
        );
        expect(confirming, findsNothing);
        expect(locked, findsOneWidget);
        expect(purchases.confirmAttempts, ['jws-2000000000000001']);
        expect(platform.finished, isEmpty);
      });
    }

    testWidgets('opens an episode the server refuses a payment for because the '
        'reader has it, and leaves the payment with the store', (tester) async {
      purchases.confirmFailure = const PurchaseFailure(
        PurchaseFailureKind.alreadyPurchased,
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.entitled);
      await tester.tap(buy);
      await pumpUntilFound(tester, pages);
      expect(find.byType(SnackBar), findsNothing);
      expect(purchases.confirmAttempts, ['jws-2000000000000001']);
      expect(platform.finished, isEmpty);
    });

    testWidgets('sends on sign-in a transaction whose retry was waiting', (
      tester,
    ) async {
      purchases.confirmFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);
      await tester.tap(buy);
      await pumpUntilFound(tester, confirming);

      // Checked again before the wait is over, with a session the API no
      // longer takes.
      purchases.confirmFailure = const PurchaseFailure(
        PurchaseFailureKind.sessionExpired,
      );
      await tester.tap(
        find.byKey(const ValueKey('episode-purchase-check-again')),
      );
      await pumpUntilTrue(tester, () => purchases.confirmAttempts.length == 2);

      purchases.confirmFailure = null;
      await auth.signOut();
      await tester.pump();
      await auth.signIn(email: 'member@example.com', password: 'memberpass');
      await pumpUntilFound(tester, pages);

      expect(purchases.confirmAttempts, hasLength(3));
      expect(purchases.confirmed, ['jws-2000000000000001']);
      expect(platform.finished, hasLength(1));
      // The read the expired check started still polls for the purchase.
      for (final delay in checkoutConfirmationDelays) {
        await tester.pump(delay);
      }
    });

    testWidgets('sends a transaction refused for one reader again only for '
        'another', (tester) async {
      const anotherReader = AuthSession(
        accessToken: 'another-access-token',
        userPublicId: 'SeedMMBRBBB2',
        userName: 'Another Member',
      );
      const transaction = 'jws-2000000000000005';
      purchases
        ..onConfirmed = null
        ..confirmFailure = const PurchaseFailure(
          PurchaseFailureKind.otherAccount,
        );
      await pumpApp(
        tester,
        session: fakeSession,
        authRepository: FakeAuthRepository(session: anotherReader),
      );
      await pumpUntilFound(tester, buy);
      // Bought on this device by the reader who opened the intent, and left
      // unfinished when they signed out.
      platform.report([
        FakeInAppPurchasePlatform.storeTransaction(
          id: '2000000000000005',
          productId: 'episode_500',
          intentId: 'intent-of-another-reader',
        ),
      ]);
      await pumpUntilTrue(tester, () => purchases.confirmAttempts.isNotEmpty);

      for (var i = 0; i < 2; i++) {
        now = now.add(const Duration(hours: 1));
        unawaited(purchaser.reconcile());
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(purchases.confirmAttempts, [transaction]);
      expect(platform.finished, isEmpty);

      purchases.confirmFailure = null;
      await auth.signOut();
      await tester.pump();
      await auth.signIn(email: 'another@example.com', password: 'memberpass');
      await pumpUntilTrue(tester, () => platform.finished.isNotEmpty);

      expect(purchases.confirmAttempts, [transaction, transaction]);
      expect(purchases.confirmed, [transaction]);
    });

    testWidgets('waits for a transaction being confirmed before a new order', (
      tester,
    ) async {
      purchases
        ..onConfirmed = null
        ..confirmGate = Completer<void>();
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);
      platform.report([
        FakeInAppPurchasePlatform.storeTransaction(
          id: '2000000000000004',
          productId: 'episode_500',
          intentId: 'intent-an-earlier-episode',
        ),
      ]);
      await tester.pump();

      await tester.tap(buy);
      await tester.pump(const Duration(milliseconds: 50));
      expect(purchases.storeIntents, isEmpty);
      expect(platform.bought, isEmpty);

      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.entitled);
      purchases.confirmGate!.complete();
      await pumpUntilFound(tester, pages);
      expect(purchases.confirmed, [
        'jws-2000000000000004',
        'jws-2000000000000001',
      ]);
      expect(purchases.storeIntents, [fixtureInternalId(paidEpisodeId)]);
    });

    testWidgets('confirms on sign-in what the store reported signed out', (
      tester,
    ) async {
      purchases.confirmFailure = const PurchaseFailure(
        PurchaseFailureKind.sessionExpired,
      );
      await pumpApp(tester);
      platform.report([
        FakeInAppPurchasePlatform.storeTransaction(
          id: '2000000000000002',
          productId: 'episode_500',
          intentId: intentId,
        ),
      ]);
      await tester.pump();
      expect(platform.finished, isEmpty);

      purchases.confirmFailure = null;
      await auth.signIn(email: 'member@example.com', password: 'memberpass');
      await pumpUntilTrue(tester, () => platform.finished.isNotEmpty);

      expect(purchases.confirmed, ['jws-2000000000000002']);
    });

    testWidgets('says a purchase waiting for approval is being confirmed', (
      tester,
    ) async {
      platform.sheet = (param) => [
        FakeInAppPurchasePlatform.orderWithoutTransaction(
          param.productDetails.id,
          PurchaseStatus.pending,
        ),
      ];
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);

      await tester.tap(buy);
      await pumpUntilFound(tester, confirming);

      expect(purchases.confirmed, isEmpty);
      expect(platform.finished, isEmpty);
    });

    testWidgets('offers the purchase again when the sheet is closed', (
      tester,
    ) async {
      platform.sheet = (param) => [
        FakeInAppPurchasePlatform.orderWithoutTransaction(
          param.productDetails.id,
          PurchaseStatus.canceled,
        ),
      ];
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);

      await tester.tap(buy);
      await pumpUntilTrue(tester, () => platform.bought.isNotEmpty);
      await pumpUntilTrue(
        tester,
        () => tester.widget<FilledButton>(buy).onPressed != null,
      );

      expect(platform.bought, hasLength(1));
      expect(locked, findsOneWidget);
      expect(confirming, findsNothing);
      expect(find.byType(SnackBar), findsNothing);
    });

    testWidgets('does not take an earlier order of the same price for this '
        'one', (tester) async {
      final earlier = FakeInAppPurchasePlatform.storeTransaction(
        id: '2000000000000003',
        productId: 'episode_500',
        intentId: 'intent-an-earlier-episode',
      );
      final completer = Completer<void>();
      platform.sheet = (param) {
        unawaited(
          completer.future.then(
            (_) => platform.report(FakeInAppPurchasePlatform.paysAtOnce(param)),
          ),
        );
        return [earlier];
      };
      purchases.onConfirmed = null;
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);

      await tester.tap(buy);
      await pumpUntilTrue(tester, () => purchases.confirmed.isNotEmpty);
      await tester.pump(const Duration(milliseconds: 50));
      // The earlier order is recorded and finished, and this one still waits.
      expect(purchases.confirmed, ['jws-2000000000000003']);
      expect(locked, findsOneWidget);

      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.entitled);
      completer.complete();
      await pumpUntilFound(tester, pages);
      expect(purchases.confirmed, [
        'jws-2000000000000003',
        'jws-2000000000000001',
      ]);
    });

    testWidgets('says so on a device that cannot pay', (tester) async {
      platform.available = false;
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(
        tester,
        find.text(
          'This episode cannot be bought in the app right now. Try again later.',
        ),
      );
      expect(tester.widget<FilledButton>(buy).onPressed, isNull);
      expect(purchases.storeIntents, isEmpty);
      expect(platform.bought, isEmpty);
    });

    testWidgets('says so when the store removes a product after it is quoted', (
      tester,
    ) async {
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, find.text('Buy for ¥500'));

      platform.products = {};
      await tester.tap(buy);
      await pumpUntilFound(
        tester,
        snackBar(
          'This episode cannot be bought in the app right now. Try again '
          'later.',
        ),
      );
      expect(platform.bought, isEmpty);
    });

    testWidgets('says so when the tenant has stopped selling through it', (
      tester,
    ) async {
      purchases.storeStartFailure = const PurchaseFailure(
        PurchaseFailureKind.notSold,
      );
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);

      await tester.tap(buy);
      await pumpUntilFound(
        tester,
        snackBar(
          'This episode cannot be bought in the app right now. Try again '
          'later.',
        ),
      );
      expect(platform.bought, isEmpty);
    });

    testWidgets('opens a purchase from the episode list', (tester) async {
      purchases.access = {paidEpisodeId: EpisodeAccess.locked};
      await pumpApp(
        tester,
        initialLocation: AppRoutes.seriesDetailPath(seriesId),
        session: fakeSession,
      );
      await pumpUntilFound(tester, buy);

      await tester.tap(buy);
      await pumpUntilFound(tester, pages);
    });
  });

  group('a promotion code on the store route', () {
    final internalId = fixtureInternalId(paidEpisodeId);
    final sale = PromotionCodeSale.episode(internalId);
    final input = find.byKey(const ValueKey('promotion-code-input'));
    final apply = find.byKey(const ValueKey('promotion-code-apply'));
    final message = find.byKey(const ValueKey('promotion-code-message'));

    Future<void> applyCode(WidgetTester tester, String code) async {
      await pumpUntilFound(tester, input);
      await tester.enterText(input, code);
      await tester.tap(apply);
      await tester.pump();
      await tester.pump();
    }

    setUp(() {
      purchases.promotionCodes = true;
      platform.products = {'episode_500', 'episode_400'};
    });

    testWidgets('buys the product of the discounted price', (tester) async {
      purchases.promotionQuotes = {
        sale: const PromotionCodeQuote(listPrice: 500, price: 400),
      };
      await pumpApp(tester, session: fakeSession);
      await applyCode(tester, 'SPRING10');

      expect(purchases.promotionPreviews.single.store, isTrue);
      expect(
        find.descendant(of: buy, matching: find.text('Buy for ¥400')),
        findsOne,
      );

      await tester.tap(buy);
      await pumpUntilFound(tester, pages);

      expect(purchases.storePromotionCodes, ['SPRING10']);
      expect(platform.bought.single.productDetails.id, 'episode_400');
      expect(platform.bought.single.applicationUserName, intentId);
    });

    testWidgets('refuses a code whose price the store does not sell', (
      tester,
    ) async {
      purchases.promotionQuotes = {
        sale: const PromotionCodeQuote(
          listPrice: 500,
          price: 500,
          refusal: PromotionCodeSaleRefusal.noStoreProduct,
        ),
      };
      await pumpApp(tester, session: fakeSession);
      await applyCode(tester, 'SPRING10');

      expect(
        tester.widget<AutospacedText>(message).data,
        'This code can\'t be used in the app for this episode; use it on '
        'the website.',
      );
      expect(
        find.descendant(of: buy, matching: find.text('Buy for ¥500')),
        findsOne,
      );

      await tester.tap(buy);
      await pumpUntilFound(tester, pages);

      expect(purchases.storePromotionCodes, ['']);
      expect(platform.bought.single.productDetails.id, 'episode_500');
    });

    testWidgets('that lost its product puts the button back at its price', (
      tester,
    ) async {
      purchases
        ..promotionQuotes = {
          sale: const PromotionCodeQuote(listPrice: 500, price: 400),
        }
        ..storeStartFailure = const PurchaseFailure(
          PurchaseFailureKind.promotionCodeNotInApp,
        );
      await pumpApp(tester, session: fakeSession);
      await applyCode(tester, 'SPRING10');
      await tester.tap(buy);
      await pumpUntilFound(tester, message);
      await tester.pump();

      expect(
        tester.widget<AutospacedText>(message).data,
        contains('use it on the website'),
      );
      expect(
        find.descendant(of: buy, matching: find.text('Buy for ¥500')),
        findsOne,
      );
      expect(platform.bought, isEmpty);
    });

    testWidgets('taking the whole price off opens no sheet', (tester) async {
      purchases
        ..promotionQuotes = {
          sale: const PromotionCodeQuote(listPrice: 500, price: 0),
        }
        ..storeRecordsPromotionCode = true;
      await pumpApp(tester, session: fakeSession);
      await applyCode(tester, 'FREE');
      catalog.episodes = fixtureEpisodes(access: EpisodeAccess.entitled);

      await tester.tap(buy);
      await pumpUntilFound(tester, pages);

      expect(platform.bought, isEmpty);
    });
  });

  testWidgets('a tenant on the external checkout never opens the sheet', (
    tester,
  ) async {
    purchases.route = AppPurchaseRoute.externalCheckout;
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(tester, buy);

    await tester.tap(buy);
    await pumpUntilTrue(tester, () => launcher.opened.isNotEmpty);

    expect(purchases.checkouts, [fixtureInternalId(paidEpisodeId)]);
    expect(purchases.storeIntents, isEmpty);
    expect(platform.bought, isEmpty);
  });

  test('refuses a second order while the first is still starting', () async {
    const first = '0190a0a0-0000-7000-8000-000000000001';
    const second = '0190a0a0-0000-7000-8000-000000000002';
    platform.products = {coinPackProductId(first), coinPackProductId(second)};
    // The app starts listening to the store on launch.
    await purchaser.start();

    final opening = purchaser.buyCoinPack(first);
    await expectLater(
      purchaser.buyCoinPack(second),
      throwsA(
        isA<PurchaseFailure>().having(
          (failure) => failure.kind,
          'kind',
          PurchaseFailureKind.unexpected,
        ),
      ),
    );

    expect(await opening, StorePurchaseOutcome.purchased);
    expect(purchases.coinPackIntents, [first]);
    expect(platform.bought.single.productDetails.id, coinPackProductId(first));
  });

  group('a purchaser on Google Play', () {
    const episode = '0190a0a0-0000-7000-8000-000000000003';
    final playIntentId = FakePurchaseRepository.intentFor(episode);

    late FakeInAppPurchaseAndroidAddition addition;
    late StorePurchaser play;

    PurchaseDetails paid(String id, {String? intentId}) =>
        FakeInAppPurchasePlatform.playTransaction(
          id: id,
          productId: 'episode_500',
          intentId: intentId ?? playIntentId,
        );

    /// A purchase an earlier run left unconsumed, as Google Play answers
    /// `restorePurchases`.
    PurchaseDetails held(String id) =>
        paid(id, intentId: 'intent-of-an-earlier-run')
          ..status = PurchaseStatus.restored;

    setUp(() {
      addition = FakeInAppPurchaseAndroidAddition();
      final registered = InAppPurchasePlatformAddition.instance;
      InAppPurchasePlatformAddition.instance = addition;
      addTearDown(() => InAppPurchasePlatformAddition.instance = registered);
      purchases.onConfirmed = null;
      platform.sheet = (_) => [paid('GPA.1')];
      play = StorePurchaser(
        platform: platform,
        store: InAppPurchaseStore.googlePlay,
        repository: purchases,
        readerId: () => fakeSession.userPublicId,
        now: () => now,
      );
      addTearDown(play.dispose);
    });

    test(
      'asks for unfinished purchases on start and on each reconcile',
      () async {
        platform.entitlements = [held('GPA.1')];
        await play.start();
        await pumpEventQueue();
        expect(platform.restores, 1);
        expect(purchases.confirmed, ['token-GPA.1']);

        platform.entitlements = [held('GPA.2')];
        await play.reconcile();
        expect(platform.restores, 2);
        expect(purchases.confirmed, ['token-GPA.1', 'token-GPA.2']);
      },
    );

    test('consumes a purchase only once the server has recorded it', () async {
      purchases.confirmGate = Completer<void>();
      await play.start();
      final buying = play.buy(episode);
      await pumpEventQueue();
      expect(platform.bought.single.applicationUserName, playIntentId);
      // The plugin would consume it before the server is sent it.
      expect(platform.autoConsumed, [false]);
      expect(purchases.confirmAttempts, ['token-GPA.1']);
      expect(addition.consumed, isEmpty);

      purchases.confirmGate!.complete();
      expect(await buying, StorePurchaseOutcome.purchased);
      expect(addition.consumed.single.purchaseID, 'GPA.1');
      // Completing it only acknowledges it, and Google Play sells the reader
      // no second one of a product until the first is consumed.
      expect(platform.finished, isEmpty);
    });

    test('leaves a purchase the server could not take unconsumed', () async {
      purchases.confirmFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );
      await play.start();

      expect(await play.buy(episode), StorePurchaseOutcome.pending);
      expect(purchases.confirmAttempts, ['token-GPA.1']);
      expect(addition.consumed, isEmpty);
    });

    test('fails an order Google Play reports an error for', () async {
      platform.sheet = (_) => [FakeInAppPurchasePlatform.failedPlayOrder()];
      await play.start();

      await expectLater(
        play.buy(episode),
        throwsA(
          isA<PurchaseFailure>()
              .having(
                (failure) => failure.kind,
                'kind',
                PurchaseFailureKind.unexpected,
              )
              .having(
                (failure) => failure.message,
                'message',
                'purchase_error',
              ),
        ),
      );
      expect(purchases.confirmAttempts, isEmpty);
    });

    testWidgets('says so when Google Play reports an error for an order', (
      tester,
    ) async {
      platform.sheet = (_) => [FakeInAppPurchasePlatform.failedPlayOrder()];
      purchaser = play;
      await pumpApp(tester, session: fakeSession);
      await pumpUntilFound(tester, buy);

      await tester.tap(buy);
      await pumpUntilFound(
        tester,
        snackBar('Could not start the purchase. Try again later.'),
      );
      expect(platform.bought, hasLength(1));
      expect(confirming, findsNothing);
      expect(tester.widget<FilledButton>(buy).onPressed, isNotNull);
    });

    test('does not take a purchase of another intent for this order', () async {
      platform.sheet = (_) => [
        paid('GPA.1', intentId: 'intent-an-earlier-episode'),
      ];
      await play.start();
      StorePurchaseOutcome? outcome;
      final buying = play.buy(episode).then((value) => outcome = value);
      await pumpEventQueue();
      // The earlier order is recorded and consumed, and this one still waits.
      expect(addition.consumed.single.purchaseID, 'GPA.1');
      expect(outcome, isNull);

      platform.report([paid('GPA.2')]);
      expect(await buying, StorePurchaseOutcome.purchased);
      expect(purchases.confirmed, ['token-GPA.1', 'token-GPA.2']);
    });
  });

  group('an order the store says nothing it can confirm about', () {
    const first = '0190a0a0-0000-7000-8000-000000000001';
    const second = '0190a0a0-0000-7000-8000-000000000002';

    /// What a purchase the reader started has answered, `null` until it has.
    StorePurchaseOutcome? outcome;

    setUp(() {
      outcome = null;
      platform.products = {coinPackProductId(first), coinPackProductId(second)};
    });

    /// Opens the sheet for [coinPackId] and pumps until it is open. The
    /// purchaser starts listening to the store here rather than in [setUp],
    /// so what the store reports is handled on the test's clock.
    Future<void> open(WidgetTester tester, String coinPackId) async {
      await purchaser.start();
      final opened = platform.bought.length;
      unawaited(
        purchaser.buyCoinPack(coinPackId).then((value) => outcome = value),
      );
      await pumpUntilTrue(tester, () => platform.bought.length > opened);
    }

    /// Buys [second] as the store sells it, which the first order no longer
    /// keeps from opening.
    Future<void> expectNextOrderOpens(WidgetTester tester) async {
      outcome = null;
      platform.sheet = FakeInAppPurchasePlatform.paysAtOnce;
      await open(tester, second);
      await pumpUntilTrue(tester, () => outcome != null);
      expect(outcome, StorePurchaseOutcome.purchased);
      expect(purchases.coinPackIntents, [first, second]);
    }

    testWidgets('is pending once the store has reported nothing for a while', (
      tester,
    ) async {
      platform.sheet = (_) => [];
      await open(tester, first);

      await tester.pump(
        StoreTransactions.unreportedWait - const Duration(seconds: 1),
      );
      expect(outcome, isNull);
      await tester.pump(const Duration(seconds: 1));
      await tester.pump();
      expect(outcome, StorePurchaseOutcome.pending);
      expect(purchases.confirmAttempts, isEmpty);

      await expectNextOrderOpens(tester);
    });

    testWidgets('waits for the store only while the app is in front', (
      tester,
    ) async {
      platform.sheet = (_) => [];
      await open(tester, first);

      // Google Play's sheet covers the app for as long as the reader is in
      // it, which may be longer than the wait.
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump(StoreTransactions.unreportedWait * 2);
      expect(outcome, isNull);

      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump(
        StoreTransactions.unreportedWait - const Duration(seconds: 1),
      );
      expect(outcome, isNull);
      await tester.pump(const Duration(seconds: 1));
      await tester.pump();
      expect(outcome, StorePurchaseOutcome.pending);
    });

    testWidgets('is pending at once when the store reports no transaction to '
        'send', (tester) async {
      platform.sheet = (param) => [
        FakeInAppPurchasePlatform.storeTransaction(
          id: '2000000000000002',
          productId: param.productDetails.id,
          intentId: param.applicationUserName!,
          serverVerificationData: '',
        ),
      ];
      await open(tester, first);

      await pumpUntilTrue(tester, () => outcome != null);
      expect(outcome, StorePurchaseOutcome.pending);
      expect(purchases.confirmAttempts, isEmpty);
      expect(platform.finished, isEmpty);

      await expectNextOrderOpens(tester);
    });

    testWidgets('takes the answer of a confirmation still under way when the '
        'wait is over', (tester) async {
      purchases.confirmGate = Completer<void>();
      await open(tester, first);
      await pumpUntilTrue(tester, () => purchases.confirmAttempts.isNotEmpty);

      await tester.pump(StoreTransactions.unreportedWait * 2);
      expect(outcome, isNull);

      purchases.confirmGate!.complete();
      await pumpUntilTrue(tester, () => outcome != null);
      expect(outcome, StorePurchaseOutcome.purchased);
    });
  });
}
