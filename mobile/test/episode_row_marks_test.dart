import 'package:clock/clock.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/models/tenant_invoice.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_follow_repository.dart';
import 'support/fake_in_app_purchase.dart';
import 'support/fake_offline_library.dart';
import 'support/fake_purchase.dart';
import 'support/pump_until.dart';

void main() {
  final series = fixtureSeries.first;
  final episodeId = '${series.id}-ep-1';

  final followRow = find.byKey(ValueKey('follow-updates-row-$episodeId'));
  final continueRow = find.byKey(ValueKey('library-continue-${series.id}'));

  late GoRouter router;
  late FakeCatalogRepository catalog;
  late FakePurchaseRepository purchases;
  late FakeInAppPurchasePlatform store;

  setUp(() {
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(),
    );
    purchases = FakePurchaseRepository();
    store = FakeInAppPurchasePlatform(products: {'episode_500', 'episode_300'})
      ..formattedPrices = {'episode_500': r'$4.99', 'episode_300': r'$2.99'};
  });

  EpisodeItem episode({
    int price = 500,
    DateTime? freeUntil,
    EpisodeCampaign? campaign,
    EpisodePurchaseSurface surface = EpisodePurchaseSurface.all,
  }) => EpisodeItem(
    id: episodeId,
    title: 'Episode 1',
    orderIndex: 1,
    price: price,
    freeUntil: freeUntil,
    campaign: campaign,
    purchaseSurface: surface,
  );

  /// Answers both lists with one row of [item].
  void answer(EpisodeItem item, EpisodeAccess access, {bool finished = false}) {
    catalog
      ..recentSeries = [
        RecentSeriesItem(series: series, episode: item, access: access),
      ]
      ..followUpdates = [
        FollowUpdateItem(
          series: series,
          episode: item,
          access: access,
          finished: finished,
          publishedAt: DateTime.utc(2026, 9, 1, 12),
        ),
      ];
  }

  Future<void> pumpApp(WidgetTester tester, String location) async {
    tester.view
      ..physicalSize = const Size(400, 900)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    router = createAppRouter(initialLocation: location);
    final purchaser = StorePurchaser(
      platform: store,
      store: InAppPurchaseStore.appStore,
      repository: purchases,
      readerId: () => fakeSession.userPublicId,
    );
    addTearDown(store.close);
    addTearDown(purchaser.dispose);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(session: fakeSession),
        follows: FakeFollowRepository(),
        offline: InMemoryOfflineLibrary(),
        purchases: purchases,
        checkoutLauncher: FakeCheckoutLauncher(),
        storePurchaser: purchaser,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  for (final (name, location, row) in [
    ('the continue-reading list', AppRoutes.library, continueRow),
    ('new from the follows', AppRoutes.accountFollowUpdates, followRow),
  ]) {
    group(name, () {
      Finder inRow(Finder matching) =>
          find.descendant(of: row, matching: matching);

      /// Opens the list and lets the selling terms answer.
      Future<void> openList(WidgetTester tester) async {
        await pumpApp(tester, location);
        await pumpUntilFound(tester, row);
        await tester.pump(const Duration(milliseconds: 50));
      }

      testWidgets('quotes the price of an episode the reader cannot open', (
        tester,
      ) async {
        answer(episode(), EpisodeAccess.locked);
        await openList(tester);

        expect(inRow(find.text('¥500')), findsOne);
        expect(inRow(find.text('Free')), findsNothing);
      });

      testWidgets('says the price includes tax where the tenant states it', (
        tester,
      ) async {
        purchases.tenantInvoice = const TenantInvoice(taxRateBps: 1000);
        answer(episode(), EpisodeAccess.locked);
        await openList(tester);

        expect(inRow(find.text('¥500 incl. tax')), findsOne);
      });

      testWidgets('says a free episode is free', (tester) async {
        answer(episode(price: 0), EpisodeAccess.free);
        await openList(tester);

        expect(inRow(find.text('Free')), findsOne);
      });

      testWidgets('quotes nothing for an episode the reader can open', (
        tester,
      ) async {
        answer(episode(), EpisodeAccess.entitled);
        await openList(tester);

        expect(inRow(find.textContaining('¥')), findsNothing);
        expect(inRow(find.text('Free')), findsNothing);
      });

      for (final access in [
        EpisodeAccess.unknown,
        EpisodeAccess.ageRestricted,
      ]) {
        testWidgets('draws no mark where the access is ${access.name}', (
          tester,
        ) async {
          answer(episode(), access);
          await openList(tester);

          expect(inRow(find.textContaining('¥')), findsNothing);
          expect(inRow(find.text('Free')), findsNothing);
        });
      }

      testWidgets('says where an episode sold on the website alone is sold', (
        tester,
      ) async {
        answer(
          episode(surface: EpisodePurchaseSurface.web),
          EpisodeAccess.locked,
        );
        await openList(tester);

        expect(
          inRow(find.byKey(ValueKey('episode-sold-on-web-$episodeId'))),
          findsOne,
        );
        expect(inRow(find.textContaining('¥')), findsNothing);
      });

      testWidgets('quotes what the store charges where it sells the episode', (
        tester,
      ) async {
        purchases.route = AppPurchaseRoute.store;
        answer(episode(), EpisodeAccess.locked);
        await openList(tester);

        expect(inRow(find.text(r'$4.99')), findsOne);
        expect(inRow(find.textContaining('¥')), findsNothing);
      });

      testWidgets('quotes a campaign beside the regular price until it ends', (
        tester,
      ) async {
        answer(
          episode(
            campaign: EpisodeCampaign(
              price: 300,
              endsAt: clock.now().add(const Duration(hours: 1)),
            ),
          ),
          EpisodeAccess.locked,
        );
        await openList(tester);

        expect(inRow(find.text('¥300')), findsOne);
        expect(inRow(find.textContaining('Sale until ')), findsOne);

        await tester.pump(const Duration(hours: 1));
        expect(inRow(find.text('¥300')), findsNothing);
        expect(inRow(find.text('¥500')), findsOne);
      });

      testWidgets('reads the list again once a free window closes', (
        tester,
      ) async {
        answer(
          episode(freeUntil: clock.now().add(const Duration(hours: 1))),
          EpisodeAccess.free,
        );
        await openList(tester);
        expect(inRow(find.textContaining('Free until ')), findsOne);

        answer(episode(), EpisodeAccess.locked);
        await tester.pump(const Duration(hours: 1));
        await pumpUntilFound(tester, inRow(find.text('¥500')));

        expect(inRow(find.textContaining('Free until ')), findsNothing);
      });

      testWidgets('drops the price of an episode bought before the return', (
        tester,
      ) async {
        answer(episode(), EpisodeAccess.locked);
        await openList(tester);
        await tester.tap(row);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );

        answer(episode(), EpisodeAccess.entitled);
        router.pop();
        await pumpUntilGone(tester, inRow(find.text('¥500')));

        expect(row, findsOne);
      });
    });
  }

  group('a finished episode', () {
    final finished = find.descendant(
      of: followRow,
      matching: find.text('Finished'),
    );

    testWidgets('is marked beside its price', (tester) async {
      answer(episode(), EpisodeAccess.locked, finished: true);
      await pumpApp(tester, AppRoutes.accountFollowUpdates);
      await pumpUntilFound(tester, finished);
      await pumpUntilFound(tester, find.text('¥500'));
    });

    testWidgets('is marked where the access is not stated', (tester) async {
      answer(episode(), EpisodeAccess.unknown, finished: true);
      await pumpApp(tester, AppRoutes.accountFollowUpdates);
      await pumpUntilFound(tester, finished);
    });

    testWidgets('is marked once its finish lands', (tester) async {
      answer(episode(price: 0), EpisodeAccess.free);
      await pumpApp(tester, AppRoutes.accountFollowUpdates);
      await pumpUntilFound(tester, followRow);
      expect(finished, findsNothing);

      answer(episode(price: 0), EpisodeAccess.free, finished: true);
      await catalog.markEpisodeAsRead(episodeId, episodeInternalId: episodeId);
      await pumpUntilFound(tester, finished);
    });
  });
}
