import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/router.dart';
import 'package:publira/tenant/tenant_brand_controller.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_offline_library.dart';
import 'support/fake_tenant_brand.dart';
import 'support/pump_until.dart';

void main() {
  late GoRouter router;
  late FakeCatalogRepository catalog;

  setUp(() {
    router = createAppRouter();
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
    );
  });

  Future<void> pumpApp(WidgetTester tester, {AuthSession? session}) async {
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(session: session),
        offline: InMemoryOfflineLibrary(),
        tenantBrand: TenantBrandController(
          tenantHost: 'localhost',
          repository: FakeTenantBrandRepository(),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  testWidgets('catalog shows series titles from the repository', (
    tester,
  ) async {
    await pumpApp(tester);

    expect(find.text(fixtureTenantBrand.name), findsOneWidget);
    for (final series in fixtureSeries) {
      expect(find.text(series.title), findsOneWidget);
    }
  });

  testWidgets('tapping a series opens its detail screen', (tester) async {
    await pumpApp(tester);

    final first = fixtureSeries.first;
    await tester.tap(
      find.descendant(
        of: find.byKey(ValueKey('series-tile-${first.id}')),
        matching: find.text(first.title),
      ),
    );
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(find.text(first.title), findsWidgets);
    expect(find.text(first.description, skipOffstage: false), findsWidgets);
    expect(find.text('${first.episodeCount} episodes'), findsOneWidget);
    expect(find.text('Episodes', skipOffstage: false), findsOneWidget);
    expect(find.text('${first.title} #1', skipOffstage: false), findsOneWidget);
    expect(router.state.uri.path, AppRoutes.seriesDetailPath(first.id));
  });

  testWidgets('back from detail returns to catalog', (tester) async {
    await pumpApp(tester);

    final first = fixtureSeries.first;
    await tester.tap(
      find.descendant(
        of: find.byKey(ValueKey('series-tile-${first.id}')),
        matching: find.text(first.title),
      ),
    );
    await pumpUntilRouteSettled(
      tester,
      find.text('Episodes', skipOffstage: false),
    );

    await tester.pageBack();
    await pumpUntilRouteSettled(tester, find.text(fixtureTenantBrand.name));

    expect(find.text(fixtureTenantBrand.name), findsOneWidget);
    expect(find.byKey(ValueKey('series-tile-${first.id}')), findsOneWidget);
    expect(router.state.uri.path, AppRoutes.catalog);
  });

  testWidgets('unknown route shows not-found screen', (tester) async {
    router = createAppRouter(initialLocation: '/no-such-page');
    await pumpApp(tester);

    expect(find.text('Page not found'), findsOneWidget);
    expect(find.textContaining('does not exist'), findsOneWidget);

    await tester.tap(find.text('Back to the catalog'));
    await pumpUntilFound(tester, find.text(fixtureSeries.first.title));

    expect(find.text(fixtureTenantBrand.name), findsOneWidget);
    expect(router.state.uri.path, AppRoutes.catalog);
  });

  testWidgets('empty catalog shows an empty-state message', (tester) async {
    catalog = FakeCatalogRepository();
    await pumpApp(tester);

    expect(find.byKey(const ValueKey('catalog-empty')), findsOneWidget);
    expect(find.text('No series have been published yet.'), findsOneWidget);
    expect(find.byType(ListTile), findsNothing);
  });

  testWidgets('catalog network error offers retry', (tester) async {
    catalog = FakeCatalogRepository(
      listError: const CatalogFailure(CatalogFailureKind.network),
    );
    await pumpApp(tester);

    expect(find.byKey(const ValueKey('catalog-error')), findsOneWidget);
    expect(
      find.textContaining('Could not connect to the server'),
      findsOneWidget,
    );

    catalog
      ..listError = null
      ..series = fixtureSeries
      ..details = fixtureDetails();
    await tester.tap(find.byKey(const ValueKey('catalog-retry')));
    await pumpUntilFound(tester, find.text(fixtureSeries.first.title));

    expect(find.text(fixtureSeries.first.title), findsOneWidget);
  });

  testWidgets('a rate-limited catalog read holds its retry until '
      'Retry-After has passed', (tester) async {
    catalog = FakeCatalogRepository(
      listError: const CatalogFailure(
        CatalogFailureKind.rateLimited,
        retryAfter: Duration(seconds: 30),
      ),
    );
    await pumpApp(tester);

    expect(find.byKey(const ValueKey('catalog-error')), findsOneWidget);
    expect(
      find.text(
        'Too many requests in a short time. '
        'Please wait a moment and try again.',
      ),
      findsOneWidget,
    );
    final reads = catalog.seriesTokens.length;
    catalog
      ..listError = null
      ..series = fixtureSeries
      ..details = fixtureDetails();

    await tester.tap(find.byKey(const ValueKey('catalog-retry')));
    await tester.pump(const Duration(seconds: 29));
    expect(
      tester
          .widget<FilledButton>(find.byKey(const ValueKey('catalog-retry')))
          .onPressed,
      isNull,
    );
    expect(catalog.seriesTokens, hasLength(reads));

    await tester.pump(const Duration(seconds: 1));
    await tester.tap(find.byKey(const ValueKey('catalog-retry')));
    await pumpUntilFound(tester, find.text(fixtureSeries.first.title));

    expect(catalog.seriesTokens, hasLength(reads + 1));
  });

  testWidgets('the continue-reading row offers what the reader was reading', (
    tester,
  ) async {
    catalog.recentSeries = fixtureRecentSeries();
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('continue-reading')),
    );

    expect(find.text('Continue reading'), findsOneWidget);
    expect(find.text('${fixtureSeries.first.title} #1'), findsOneWidget);
    expect(catalog.recentSeriesLimits, isNotEmpty);
  });

  testWidgets('tapping an offer opens the episode it points at', (
    tester,
  ) async {
    final series = fixtureSeries.first;
    catalog
      ..recentSeries = fixtureRecentSeries()
      ..episodes = fixtureEpisodes();
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(
      tester,
      find.byKey(ValueKey('continue-reading-${series.id}')),
    );

    await tester.tap(find.byKey(ValueKey('continue-reading-${series.id}')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    expect(
      router.state.uri.path,
      AppRoutes.episodeViewerPath(series.id, '${series.id}-ep-1'),
    );
    await pumpUntilNoPendingFrameCallbacks(tester);
  });

  testWidgets(
    'the continue-reading row follows what the reader read once it is '
    'on screen again',
    (tester) async {
      final series = fixtureSeries.first;
      final episode = fixtureDetails()[series.id]!.episodes.first;
      catalog
        ..recentSeries = fixtureRecentSeries()
        ..episodes = fixtureEpisodes();
      await pumpApp(tester, session: fakeSession);
      final card = find.byKey(ValueKey('continue-reading-${series.id}'));
      await pumpUntilFound(tester, card);
      await tester.tap(card);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('episode-page-view')),
      );
      final reads = catalog.recentSeriesLimits.length;

      for (final page in [1, 2]) {
        await catalog.saveReadingPosition(
          series.id,
          episode.id,
          page,
          episodeInternalId: episode.internalId,
        );
      }
      await tester.pump();
      expect(catalog.recentSeriesLimits, hasLength(reads));

      catalog.recentSeries = [];
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(card, findsNothing);
      expect(catalog.recentSeriesLimits, hasLength(reads + 1));
    },
  );

  testWidgets('the continue-reading row keeps its cards when it cannot be read '
      'again', (tester) async {
    final series = fixtureSeries.first;
    catalog.recentSeries = fixtureRecentSeries();
    await pumpApp(tester, session: fakeSession);
    final card = find.byKey(ValueKey('continue-reading-${series.id}'));
    await pumpUntilFound(tester, card);

    catalog.recentSeriesError = const CatalogFailure(
      CatalogFailureKind.network,
    );
    await catalog.saveReadingPosition(
      series.id,
      'episode',
      1,
      episodeInternalId: 'internal-episode',
    );
    await tester.pumpAndSettle();

    expect(card, findsOne);
  });

  testWidgets('a signed-out reader is offered no continue-reading row', (
    tester,
  ) async {
    catalog.recentSeries = fixtureRecentSeries();
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(ValueKey('series-tile-${fixtureSeries.first.id}')),
    );

    expect(find.byKey(const ValueKey('continue-reading')), findsNothing);
  });

  testWidgets('a row the API could not answer leaves the catalog alone', (
    tester,
  ) async {
    catalog
      ..recentSeries = fixtureRecentSeries()
      ..recentSeriesError = const CatalogFailure(CatalogFailureKind.network);
    await pumpApp(tester, session: fakeSession);
    await pumpUntilFound(
      tester,
      find.byKey(ValueKey('series-tile-${fixtureSeries.first.id}')),
    );

    expect(
      find.byKey(const ValueKey('continue-reading-error')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('catalog-error')), findsNothing);
  });

  testWidgets('a catalog with nothing saved says the device is offline', (
    tester,
  ) async {
    catalog = FakeCatalogRepository(
      listError: const CatalogFailure(CatalogFailureKind.notSaved),
    );
    await pumpApp(tester);

    expect(find.byKey(const ValueKey('catalog-error')), findsOneWidget);
    expect(find.textContaining('You are offline'), findsOneWidget);
  });
}
