import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/router.dart';
import 'package:publira/settings/age_rating_confirmation.dart';
import 'package:publira/typography/autospaced_text.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_offline_library.dart';
import 'support/pump_until.dart';

/// Long enough for the search field to stand still, which starts the search.
const pastDebounce = Duration(milliseconds: 400);

void main() {
  final allAges = fixtureSeries.first;
  const r18 = fixtureR18Series;
  const r15 = fixtureRatedSeries;

  late FakeCatalogRepository catalog;
  late AgeRatingConfirmationController confirmation;

  setUp(() {
    catalog = FakeCatalogRepository(
      series: [allAges, r15, r18],
      newestSeries: [allAges, r15, r18],
      searchResults: [allAges, r18],
      details: fixtureDetails(),
      publishedLabels: const {'SeedLABLAAA1': fixturePublishedLabel},
      detailSeries: {
        'SeedLABLAAA1': [allAges, r18],
      },
    );
    confirmation = AgeRatingConfirmationController(
      store: MemoryAgeRatingConfirmationStore(),
    );
  });

  tearDown(() {
    confirmation.dispose();
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String location = AppRoutes.catalog,
    AuthSession? session,
  }) async {
    tester.view
      ..physicalSize = const Size(800, 2400)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(initialLocation: location),
        catalog: catalog,
        auth: fakeAuthController(session: session),
        offline: InMemoryOfflineLibrary(),
        ageRatingConfirmation: confirmation,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  Finder tileOf(SeriesItem series) =>
      find.byKey(ValueKey('series-tile-${series.id}'), skipOffstage: false);

  Finder newArrivalOf(SeriesItem series) => find.byKey(
    ValueKey('catalog-new-arrivals-${series.id}'),
    skipOffstage: false,
  );

  String badgeText(WidgetTester tester, Finder badge) => tester
      .widget<AutospacedText>(
        find.descendant(
          of: badge,
          matching: find.byType(AutospacedText),
          skipOffstage: false,
        ),
      )
      .data!;

  /// Confirms [rating] the way the gate's button does, and lets the lists
  /// that depend on the confirmation build again.
  Future<void> confirm(WidgetTester tester, SeriesAgeRating rating) async {
    await confirmation.confirm(rating);
    await tester.pump();
  }

  group('the catalog', () {
    testWidgets(
      'an R18 series is absent from the list and the shelf until it is '
      'confirmed',
      (tester) async {
        await pumpApp(tester);
        await pumpUntilFound(tester, tileOf(allAges));
        await pumpUntilFound(tester, newArrivalOf(allAges));

        expect(tileOf(r18), findsNothing);
        expect(newArrivalOf(r18), findsNothing);

        await confirm(tester, SeriesAgeRating.r18);

        expect(tileOf(r18), findsOneWidget);
        expect(newArrivalOf(r18), findsOneWidget);
      },
    );

    testWidgets('an R15 confirmation brings back R15 but not R18', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, tileOf(allAges));
      expect(tileOf(r15), findsNothing);

      await confirm(tester, SeriesAgeRating.r15);

      expect(tileOf(r15), findsOneWidget);
      expect(newArrivalOf(r15), findsOneWidget);
      expect(tileOf(r18), findsNothing);
      expect(newArrivalOf(r18), findsNothing);
    });

    testWidgets('a rated row and a rated card carry the rating as a badge', (
      tester,
    ) async {
      await pumpApp(tester);
      await pumpUntilFound(tester, tileOf(allAges));
      await confirm(tester, SeriesAgeRating.r18);

      final tileBadge = find.byKey(
        ValueKey('series-tile-age-rating-${r18.id}'),
        skipOffstage: false,
      );
      final cardBadge = find.byKey(
        ValueKey('series-card-age-rating-${r18.id}'),
        skipOffstage: false,
      );
      expect(badgeText(tester, tileBadge), 'R18');
      expect(badgeText(tester, cardBadge), 'R18');
      expect(
        badgeText(
          tester,
          find.byKey(
            ValueKey('series-tile-age-rating-${r15.id}'),
            skipOffstage: false,
          ),
        ),
        'R15',
      );
      expect(
        find.byKey(
          ValueKey('series-tile-age-rating-${allAges.id}'),
          skipOffstage: false,
        ),
        findsNothing,
      );
      expect(
        find.byKey(
          ValueKey('series-card-age-rating-${allAges.id}'),
          skipOffstage: false,
        ),
        findsNothing,
      );
    });
  });

  group('search', () {
    Future<void> search(WidgetTester tester, String keyword) async {
      await tester.enterText(
        find.byKey(const ValueKey('search-field')),
        keyword,
      );
      await tester.pump(pastDebounce);
    }

    final notice = find.byKey(
      const ValueKey('search-series-age-rated-hidden'),
      skipOffstage: false,
    );

    testWidgets('a rated result is absent until it is confirmed, and the '
        'results say one was hidden', (tester) async {
      await pumpApp(tester, location: AppRoutes.search);
      await search(tester, 'series');
      await pumpUntilFound(tester, tileOf(allAges));

      expect(tileOf(r18), findsNothing);
      expect(notice, findsOneWidget);
      expect(
        find.text('Some results stay hidden until you confirm your age.'),
        findsOneWidget,
      );

      await tester.tap(find.byKey(const ValueKey('search-show-series')));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('search-series-results')),
      );

      expect(tileOf(r18), findsNothing);
      expect(notice, findsOneWidget);

      await confirm(tester, SeriesAgeRating.r18);

      expect(tileOf(r18), findsOneWidget);
      expect(notice, findsNothing);
    });

    testWidgets('a keyword whose every match is rated says they were hidden '
        'rather than that nothing matched', (tester) async {
      catalog.searchResults = [r18];
      await pumpApp(tester, location: AppRoutes.search);
      await search(tester, 'midnight');
      await pumpUntilFound(tester, notice);

      expect(
        find.byKey(const ValueKey('search-series-empty'), skipOffstage: false),
        findsNothing,
      );

      await tester.tap(find.byKey(const ValueKey('search-show-series')));
      await pumpUntilFound(tester, notice);

      expect(
        find.byKey(const ValueKey('search-series-empty'), skipOffstage: false),
        findsNothing,
      );
    });

    testWidgets('results with nothing rated say nothing was hidden', (
      tester,
    ) async {
      catalog.searchResults = [allAges];
      await pumpApp(tester, location: AppRoutes.search);
      await search(tester, 'series');
      await pumpUntilFound(tester, tileOf(allAges));

      expect(notice, findsNothing);
    });
  });

  testWidgets('recommendations that are all rated do not read as a catalog '
      'with nothing in it', (tester) async {
    catalog.recommendedSeries = [r18];
    await pumpApp(tester, location: AppRoutes.recommendedPath);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('recommended-results')),
    );

    expect(tileOf(r18), findsNothing);
    expect(find.byKey(const ValueKey('recommended-empty')), findsNothing);

    await confirm(tester, SeriesAgeRating.r18);

    expect(tileOf(r18), findsOneWidget);
  });

  testWidgets('a label keeps a rated series under its badge, without the '
      'synopsis until it is confirmed', (tester) async {
    await pumpApp(
      tester,
      location: AppRoutes.labelDetailPath(fixturePublishedLabel.id),
    );
    await pumpUntilFound(tester, tileOf(r18));

    final synopsis = find.descendant(
      of: tileOf(r18),
      matching: find.text(r18.description, skipOffstage: false),
      skipOffstage: false,
    );
    expect(synopsis, findsNothing);
    expect(
      badgeText(
        tester,
        find.byKey(
          ValueKey('series-tile-age-rating-${r18.id}'),
          skipOffstage: false,
        ),
      ),
      'R18',
    );

    await confirm(tester, SeriesAgeRating.r18);

    expect(synopsis, findsOneWidget);
  });

  group('the reader\'s own lists', () {
    EpisodeItem episodeOf(SeriesItem series) => EpisodeItem(
      id: '${series.id}-ep-1',
      title: 'Episode 1',
      orderIndex: 1,
      price: 0,
    );

    testWidgets('reading history leaves out a rated series until it is '
        'confirmed', (tester) async {
      catalog.episodeReads = [
        for (final series in [allAges, r18])
          EpisodeReadItem(
            series: series,
            episode: episodeOf(series),
            readAt: DateTime.utc(2026, 9, 1, 12),
          ),
      ];
      Finder row(SeriesItem series) => find.byKey(
        ValueKey('reading-history-row-${series.id}-ep-1'),
        skipOffstage: false,
      );
      await pumpApp(
        tester,
        location: AppRoutes.accountReadingHistory,
        session: fakeSession,
      );
      await pumpUntilFound(tester, row(allAges));

      expect(row(r18), findsNothing);

      await confirm(tester, SeriesAgeRating.r18);

      expect(row(r18), findsOneWidget);
    });

    testWidgets('follow updates leave out a rated series until it is '
        'confirmed', (tester) async {
      catalog.followUpdates = [
        for (final series in [allAges, r18])
          FollowUpdateItem(
            series: series,
            episode: episodeOf(series),
            publishedAt: DateTime.utc(2026, 9, 1, 12),
          ),
      ];
      Finder row(SeriesItem series) => find.byKey(
        ValueKey('follow-updates-row-${series.id}-ep-1'),
        skipOffstage: false,
      );
      await pumpApp(
        tester,
        location: AppRoutes.accountFollowUpdates,
        session: fakeSession,
      );
      await pumpUntilFound(tester, row(allAges));

      expect(row(r18), findsNothing);

      await confirm(tester, SeriesAgeRating.r18);

      expect(row(r18), findsOneWidget);
    });
  });
}
