import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/router.dart';
import 'package:publira/settings/age_rating_confirmation.dart';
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

  setUp(() {
    router = createAppRouter();
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
    );
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    AgeRatingConfirmationController? ageRatingConfirmation,
  }) async {
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(),
        offline: InMemoryOfflineLibrary(),
        ageRatingConfirmation: ageRatingConfirmation,
        tenantBrand: TenantBrandController(
          tenantHost: 'localhost',
          repository: FakeTenantBrandRepository(),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  /// A label's list of [series], which keeps a rated series on screen before
  /// its rating is confirmed where the catalog leaves it out: the way a
  /// first-time reader reaches one.
  final labelPath = AppRoutes.labelDetailPath(fixturePublishedLabel.id);
  void openOnLabelOf(List<SeriesItem> series) {
    catalog = FakeCatalogRepository(
      series: series,
      details: {for (final item in series) item.id: fixtureDetail(item)},
      publishedLabels: {fixturePublishedLabel.id: fixturePublishedLabel},
      detailSeries: {fixturePublishedLabel.id: series},
    );
    router = createAppRouter(initialLocation: labelPath);
  }

  Finder tileOf(SeriesItem series) =>
      find.byKey(ValueKey('series-tile-${series.id}'));

  testWidgets('a rated series is not opened without the confirmation', (
    tester,
  ) async {
    catalog = FakeCatalogRepository(
      series: [fixtureRatedSeries],
      details: {fixtureRatedSeries.id: fixtureDetail(fixtureRatedSeries)},
    );
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureRatedSeries.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));

    expect(find.text('Episodes', skipOffstage: false), findsNothing);
    expect(find.text(fixtureRatedSeries.description), findsNothing);
    expect(find.text('“After Dark” is rated R15'), findsOneWidget);
  });

  testWidgets('cancelling the rating confirmation leaves the series unopened', (
    tester,
  ) async {
    openOnLabelOf([fixtureRatedSeries]);
    await pumpApp(tester);
    await pumpUntilFound(tester, tileOf(fixtureRatedSeries));
    await tester.tap(tileOf(fixtureRatedSeries));
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));

    await tester.tap(find.byKey(const ValueKey('age-rating-cancel')));
    await pumpUntilRouteSettled(tester, tileOf(fixtureRatedSeries));

    expect(find.text('Episodes', skipOffstage: false), findsNothing);
    expect(router.state.uri.path, labelPath);
  });

  testWidgets('confirming the rating opens the series and is remembered', (
    tester,
  ) async {
    openOnLabelOf([fixtureRatedSeries]);
    await pumpApp(tester);
    await pumpUntilFound(tester, tileOf(fixtureRatedSeries));
    await tester.tap(tileOf(fixtureRatedSeries));
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));

    await tester.tap(find.byKey(const ValueKey('age-rating-confirm')));
    await pumpUntilRouteSettled(
      tester,
      find.text('Episodes', skipOffstage: false),
    );

    // The synopsis sits under the reading action, below the fold here.
    expect(
      find.descendant(
        of: find.byKey(const ValueKey('series-detail-body')),
        matching: find.text(
          fixtureRatedSeries.description,
          skipOffstage: false,
        ),
        skipOffstage: false,
      ),
      findsOneWidget,
    );
    expect(
      tester
          .widget<AutospacedText>(
            find.byKey(const ValueKey('series-age-rating')),
          )
          .data,
      'R15',
    );

    await tester.pageBack();
    await pumpUntilRouteSettled(tester, tileOf(fixtureRatedSeries));
    await tester.tap(tileOf(fixtureRatedSeries));
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(find.byKey(const ValueKey('age-rating-gate')), findsNothing);
  });

  testWidgets('an R15 confirmation does not open an R18 series', (
    tester,
  ) async {
    openOnLabelOf([fixtureRatedSeries, fixtureR18Series]);
    await pumpApp(tester);
    await pumpUntilFound(tester, tileOf(fixtureRatedSeries));
    await tester.tap(tileOf(fixtureRatedSeries));
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));
    await tester.tap(find.byKey(const ValueKey('age-rating-confirm')));
    await pumpUntilRouteSettled(
      tester,
      find.text('Episodes', skipOffstage: false),
    );

    await tester.pageBack();
    await pumpUntilRouteSettled(tester, tileOf(fixtureR18Series));
    await tester.tap(tileOf(fixtureR18Series));
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));

    expect(find.text('“Midnight” is rated R18'), findsOneWidget);
    expect(find.text('Episodes', skipOffstage: false), findsNothing);
  });

  testWidgets('an unrecognized rating is not opened as R15', (tester) async {
    catalog = FakeCatalogRepository(
      series: [fixtureUnknownRatedSeries],
      details: {
        fixtureUnknownRatedSeries.id: fixtureDetail(fixtureUnknownRatedSeries),
      },
    );
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureUnknownRatedSeries.id),
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));

    expect(find.text('“Uncharted” has an age rating'), findsOneWidget);
    expect(find.text('I am allowed to open this series'), findsOneWidget);
    expect(find.text('“Uncharted” is rated R15'), findsNothing);
    expect(find.text('Episodes', skipOffstage: false), findsNothing);

    await tester.tap(find.byKey(const ValueKey('age-rating-confirm')));
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));
  });

  testWidgets('a failed confirmation write still opens the series', (
    tester,
  ) async {
    catalog = FakeCatalogRepository(
      series: [fixtureRatedSeries],
      details: {fixtureRatedSeries.id: fixtureDetail(fixtureRatedSeries)},
    );
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureRatedSeries.id),
    );
    await pumpApp(
      tester,
      ageRatingConfirmation: AgeRatingConfirmationController(
        store: MemoryAgeRatingConfirmationStore(
          writeError: Exception('disk full'),
        ),
      ),
    );
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));

    await tester.tap(find.byKey(const ValueKey('age-rating-confirm')));
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));

    expect(find.byKey(const ValueKey('age-rating-gate')), findsNothing);
  });

  testWidgets('a store that cannot be read prompts instead of spinning', (
    tester,
  ) async {
    catalog = FakeCatalogRepository(
      series: [fixtureRatedSeries],
      details: {fixtureRatedSeries.id: fixtureDetail(fixtureRatedSeries)},
    );
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(fixtureRatedSeries.id),
    );
    await pumpApp(
      tester,
      ageRatingConfirmation: AgeRatingConfirmationController(
        store: MemoryAgeRatingConfirmationStore(
          readError: UnimplementedError('no application support directory'),
        ),
      ),
    );
    await pumpUntilFound(tester, find.byKey(const ValueKey('age-rating-gate')));

    expect(find.byKey(const ValueKey('age-rating-gate-loading')), findsNothing);
    expect(find.text('“After Dark” is rated R15'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('age-rating-confirm')));
    await pumpUntilFound(tester, find.text('Episodes', skipOffstage: false));
  });
}
