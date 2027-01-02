import 'package:clock/clock.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_links.dart';
import 'support/fake_purchase.dart';
import 'support/pump_until.dart';

void main() {
  final series = fixtureSeries.first;
  final seriesPath = AppRoutes.seriesDetailPath(series.id);

  /// The fixture series' last episode, the one that costs something.
  final paidEpisodeId = '${series.id}-ep-${series.episodeCount}';

  final row = find.ancestor(
    of: find.byKey(ValueKey('episode-cover-$paidEpisodeId')),
    matching: find.byType(ListTile),
  );
  final owned = find.byKey(const ValueKey('episode-owned'));
  final creator = find.byKey(const ValueKey('episode-creator-access'));
  final ticket = find.byKey(const ValueKey('episode-ticket-access'));
  final badge = find.byKey(ValueKey('episode-free-until-$paidEpisodeId'));
  final campaignNote = find.byKey(ValueKey('episode-campaign-$paidEpisodeId'));
  final buy = find.byKey(ValueKey('episode-buy-$paidEpisodeId'));

  late FakeCatalogRepository catalog;
  late FakePurchaseRepository purchases;
  late FakeIncomingLinks incoming;

  setUp(() {
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(access: EpisodeAccess.locked),
    );
    purchases = FakePurchaseRepository(
      access: {paidEpisodeId: EpisodeAccess.entitled},
    );
    incoming = FakeIncomingLinks();
    addTearDown(incoming.close);
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    AuthSession? session = fakeSession,
  }) async {
    // Tall enough that the paid episode's row is on screen without scrolling.
    tester.view
      ..physicalSize = const Size(400, 2400)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(initialLocation: seriesPath),
        catalog: catalog,
        auth: fakeAuthController(session: session),
        purchases: purchases,
        checkoutLauncher: FakeCheckoutLauncher(),
        site: const PublicSite(host: 'localhost'),
        incomingLinks: incoming,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  void own() => purchases
    ..owned = {fixtureInternalId(paidEpisodeId)}
    ..sources = {paidEpisodeId: EpisodeEntitlementSource.purchase};

  Finder inRow(Finder matching) => find.descendant(of: row, matching: matching);

  testWidgets('a bought episode says it is purchased in place of its price', (
    tester,
  ) async {
    own();
    await pumpApp(tester);
    await pumpUntilFound(tester, inRow(owned));

    expect(find.text('Purchased'), findsOneWidget);
    expect(find.text('¥500'), findsNothing);
    expect(buy, findsNothing);
  });

  testWidgets('a bought episode says so beside an open free window', (
    tester,
  ) async {
    final detail = catalog.details[series.id]!;
    catalog.details[series.id] = SeriesDetail(
      series: detail.series,
      episodes: [
        for (final episode in detail.episodes)
          episode.id == paidEpisodeId
              ? EpisodeItem(
                  id: episode.id,
                  internalId: episode.internalId,
                  title: episode.title,
                  orderIndex: episode.orderIndex,
                  price: episode.price,
                  freeUntil: clock.now().add(const Duration(days: 3)),
                )
              : episode,
      ],
    );
    // The window is what the API answers the episode as open by, so it names
    // no source while the window lasts.
    purchases
      ..access = {paidEpisodeId: EpisodeAccess.free}
      ..owned = {fixtureInternalId(paidEpisodeId)};
    await pumpApp(tester);
    await pumpUntilFound(tester, inRow(owned));

    expect(badge, findsOneWidget);
    expect(owned, findsOneWidget);
    expect(find.text('¥500'), findsNothing);
  });

  testWidgets('a bought episode quotes no campaign', (tester) async {
    catalog.details = fixtureDetails(
      campaign: EpisodeCampaign(
        price: 300,
        endsAt: clock.now().add(const Duration(days: 3)),
      ),
    );
    own();
    await pumpApp(tester);
    await pumpUntilFound(tester, inRow(owned));

    expect(campaignNote, findsNothing);
    expect(find.text('¥300'), findsNothing);
  });

  testWidgets('a bought episode says so over the sale on the website', (
    tester,
  ) async {
    catalog.details = fixtureDetails(paidSurface: EpisodePurchaseSurface.web);
    own();
    await pumpApp(tester);
    await pumpUntilFound(tester, inRow(owned));

    expect(find.byKey(const ValueKey('episode-sold-on-web')), findsNothing);
  });

  testWidgets('owning the episode is said before the credit that opens it', (
    tester,
  ) async {
    own();
    purchases.sources = {paidEpisodeId: EpisodeEntitlementSource.creator};
    await pumpApp(tester);
    await pumpUntilFound(tester, inRow(owned));

    expect(creator, findsNothing);
  });

  testWidgets('an episode that credits the reader says so in place of its '
      'price', (tester) async {
    purchases.sources = {paidEpisodeId: EpisodeEntitlementSource.creator};
    await pumpApp(tester);
    await pumpUntilFound(tester, inRow(creator));

    expect(find.text('Open to you as its author'), findsOneWidget);
    expect(find.text('¥500'), findsNothing);
  });

  testWidgets('an episode a ticket has open says so beside its price', (
    tester,
  ) async {
    purchases.sources = {paidEpisodeId: EpisodeEntitlementSource.accessTicket};
    await pumpApp(tester);
    await pumpUntilFound(tester, inRow(ticket));

    expect(find.text('Open with a ticket'), findsOneWidget);
    expect(inRow(find.text('¥500')), findsOneWidget);
    expect(buy, findsNothing);
  });

  testWidgets('a rented episode keeps its price', (tester) async {
    purchases.sources = {paidEpisodeId: EpisodeEntitlementSource.purchase};
    await pumpApp(tester);
    await pumpUntilFound(tester, inRow(find.text('¥500')));

    expect(owned, findsNothing);
  });

  for (final session in [null, fakeSession]) {
    testWidgets('${session == null ? 'a guest' : 'a reader'} who holds nothing '
        'is offered the episode', (tester) async {
      purchases.access = {paidEpisodeId: EpisodeAccess.locked};
      await pumpApp(tester, session: session);
      await pumpUntilFound(tester, buy);

      for (final mark in [owned, creator, ticket]) {
        expect(mark, findsNothing);
      }
    });
  }

  testWidgets('a read of what the reader holds that fails leaves the price', (
    tester,
  ) async {
    own();
    purchases.accessFailure = const PurchaseFailure(
      PurchaseFailureKind.network,
      message: 'unreachable',
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, inRow(find.text('¥500')));

    expect(owned, findsNothing);
  });
}
