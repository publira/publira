import 'package:clock/clock.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_links.dart';
import 'support/fake_purchase.dart';
import 'support/pump_until.dart';
import 'support/session_refusal.dart';

void main() {
  final series = fixtureSeries.first;
  final seriesPath = AppRoutes.seriesDetailPath(series.id);

  /// The fixture series' first two episodes, sold together.
  final volume = VolumeItem(
    id: 'volume-1',
    publicId: 'VOLUME000001',
    title: 'Volume 1',
    orderIndex: 1,
    price: 350,
    episodeIds: [
      fixtureInternalId('${series.id}-ep-1'),
      fixtureInternalId('${series.id}-ep-2'),
    ],
  );

  const remainder = SeriesRemainderOffer(
    episodeCount: 4,
    listPrice: 900,
    discountPercent: 10,
    price: 810,
  );

  final card = find.byKey(ValueKey('series-volume-${volume.publicId}'));
  final buyVolume = find.byKey(ValueKey('volume-buy-${volume.publicId}'));
  final buyVolumePress = find.descendant(
    of: buyVolume,
    matching: find.byType(OutlinedButton),
  );
  final owned = find.byKey(ValueKey('volume-owned-${volume.publicId}'));
  final buyRemainder = find.byKey(const ValueKey('series-remainder-buy'));
  final confirming = find.byKey(const ValueKey('series-checkout-confirming'));
  final complete = find.byKey(const ValueKey('series-checkout-complete'));
  final checkAgain = find.byKey(const ValueKey('series-checkout-check-again'));

  /// The one episode of the fixture series with a price, which is all a
  /// checkout of the rest of it sells.
  final pricedEpisodeId = fixtureInternalId(
    '${series.id}-ep-${series.episodeCount}',
  );

  late GoRouter router;
  late FakeCatalogRepository catalog;
  late FakePurchaseRepository purchases;
  late FakeCheckoutLauncher launcher;
  late FakeIncomingLinks incoming;
  late FakeExternalBrowser browser;

  setUp(() {
    final details = fixtureDetails();
    final detail = details[series.id]!;
    details[series.id] = SeriesDetail(
      series: detail.series,
      episodes: detail.episodes,
      volumes: [volume],
    );
    catalog = FakeCatalogRepository(series: fixtureSeries, details: details);
    purchases = FakePurchaseRepository()..remainder = remainder;
    launcher = FakeCheckoutLauncher();
    incoming = FakeIncomingLinks();
    addTearDown(incoming.close);
    browser = FakeExternalBrowser();
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String? initialLocation,
    AuthSession? session = fakeSession,
    // Tall enough that the volumes and the episodes are on screen at once.
    Size size = const Size(400, 2400),
  }) async {
    tester.view
      ..physicalSize = size
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    router = createAppRouter(initialLocation: initialLocation ?? seriesPath);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(session: session),
        purchases: purchases,
        checkoutLauncher: launcher,
        site: const PublicSite(host: 'localhost'),
        incomingLinks: incoming,
        browser: browser,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  group('a volume', () {
    testWidgets('says what it holds and costs', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      expect(find.text('Volumes'), findsOneWidget);
      expect(
        find.descendant(of: card, matching: find.text('Volume 1')),
        findsOne,
      );
      expect(
        find.descendant(of: card, matching: find.text('2 episodes · ¥350')),
        findsOne,
      );
    });

    testWidgets('hands its checkout to the browser', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      await tester.tap(buyVolume);
      await pumpUntilTrue(tester, () => launcher.opened.isNotEmpty);

      expect(purchases.volumeCheckouts, [volume.id]);
      expect(launcher.opened, [
        FakePurchaseRepository.checkoutUrlFor(volume.id),
      ]);
    });

    testWidgets('says so once every episode in it is the reader\'s', (
      tester,
    ) async {
      purchases.owned = volume.episodeIds.toSet();
      await pumpApp(tester);
      await pumpUntilFound(tester, owned);

      expect(find.text('You own every episode in this volume'), findsOne);
      expect(buyVolume, findsNothing);
    });

    // A rental or a ticket opens an episode without keeping it, so the volume
    // that keeps them is still offered.
    testWidgets('is still offered when only some of it is owned', (
      tester,
    ) async {
      purchases.owned = {volume.episodeIds.first};
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      expect(owned, findsNothing);
    });

    testWidgets('sends a guest to sign in before any checkout', (tester) async {
      await pumpApp(tester, session: null);
      await pumpUntilRouteSettled(tester, buyVolume);

      await tester.tap(buyVolume);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('sign-in-submit')),
      );

      expect(purchases.volumeCheckouts, isEmpty);
      expect(launcher.opened, isEmpty);
    });

    testWidgets('reads the reader\'s holdings again when already bought', (
      tester,
    ) async {
      purchases.bundleCheckoutFailure = const PurchaseFailure(
        PurchaseFailureKind.alreadyPurchased,
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      purchases.owned = volume.episodeIds.toSet();
      await tester.tap(buyVolume);
      await pumpUntilFound(tester, owned);

      expect(launcher.opened, isEmpty);
    });

    testWidgets('says so when the checkout could not start', (tester) async {
      purchases.bundleCheckoutFailure = const PurchaseFailure(
        PurchaseFailureKind.unexpected,
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      await tester.tap(buyVolume);
      await pumpUntilFound(
        tester,
        find.text('Could not start the purchase. Try again later.'),
      );
      expect(launcher.opened, isEmpty);
    });

    testWidgets(
      'leaves a session that ended to the app, which offers sign-in',
      (tester) async {
        purchases.bundleCheckoutFailure = const PurchaseFailure(
          PurchaseFailureKind.sessionExpired,
        );
        await pumpApp(tester);
        await pumpUntilFound(tester, buyVolume);

        await tester.tap(buyVolume);
        await pumpUntilTrue(
          tester,
          () => purchases.volumeCheckouts.isNotEmpty,
          description: 'the checkout to be asked for',
        );
        await tester.pump();
        expect(purchases.volumeCheckouts, [volume.id]);
        expect(find.byType(SnackBar), findsNothing);

        await refuseHeldToken(tester, card);
        await openSignInFromEndedSessionNotice(tester);
        expect(launcher.opened, isEmpty);
      },
    );

    testWidgets('says so when the API cannot be reached', (tester) async {
      purchases.bundleCheckoutFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      await tester.tap(buyVolume);
      await pumpUntilFound(
        tester,
        find.text('Could not connect to the server. Please try again later.'),
      );
      expect(launcher.opened, isEmpty);
    });

    testWidgets('says so when the browser could not be opened', (tester) async {
      launcher.opens = false;
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      await tester.tap(buyVolume);
      await pumpUntilFound(
        tester,
        find.text('Could not start the purchase. Try again later.'),
      );
      expect(launcher.opened, hasLength(1));
      expect(
        tester.widget<OutlinedButton>(buyVolumePress).onPressed,
        isNotNull,
      );
    });

    // The store has no product for a volume, and the app must not steer the
    // reader to an outside checkout, so it names the website without a link.
    testWidgets('is sold on the website where the app sells in the store', (
      tester,
    ) async {
      purchases.route = AppPurchaseRoute.store;
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(ValueKey('volume-sold-on-web-${volume.publicId}')),
      );

      expect(buyVolume, findsNothing);
      expect(buyRemainder, findsNothing);
    });

    testWidgets('offers nothing to buy where the tenant takes no payments', (
      tester,
    ) async {
      purchases.payments = false;
      await pumpApp(tester);
      await pumpUntilFound(tester, card);
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.text('2 episodes · ¥350'), findsOne);
      expect(buyVolume, findsNothing);
      expect(buyRemainder, findsNothing);
    });

    testWidgets('says so when what the reader owns could not be read', (
      tester,
    ) async {
      purchases.accessFailure = const PurchaseFailure(
        PurchaseFailureKind.network,
      );
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('series-volumes-ownership-failed')),
      );

      expect(buyVolume, findsNothing);
      expect(
        find.text('Could not show the price of the remaining episodes'),
        findsOne,
      );
    });

    testWidgets('a series with none shows no volumes', (tester) async {
      catalog.details = fixtureDetails();
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      expect(find.text('Volumes'), findsNothing);
    });
  });

  group('a volume\'s bookstore links', () {
    /// The fixture series' third episode, sold on its own with two bookstores
    /// selling its printed book.
    final linked = VolumeItem(
      id: 'volume-2',
      publicId: 'VOLUME000002',
      title: 'Volume 2',
      orderIndex: 2,
      price: 180,
      episodeIds: [fixtureInternalId('${series.id}-ep-3')],
      bookstoreLinks: [
        BookstoreLink(
          label: 'Bookstore A',
          url: Uri.parse('https://books.example.com/volume-2'),
        ),
        BookstoreLink(
          label: 'Bookstore B',
          url: Uri.parse('https://shop.example.net/v2'),
        ),
      ],
    );
    final linkedCard = find.byKey(ValueKey('series-volume-${linked.publicId}'));
    final bookstoreA = find.byKey(
      ValueKey('volume-bookstore-link-${linked.publicId}-0'),
    );
    final bookstoreB = find.byKey(
      ValueKey('volume-bookstore-link-${linked.publicId}-1'),
    );

    setUp(() {
      final details = fixtureDetails();
      final detail = details[series.id]!;
      details[series.id] = SeriesDetail(
        series: detail.series,
        episodes: detail.episodes,
        volumes: [volume, linked],
      );
      catalog.details = details;
    });

    testWidgets('open the browser on each bookstore, in the saved order', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, bookstoreB);

      expect(
        find.descendant(of: linkedCard, matching: find.text('Buy the book')),
        findsOne,
      );
      expect(
        find.descendant(of: bookstoreA, matching: find.text('Bookstore A')),
        findsOne,
      );
      expect(
        find.descendant(of: bookstoreB, matching: find.text('Bookstore B')),
        findsOne,
      );
      expect(
        [
          for (final button in tester.widgetList<OutlinedButton>(
            find.descendant(
              of: find.byKey(
                ValueKey('volume-bookstore-links-${linked.publicId}'),
              ),
              matching: find.byType(OutlinedButton),
            ),
          ))
            button.key,
        ],
        [
          ValueKey('volume-bookstore-link-${linked.publicId}-0'),
          ValueKey('volume-bookstore-link-${linked.publicId}-1'),
        ],
      );

      await tester.tap(bookstoreA);
      await tester.pump();
      await tester.tap(bookstoreB);
      await tester.pump();

      expect(browser.opened, [
        Uri.parse('https://books.example.com/volume-2'),
        Uri.parse('https://shop.example.net/v2'),
      ]);
    });

    testWidgets('are not shown, nor their heading, on a volume with none', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, bookstoreA);

      expect(
        find.byKey(ValueKey('volume-bookstore-links-${volume.publicId}')),
        findsNothing,
      );
      expect(
        find.descendant(of: card, matching: find.text('Buy the book')),
        findsNothing,
      );
      expect(find.text('Buy the book'), findsOne);
    });

    testWidgets('are shown to a guest, who has no purchase to make', (
      tester,
    ) async {
      await pumpApp(tester, session: null);
      await pumpUntilFound(tester, bookstoreA);

      expect(bookstoreB, findsOne);
    });

    testWidgets('say so when the device has nothing to open them with', (
      tester,
    ) async {
      browser.succeeds = false;
      await pumpApp(tester);
      await pumpUntilFound(tester, bookstoreA);

      await tester.tap(bookstoreA);
      await pumpUntilFound(tester, find.byType(SnackBar));

      expect(browser.opened, [Uri.parse('https://books.example.com/volume-2')]);
    });

    testWidgets('say so when the device refuses to open them', (tester) async {
      browser.error = PlatformException(code: 'ACTIVITY_NOT_FOUND');
      await pumpApp(tester);
      await pumpUntilFound(tester, bookstoreA);

      await tester.tap(bookstoreA);
      await pumpUntilFound(tester, find.byType(SnackBar));

      expect(browser.opened, [Uri.parse('https://books.example.com/volume-2')]);
    });
  });

  group('a tenant that sells through more than one provider', () {
    final payjp = find.byKey(const ValueKey('payment-provider-payjp'));
    final proceed = find.byKey(const ValueKey('payment-provider-continue'));

    setUp(() {
      purchases.providers = fakeTwoPaymentProviders;
    });

    Future<void> choose(WidgetTester tester, Finder button) async {
      await pumpUntilFound(tester, button);
      await tester.ensureVisible(button);
      await tester.tap(button);
      await pumpUntilRouteSettled(tester, payjp);
      await tester.tap(find.byKey(const ValueKey('payment-provider-stripe')));
      await tester.pump();
      await tester.tap(proceed);
      await pumpUntilTrue(tester, () => launcher.opened.isNotEmpty);
    }

    testWidgets('has the reader choose one before a volume', (tester) async {
      await pumpApp(tester);
      await choose(tester, buyVolume);

      expect(purchases.volumeCheckouts, [volume.id]);
      expect(purchases.checkoutProviders, ['stripe']);
    });

    testWidgets('has the reader choose one before the rest', (tester) async {
      await pumpApp(tester);
      await choose(tester, buyRemainder);

      expect(purchases.remainderCheckouts, [series.internalId]);
      expect(purchases.checkoutProviders, ['stripe']);
    });

    testWidgets('starts no checkout from a sheet the reader dismissed', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);
      await tester.tap(buyVolume);
      await pumpUntilRouteSettled(tester, payjp);

      await tester.tapAt(const Offset(200, 20));
      await pumpUntilGone(tester, payjp);

      expect(payjp, findsNothing);
      expect(purchases.volumeCheckouts, isEmpty);
      expect(launcher.opened, isEmpty);
      expect(
        tester.widget<OutlinedButton>(buyVolumePress).onPressed,
        isNotNull,
      );
    });
  });

  group('the rest of the series', () {
    testWidgets('is quoted with what the series takes off', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      expect(find.text('Buy remaining episodes (4) for ¥810'), findsOne);
      expect(find.text('10% off the ¥900 they cost one by one'), findsOne);
    });

    testWidgets('is not said to be discounted when it is not', (tester) async {
      purchases.remainder = const SeriesRemainderOffer(
        episodeCount: 4,
        listPrice: 900,
        discountPercent: 0,
        price: 900,
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      expect(
        find.byKey(const ValueKey('series-remainder-discount')),
        findsNothing,
      );
    });

    testWidgets('hands its checkout to the browser in the app\'s language', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      await tester.tap(buyRemainder);
      await pumpUntilTrue(tester, () => launcher.opened.isNotEmpty);

      expect(purchases.remainderCheckouts, [series.internalId]);
      expect(purchases.remainderCheckoutLocales, ['en']);
      expect(launcher.opened, [
        FakePurchaseRepository.checkoutUrlFor(series.internalId),
      ]);
    });

    testWidgets('is not offered when nothing is left to sell', (tester) async {
      purchases.remainder = null;
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      expect(buyRemainder, findsNothing);
    });

    testWidgets('is read again when it is no longer sold', (tester) async {
      purchases.bundleCheckoutFailure = const PurchaseFailure(
        PurchaseFailureKind.notSold,
      );
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      purchases.remainder = null;
      await tester.tap(buyRemainder);
      await pumpUntilGone(tester, buyRemainder);

      expect(
        find.text('Could not start the purchase. Try again later.'),
        findsOne,
      );
    });
  });

  group('what the rest of the series adds', () {
    final planNote = find.text(
      'The price includes episodes your plan already opens. The ones you buy '
      'are not affected when the plan ends.',
    );
    final freePeriodNote = find.text(
      'The price includes episodes that are free for now. The ones you buy '
      'are not affected when the free period ends.',
    );
    final pricedPublicId = '${series.id}-ep-${series.episodeCount}';

    /// The fixture series with its priced episode free until [freeUntil] and
    /// sold on [surface].
    void sell({
      DateTime? freeUntil,
      EpisodePurchaseSurface surface = EpisodePurchaseSurface.all,
    }) {
      final detail = catalog.details[series.id]!;
      catalog.details[series.id] = SeriesDetail(
        series: detail.series,
        episodes: [
          for (final episode in detail.episodes)
            episode.id == pricedPublicId
                ? EpisodeItem(
                    id: episode.id,
                    internalId: episode.internalId,
                    title: episode.title,
                    orderIndex: episode.orderIndex,
                    price: episode.price,
                    freeUntil: freeUntil,
                    purchaseSurface: surface,
                  )
                : episode,
        ],
        volumes: detail.volumes,
      );
    }

    void subscribe() {
      purchases
        ..access = {pricedPublicId: EpisodeAccess.entitled}
        ..sources = {pricedPublicId: EpisodeEntitlementSource.subscription};
    }

    DateTime inThreeDays() => clock.now().add(const Duration(days: 3));

    testWidgets('is not said when nothing opens an episode in the sale', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      expect(planNote, findsNothing);
      expect(freePeriodNote, findsNothing);
    });

    testWidgets('is said of a plan that opens one', (tester) async {
      subscribe();
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      expect(planNote, findsOne);
      expect(freePeriodNote, findsNothing);
    });

    testWidgets('is said of a free period open on one, to a guest as well', (
      tester,
    ) async {
      sell(freeUntil: inThreeDays());
      await pumpApp(tester, session: null);
      await pumpUntilFound(tester, buyRemainder);

      expect(freePeriodNote, findsOne);
      expect(planNote, findsNothing);
    });

    testWidgets('is said of both where both apply', (tester) async {
      subscribe();
      sell(freeUntil: inThreeDays());
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      expect(planNote, findsOne);
      expect(freePeriodNote, findsOne);
    });

    testWidgets('is no longer said of a free period that has closed', (
      tester,
    ) async {
      sell(freeUntil: clock.now().add(const Duration(minutes: 5)));
      await pumpApp(tester);
      await pumpUntilFound(tester, freePeriodNote);

      await tester.pump(const Duration(minutes: 6));
      await pumpUntilGone(tester, freePeriodNote);

      expect(buyRemainder, findsOne);
    });

    testWidgets('is not said of a ticket, which the plan did not open', (
      tester,
    ) async {
      purchases
        ..access = {pricedPublicId: EpisodeAccess.entitled}
        ..sources = {pricedPublicId: EpisodeEntitlementSource.accessTicket};
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      expect(planNote, findsNothing);
    });

    testWidgets('leaves out an episode the reader owns', (tester) async {
      subscribe();
      sell(freeUntil: inThreeDays());
      purchases.owned = {pricedEpisodeId};
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      expect(planNote, findsNothing);
      expect(freePeriodNote, findsNothing);
    });

    testWidgets('leaves out an episode sold on the website alone', (
      tester,
    ) async {
      subscribe();
      sell(freeUntil: inThreeDays(), surface: EpisodePurchaseSurface.web);
      await pumpApp(tester);
      await pumpUntilFound(tester, buyRemainder);

      expect(planNote, findsNothing);
      expect(freePeriodNote, findsNothing);
    });
  });

  group('the return from the browser', () {
    Uri returnLink(String status, {String item = 'volume=VOLUME000001'}) =>
        Uri.parse(
          'https://localhost/en/checkout/return'
          '?series=${series.id}&$item&status=$status',
        );

    testWidgets('lands on the series and says the payment is applied', (
      tester,
    ) async {
      incoming.initialUri = returnLink('success');
      await pumpApp(tester);
      await pumpUntilFound(tester, confirming);

      expect(router.state.uri.path, seriesPath);
      expect(
        find.text(
          'We are confirming your payment. The episodes open once the '
          'purchase is applied.',
        ),
        findsOne,
      );
      for (final delay in checkoutConfirmationDelays) {
        await tester.pump(delay);
      }
      expect(confirming, findsOne);
      expect(checkAgain, findsOne);
      expect(complete, findsNothing);
    });

    testWidgets('says the purchase is complete once the volume is owned', (
      tester,
    ) async {
      incoming.initialUri = returnLink('success');
      await pumpApp(tester);
      await pumpUntilFound(tester, confirming);

      purchases.owned = volume.episodeIds.toSet();
      await tester.pump(checkoutConfirmationDelays.first);
      await pumpUntilFound(tester, complete);

      expect(
        find.text('Your purchase is complete. The episodes are ready to read.'),
        findsOne,
      );
      expect(confirming, findsNothing);
      expect(checkAgain, findsNothing);

      // Nothing is left to wait for, so the last re-read is not made.
      final reads = purchases.accessReads;
      for (final delay in checkoutConfirmationDelays) {
        await tester.pump(delay);
      }
      expect(purchases.accessReads, reads);
    });

    testWidgets('does not take another purchase for the volume paid for', (
      tester,
    ) async {
      purchases
        ..owned = {pricedEpisodeId}
        ..remainder = null;
      incoming.initialUri = returnLink('success');
      await pumpApp(tester);
      await pumpUntilFound(tester, confirming);
      for (final delay in checkoutConfirmationDelays) {
        await tester.pump(delay);
      }
      await tester.pump();

      expect(confirming, findsOne);
      expect(complete, findsNothing);
    });

    testWidgets('keeps saying so when what the reader owns cannot be read', (
      tester,
    ) async {
      purchases.owned = volume.episodeIds.toSet();
      incoming.initialUri = returnLink('success');
      await pumpApp(tester);
      await pumpUntilFound(tester, complete);
      await tester.pump(checkoutConfirmationDelays.first);

      // An offer turned down as out of date has the holdings read again.
      purchases
        ..bundleCheckoutFailure = const PurchaseFailure(
          PurchaseFailureKind.notSold,
        )
        ..accessFailure = const PurchaseFailure(PurchaseFailureKind.network);
      await tester.tap(buyRemainder);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('series-remainder-failed')),
      );

      expect(complete, findsOne);
      expect(confirming, findsNothing);
    });

    testWidgets('reads the holdings again while the webhook has not landed', (
      tester,
    ) async {
      incoming.initialUri = returnLink('success');
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      // Recorded between the first read and the first re-read.
      purchases.owned = volume.episodeIds.toSet();
      for (final delay in checkoutConfirmationDelays) {
        await tester.pump(delay);
      }
      await pumpUntilFound(tester, owned);
    });

    testWidgets('reads the holdings again when asked to check', (tester) async {
      incoming.initialUri = returnLink('success', item: 'remainder=1');
      await pumpApp(tester);
      await pumpUntilFound(tester, confirming);
      for (final delay in checkoutConfirmationDelays) {
        await tester.pump(delay);
      }
      await tester.pump();

      // No remainder is quoted either where the discount leaves nothing to
      // charge, so that alone does not say the purchase is recorded.
      purchases.remainder = null;
      await tester.tap(checkAgain);
      await pumpUntilGone(tester, buyRemainder);
      expect(confirming, findsOne);

      purchases.owned = {pricedEpisodeId};
      await tester.tap(checkAgain);
      await pumpUntilFound(tester, complete);
      expect(confirming, findsNothing);
    });

    testWidgets('brings the notice into view on the screen bought from', (
      tester,
    ) async {
      await pumpApp(tester, size: const Size(400, 700));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('series-detail-body')),
      );
      await tester.scrollUntilVisible(
        find.byKey(ValueKey('episode-tile-${series.id}-ep-10')),
        200,
        scrollable: find
            .descendant(
              of: find.byKey(const ValueKey('series-detail-body')),
              matching: find.byType(Scrollable),
            )
            .first,
      );

      expect(confirming, findsNothing);

      incoming.deliver(returnLink('success'));
      await pumpUntilFound(tester, confirming);
      await tester.pump();
      final screen = tester.getRect(
        find.byKey(const ValueKey('series-detail-body')),
      );
      expect(tester.getRect(confirming).top, greaterThan(screen.top));

      // Still in view once the shorter notice has taken its place.
      purchases.owned = volume.episodeIds.toSet();
      for (final delay in checkoutConfirmationDelays) {
        await tester.pump(delay);
      }
      await pumpUntilFound(tester, complete);
      await tester.pump();
      expect(tester.getRect(complete).top, greaterThan(screen.top));
    });

    testWidgets('a second purchase from the screen is confirmed too', (
      tester,
    ) async {
      incoming.initialUri = returnLink('success');
      await pumpApp(tester);
      await pumpUntilFound(tester, confirming);
      for (final delay in checkoutConfirmationDelays) {
        await tester.pump(delay);
      }
      await pumpUntilFound(tester, buyRemainder);

      await tester.tap(buyRemainder);
      await pumpUntilTrue(tester, () => launcher.opened.isNotEmpty);
      await pumpUntilGone(tester, confirming);
      expect(router.state.uri.toString(), seriesPath);

      // Recorded while the reader was in the browser.
      purchases
        ..owned = {pricedEpisodeId}
        ..remainder = null;
      final reads = purchases.accessReads;
      incoming.deliver(returnLink('success', item: 'remainder=1'));
      await pumpUntilFound(tester, complete);
      await pumpUntilGone(tester, buyRemainder);
      expect(purchases.accessReads, greaterThan(reads));
      for (final delay in checkoutConfirmationDelays) {
        await tester.pump(delay);
      }
    });

    testWidgets('a cancelled checkout offers the purchase again', (
      tester,
    ) async {
      incoming.initialUri = returnLink('cancelled');
      await pumpApp(tester);
      await pumpUntilFound(tester, buyVolume);

      expect(find.byKey(const ValueKey('series-checkout-cancelled')), findsOne);
      expect(
        find.text('The purchase was cancelled. You have not been charged.'),
        findsOne,
      );
      expect(confirming, findsNothing);
    });
  });
}
