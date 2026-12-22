import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/coins/coin_failure.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_coins.dart';
import 'support/fake_offline_library.dart';
import 'support/fake_purchase.dart';
import 'support/pump_until.dart';

/// What the account deletion screen says the reader loses, before they confirm
/// it.
void main() {
  const canceled =
      'Your plan is canceled at once, and the period you have already paid '
      'for is not refunded.';
  const endsEarly =
      'Your plan, which you have already canceled, ends at once instead of at '
      'the end of its period, and the time left is not refunded.';
  const billedByAppStore =
      'Your plan is billed through the App Store, and deleting your account '
      'does not cancel it. Cancel it in the App Store first, or you will go on '
      'being billed.';
  const billedByGooglePlay =
      'Your plan is billed through Google Play, and deleting your account does '
      'not cancel it. Cancel it in Google Play first, or you will go on being '
      'billed.';
  const unknown =
      'Deleting your account cancels a plan billed on the site, but not one '
      'you subscribed to in the app. Cancel that one in the App Store or '
      'Google Play first, or you will go on being billed.';
  const downloads =
      'The episodes saved on this device for your account are deleted, so you '
      'can no longer read them offline.';

  final plan = find.byKey(const ValueKey('delete-account-consequence-plan'));
  final coinBalance = find.byKey(
    const ValueKey('delete-account-consequence-coins'),
  );
  final manage = find.byKey(
    const ValueKey('delete-account-manage-subscription'),
  );
  final password = find.byKey(const ValueKey('delete-account-password'));

  late FakeAuthRepository repository;
  late FakePurchaseRepository purchases;
  late FakeCheckoutLauncher launcher;
  late FakeCoinRepository coins;
  late InMemoryOfflineLibrary library;

  setUp(() {
    repository = FakeAuthRepository();
    purchases = FakePurchaseRepository();
    launcher = FakeCheckoutLauncher();
    coins = FakeCoinRepository();
    library = InMemoryOfflineLibrary();
  });

  Future<void> pumpDeletion(WidgetTester tester) async {
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(initialLocation: AppRoutes.accountDelete),
        catalog: FakeCatalogRepository(
          series: fixtureSeries,
          details: fixtureDetails(),
          episodes: fixtureEpisodes(),
        ),
        auth: fakeAuthController(session: fakeSession, repository: repository),
        purchases: purchases,
        checkoutLauncher: launcher,
        coins: coins,
        offline: library,
      ),
    );
    await pumpUntilFound(tester, password);
  }

  Finder saying(String text) =>
      find.descendant(of: plan, matching: find.text(text));

  MySubscription subscription({
    SubscriptionStatus status = SubscriptionStatus.active,
    bool cancelAtPeriodEnd = false,
    InAppPurchaseStore? store,
  }) => MySubscription(
    planName: 'Unlimited',
    status: status,
    cancelAtPeriodEnd: cancelAtPeriodEnd,
    store: store,
    productId: store == null ? '' : 'plan_unlimited',
  );

  testWidgets('every reader is told about purchases and reading records', (
    tester,
  ) async {
    await pumpDeletion(tester);

    expect(find.text('Once your account is deleted:'), findsOneWidget);
    expect(
      find.text(
        'You can no longer read what you bought, and none of it is refunded.',
      ),
      findsOneWidget,
    );
    expect(
      find.text(
        'Your reading history, follows, ratings, and comments are deleted for '
        'good. To keep a copy, go back and request one under Download your '
        'data on the Account screen first.',
      ),
      findsOneWidget,
    );
    expect(plan, findsNothing);
    expect(coinBalance, findsNothing);
    expect(find.text(downloads), findsNothing);
  });

  testWidgets('a plan the site bills is canceled with the account', (
    tester,
  ) async {
    purchases.subscription = subscription();
    await pumpDeletion(tester);

    expect(saying(canceled), findsOneWidget);
    expect(manage, findsNothing);
  });

  testWidgets('a plan canceled already ends early, whoever bills it', (
    tester,
  ) async {
    purchases.subscription = subscription(
      cancelAtPeriodEnd: true,
      store: InAppPurchaseStore.appStore,
    );
    await pumpDeletion(tester);

    expect(saying(endsEarly), findsOneWidget);
    expect(manage, findsNothing);
  });

  testWidgets('a plan that is over is not mentioned', (tester) async {
    purchases.subscription = subscription(status: SubscriptionStatus.canceled);
    await pumpDeletion(tester);

    expect(plan, findsNothing);
  });

  testWidgets('a plan that could not be read warns about the stores', (
    tester,
  ) async {
    purchases.subscriptionFailure = const PurchaseFailure(
      PurchaseFailureKind.network,
    );
    await pumpDeletion(tester);

    expect(saying(unknown), findsOneWidget);
    expect(password, findsOneWidget);
  });

  for (final (store, copy, url) in [
    (
      InAppPurchaseStore.appStore,
      billedByAppStore,
      'https://apps.apple.com/account/subscriptions',
    ),
    (
      InAppPurchaseStore.googlePlay,
      billedByGooglePlay,
      'https://play.google.com/store/account/subscriptions',
    ),
  ]) {
    testWidgets('a plan ${store.name} bills is canceled there, without '
        'deleting the account', (tester) async {
      purchases.subscription = subscription(store: store);
      await pumpDeletion(tester);
      expect(saying(copy), findsOneWidget);

      await tester.tap(manage);
      await pumpUntilTrue(tester, () => launcher.opened.isNotEmpty);
      expect(launcher.opened, [Uri.parse(url)]);

      purchases.subscription = subscription(
        store: store,
        cancelAtPeriodEnd: true,
      );
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await pumpUntilFound(tester, saying(endsEarly));

      expect(manage, findsNothing);
      expect(repository.deleted, isFalse);
    });
  }

  testWidgets('a store that could not be opened is said so', (tester) async {
    launcher.opens = false;
    purchases.subscription = subscription(store: InAppPurchaseStore.appStore);
    await pumpDeletion(tester);

    await tester.tap(manage);
    await pumpUntilFound(
      tester,
      find.text("Could not open the store's subscriptions. Try again."),
    );
    expect(tester.widget<OutlinedButton>(manage).onPressed, isNotNull);
  });

  testWidgets("the coins the reader holds are counted in the tenant's word", (
    tester,
  ) async {
    coins.coins = 1200;
    await pumpDeletion(tester);

    expect(
      find.descendant(
        of: coinBalance,
        matching: find.text('Your balance of 1,200 Points is lost.'),
      ),
      findsOneWidget,
    );
  });

  testWidgets('a balance that could not be read says nothing', (tester) async {
    coins
      ..coins = 1200
      ..balanceFailure = const CoinFailure(CoinFailureKind.unavailable);
    await pumpDeletion(tester);

    expect(coinBalance, findsNothing);
  });

  group('what the device saved', () {
    Future<void> save({required String ownerId}) => library.writeEpisode(
      SavedEpisode(
        detail: fixtureEpisodes().values.first,
        ownerId: ownerId,
        checkedAt: DateTime.utc(2026, 12),
      ),
    );

    testWidgets('for the account goes with it', (tester) async {
      await save(ownerId: fakeSession.userPublicId);
      await pumpDeletion(tester);

      expect(find.text(downloads), findsOneWidget);
    });

    for (final (holder, ownerId) in [
      ('another reader', 'another-reader'),
      ('everyone', ''),
    ]) {
      testWidgets('for $holder is not mentioned', (tester) async {
        await save(ownerId: ownerId);
        await pumpDeletion(tester);

        expect(find.text(downloads), findsNothing);
      });
    }
  });
}
