import 'package:clock/clock.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/offline_library.dart';
import 'package:publira/router.dart';
import 'package:publira/tenant/tenant_brand_controller.dart';
import 'package:publira/typography/autospaced_text.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_offline_library.dart';
import 'support/fake_tenant_brand.dart';
import 'support/pump_until.dart';

void main() {
  late GoRouter router;
  late FakeCatalogRepository catalog;
  late InMemoryOfflineLibrary offline;

  setUp(() {
    router = createAppRouter();
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
    );
    offline = InMemoryOfflineLibrary();
  });

  Future<void> pumpApp(WidgetTester tester) async {
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(),
        offline: offline,
        tenantBrand: TenantBrandController(
          tenantHost: 'localhost',
          repository: FakeTenantBrandRepository(),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  testWidgets('the series detail screen names the creators under the title', (
    tester,
  ) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureSeries.first.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(
      find.descendant(
        of: find.byKey(const ValueKey('series-creators')),
        matching: find.text(
          'Story Seed Author 001 / Art Seed Author 002 and Seed Author 003',
        ),
      ),
      findsOneWidget,
    );
  });

  testWidgets('the series detail screen keeps the credits in the order the '
      'API sent', (tester) async {
    // Art ahead of Story is the tenant's priority, and a role that comes back
    // after another is written again rather than gathered into the first.
    catalog.details = {
      fixtureSeries.first.id: SeriesDetail(
        series: SeriesItem(
          id: fixtureSeries.first.id,
          title: fixtureSeries.first.title,
          description: fixtureSeries.first.description,
          creators: const [
            SeriesCreator(id: 'A1', name: 'Seed Author 002', roleName: 'Art'),
            SeriesCreator(id: 'A2', name: 'Seed Author 001', roleName: 'Story'),
            SeriesCreator(id: 'A3', name: 'Seed Author 003', roleName: 'Art'),
          ],
        ),
        episodes: fixtureDetail(fixtureSeries.first).episodes,
      ),
    };
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureSeries.first.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(
      find.text(
        'Art Seed Author 002 / Story Seed Author 001 / Art Seed Author 003',
      ),
      findsOneWidget,
    );
  });

  testWidgets('a credit with no role is the name on its own', (tester) async {
    catalog.series = [
      SeriesItem(
        id: fixtureSeries.first.id,
        title: fixtureSeries.first.title,
        description: fixtureSeries.first.description,
        creators: const [
          SeriesCreator(id: 'A1', name: 'Seed Author 001'),
          SeriesCreator(id: 'A2', name: 'Seed Author 002', roleName: 'Art'),
        ],
      ),
    ];
    await pumpApp(tester);

    expect(find.text('Seed Author 001 / Art Seed Author 002'), findsOneWidget);
  });

  testWidgets('the series detail screen names the label of its series', (
    tester,
  ) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureSeries.first.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(
      find.descendant(
        of: find.byKey(const ValueKey('series-classification')),
        matching: find.text('Seed Label 01'),
      ),
      findsOneWidget,
    );
  });

  testWidgets('the series detail screen of an unlabelled series shows no '
      'label', (tester) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureSeries.last.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(find.byKey(const ValueKey('series-label')), findsNothing);
  });

  testWidgets('a series saved before the label id was kept names its label '
      'and leads nowhere', (tester) async {
    const series = SeriesItem(
      id: 'series-saved-label',
      title: 'Saved Before the Label Id',
      description: 'A copy read from this device.',
      episodeCount: 1,
      labelName: 'Seed Label 01',
    );
    catalog.details = {series.id: fixtureDetail(series)};
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(series.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    // The name stands as text: what would open the label screen is the id
    // this copy does not carry.
    expect(
      tester
          .widget<AutospacedText>(find.byKey(const ValueKey('series-label')))
          .data,
      'Seed Label 01',
    );
  });

  testWidgets('the series detail screen shows status, schedule, and genres', (
    tester,
  ) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureSeries.first.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(
      tester
          .widget<AutospacedText>(find.byKey(const ValueKey('series-status')))
          .data,
      'Ongoing',
    );
    expect(
      tester
          .widget<AutospacedText>(find.byKey(const ValueKey('series-schedule')))
          .data,
      'Updates on Monday and Thursday',
    );
    expect(
      find.byKey(const ValueKey('series-genre-SeedGENRAAA1')),
      findsOneWidget,
    );
    expect(find.text('Fantasy'), findsOneWidget);
    expect(find.byKey(const ValueKey('series-age-rating')), findsNothing);
  });

  testWidgets(
    'a series displays its derived rating only when readers reacted',
    (tester) async {
      const rated = SeriesItem(
        id: 'series-with-reactions',
        title: 'Rated series',
        description: '',
        ratingAverage: 3.25,
        ratingCount: 12,
      );
      catalog = FakeCatalogRepository(
        series: [rated],
        details: {rated.id: const SeriesDetail(series: rated, episodes: [])},
      );
      router = createAppRouter(
        initialLocation: AppRoutes.seriesDetailPath(rated.id),
      );

      await pumpApp(tester);
      await pumpUntilFound(tester, find.byKey(const ValueKey('series-rating')));

      expect(find.text('Rating: 3.3 · 12 readers'), findsOneWidget);
    },
  );

  testWidgets('a series uses the singular rating count for one reader', (
    tester,
  ) async {
    const rated = SeriesItem(
      id: 'series-with-one-reaction',
      title: 'Rated series',
      description: '',
      ratingAverage: 5,
      ratingCount: 1,
    );
    catalog = FakeCatalogRepository(
      series: [rated],
      details: {rated.id: const SeriesDetail(series: rated, episodes: [])},
    );
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(rated.id),
    );

    await pumpApp(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('series-rating')));

    expect(find.text('Rating: 5.0 · 1 reader'), findsOneWidget);
  });

  testWidgets('a series with a scheduled next episode says when it is out', (
    tester,
  ) async {
    final series = fixtureSeries.first;
    final detail = fixtureDetail(series);
    catalog.details = {
      series.id: SeriesDetail(
        series: detail.series,
        episodes: detail.episodes,
        nextEpisodeScheduledAt: DateTime(2026, 10, 11, 23, 59),
      ),
    };
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(series.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(
      find.descendant(
        of: find.byKey(const ValueKey('series-classification')),
        matching: find.text('Next episode on Sun, Oct 11 11:59\u202fPM'),
      ),
      findsOneWidget,
    );
  });

  testWidgets('a series with nothing scheduled says nothing of a next '
      'episode', (tester) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureSeries.first.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(find.byKey(const ValueKey('series-next-episode')), findsNothing);
  });

  testWidgets('a series credited to nobody shows no credit line', (
    tester,
  ) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureSeries.last.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(find.byKey(const ValueKey('series-creators')), findsNothing);
  });

  testWidgets('unknown series id shows not-found message', (tester) async {
    router = createAppRouter(initialLocation: '/series/does-not-exist');
    await pumpApp(tester);

    expect(find.textContaining('Series not found'), findsOneWidget);

    await tester.tap(find.text('Back to the catalog'));
    await pumpUntilFound(tester, find.text(fixtureSeries.first.title));

    expect(find.text(fixtureTenantBrand.name), findsOneWidget);
    expect(router.state.uri.path, AppRoutes.catalog);
  });

  testWidgets('series detail network error offers retry', (tester) async {
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      detailError: const CatalogFailure(CatalogFailureKind.network),
    );
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureSeries.first.id),
    );
    await pumpApp(tester);

    expect(find.byKey(const ValueKey('series-detail-error')), findsOneWidget);
    expect(
      find.textContaining('Could not connect to the server'),
      findsOneWidget,
    );

    catalog.detailError = null;
    await tester.tap(find.text('Retry'));
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(find.text(fixtureSeries.first.title), findsWidgets);
  });

  testWidgets('a saved episode is marked on the series detail screen', (
    tester,
  ) async {
    final series = fixtureSeries.first;
    final saved = fixtureDetail(series).episodes.first;
    await offline.writeEpisode(
      SavedEpisode(
        ownerId: '',
        checkedAt: clock.now(),
        detail: EpisodeDetail(
          episode: saved,
          seriesId: series.id,
          seriesTitle: series.title,
          access: EpisodeAccess.free,
          images: const [],
        ),
      ),
    );
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(series.id),
    );

    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-saved-offline'), skipOffstage: false),
    );

    expect(
      find.byKey(const ValueKey('episode-saved-offline'), skipOffstage: false),
      findsOneWidget,
    );
  });
}
