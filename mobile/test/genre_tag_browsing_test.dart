import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/models/series_classification.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_offline_library.dart';
import 'support/pump_until.dart';

const fantasy = PublishedGenre(
  id: 'SeedGENRAAA1',
  name: 'Fantasy',
  seriesCount: 2,
);
const romance = PublishedGenre(
  id: 'SeedGENRAAA2',
  name: 'Romance',
  seriesCount: 0,
);
const timeTravel = PublishedTag(
  slug: 'time-travel',
  name: 'Time travel',
  seriesCount: 1,
);

/// A series on a genre's tile, with a portrait cover of its own.
GenreFeaturedSeries featuredWithCover(String id) => GenreFeaturedSeries(
  id: id,
  eyeCatchVariants: [
    EyeCatchVariant(
      variantType: 'portrait',
      url: Uri.parse('http://images.test/images/series/$id/portrait/400'),
      width: 400,
      height: 533,
    ),
  ],
);

/// An eye-catch the console uploaded for the genre [id], cut both ways.
List<EyeCatchVariant> genreEyeCatch(String id) => [
  for (final (type, height) in [('portrait', 800), ('landscape', 338)])
    EyeCatchVariant(
      variantType: type,
      url: Uri.parse('http://images.test/images/genres/$id/$type/600'),
      width: 600,
      height: height,
    ),
];

/// [genre] carrying [featured] on its tile, and [eyeCatch] where it has one.
PublishedGenre genreWith(
  PublishedGenre genre,
  List<GenreFeaturedSeries> featured, {
  List<EyeCatchVariant> eyeCatch = const [],
}) => PublishedGenre(
  id: genre.id,
  name: genre.name,
  seriesCount: genre.seriesCount,
  featuredSeries: featured,
  eyeCatchVariants: eyeCatch,
  imageRequestHeaders: fixtureImageHeaders,
);

/// The [NetworkImage] behind [finder], unwrapping the decode bound the cover
/// puts around it.
NetworkImage requestOf(WidgetTester tester, Finder finder) {
  final image = tester.widget<Image>(finder).image;
  final provider = image is ResizeImage ? image.imageProvider : image;
  return provider as NetworkImage;
}

/// A series wearing both a genre and a tag, the way the series screen offers
/// a way into each.
const taggedSeries = SeriesItem(
  id: 'series-tagged',
  title: 'Clockwork Garden',
  description: 'A garden that keeps its own time.',
  episodeCount: 2,
  status: SeriesStatus.completed,
  genres: [SeriesGenre(id: 'SeedGENRAAA1', name: 'Fantasy')],
  tags: [SeriesTag(slug: 'time-travel', name: 'Time travel')],
);

/// The fantasy genre's week, ranked within the genre. The positions run 1 and
/// 3 because they are a snapshot's own.
final fantasyChart = [
  const RankedSeriesItem(rank: 1, series: taggedSeries),
  RankedSeriesItem(rank: 3, series: fixtureSeries.first),
];

void main() {
  late GoRouter router;
  late FakeCatalogRepository catalog;

  setUp(() {
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: {
        ...fixtureDetails(),
        taggedSeries.id: fixtureDetail(taggedSeries),
      },
      genres: const [fantasy, romance],
      tags: const [timeTravel],
      detailSeries: {
        fantasy.id: [fixtureSeries.first, taggedSeries],
        timeTravel.slug: [taggedSeries],
      },
    );
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String location = AppRoutes.catalog,
  }) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    router = createAppRouter(initialLocation: location);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(),
        offline: InMemoryOfflineLibrary(),
      ),
    );
    await tester.pump();
  }

  Finder tileOf(String seriesId) =>
      find.byKey(ValueKey('series-tile-$seriesId'));

  /// The genres a chart was read for, leaving out the tenant-wide reads of
  /// the catalog the genre screen is pushed over.
  List<String> genreChartReads() => [
    for (final genre in catalog.rankedSeriesGenres)
      if (genre.isNotEmpty) genre,
  ];

  Finder rankedCardOf(String seriesId) =>
      find.byKey(ValueKey('genre-ranking-$seriesId'));

  Finder genreTileOf(String genreId) =>
      find.byKey(ValueKey('genre-tile-$genreId'));

  Finder inGenreTile(String genreId, Finder matching) =>
      find.descendant(of: genreTileOf(genreId), matching: matching);

  Finder coverOf(String seriesId) =>
      find.byKey(ValueKey('series-cover-$seriesId'));

  Finder genreCoverOf(String genreId) =>
      find.byKey(ValueKey('genre-cover-$genreId'));

  group('the catalog', () {
    testWidgets('offers the genres, each opening its series', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('catalog-genres')),
      );

      expect(find.text('Browse by genre'), findsOneWidget);
      await tester.tap(find.byKey(ValueKey('genre-chip-${romance.id}')));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('genre-body')),
      );

      expect(router.state.uri.path, AppRoutes.genreDetailPath(romance.id));
      expect(find.byKey(const ValueKey('genre-series-empty')), findsOneWidget);
    });

    testWidgets('leads to the list of every genre', (tester) async {
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('catalog-genres')),
      );

      await tester.tap(find.byKey(const ValueKey('catalog-genres-all')));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('genres-body')),
      );

      expect(router.state.uri.path, AppRoutes.genresPath);
      expect(genreTileOf(fantasy.id), findsOneWidget);
      expect(genreTileOf(romance.id), findsOneWidget);
    });

    testWidgets('shows no genre row for a tenant that curates none', (
      tester,
    ) async {
      catalog.genres = const [];
      await pumpApp(tester);
      await pumpUntilFound(tester, tileOf(fixtureSeries.first.id));

      expect(find.byKey(const ValueKey('catalog-genres')), findsNothing);
      expect(find.text('Browse by genre'), findsNothing);
    });

    testWidgets('offers a retry where the genres could not be read', (
      tester,
    ) async {
      catalog.genresError = const CatalogFailure(CatalogFailureKind.unexpected);
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('catalog-genres-retry')),
      );
      expect(
        find.text('Could not show the genres. Try again.'),
        findsOneWidget,
      );
      expect(tileOf(fixtureSeries.first.id), findsOneWidget);

      catalog.genresError = null;
      await tester.tap(find.byKey(const ValueKey('catalog-genres-retry')));

      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('catalog-genres')),
      );
    });
  });

  group('the list of genres', () {
    testWidgets('says so when the tenant curates none', (tester) async {
      catalog.genres = const [];
      await pumpApp(tester, location: AppRoutes.genresPath);

      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-empty')));
    });

    testWidgets('offers a retry when the API could not answer', (tester) async {
      catalog.genresError = const CatalogFailure(CatalogFailureKind.network);
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-retry')));

      catalog.genresError = null;
      await tester.tap(find.byKey(const ValueKey('genres-retry')));

      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));
    });

    testWidgets('draws a tile per genre, in the tenant\'s order', (
      tester,
    ) async {
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

      expect(inGenreTile(fantasy.id, find.text('Fantasy')), findsWidgets);
      expect(
        inGenreTile(fantasy.id, find.text('2 published series')),
        findsOneWidget,
      );
      expect(
        tester.getTopLeft(genreTileOf(fantasy.id)).dx,
        lessThan(tester.getTopLeft(genreTileOf(romance.id)).dx),
      );

      await tester.tap(genreTileOf(fantasy.id));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('genre-body')),
      );
      expect(router.state.uri.path, AppRoutes.genreDetailPath(fantasy.id));
    });

    testWidgets('draws the first four covers of a genre as a 2×2 mosaic', (
      tester,
    ) async {
      catalog.genres = [
        genreWith(fantasy, [
          for (var index = 1; index <= 5; index++)
            featuredWithCover('SERIES0$index'),
        ]),
      ];
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

      final cells = [
        for (var index = 1; index <= 4; index++)
          tester.getTopLeft(inGenreTile(fantasy.id, coverOf('SERIES0$index'))),
      ];
      // Read across, then down.
      expect(cells[0].dy, cells[1].dy);
      expect(cells[0].dx, lessThan(cells[1].dx));
      expect(cells[2].dx, cells[0].dx);
      expect(cells[2].dy, greaterThan(cells[0].dy));
      expect(cells[3], Offset(cells[1].dx, cells[2].dy));
      expect(inGenreTile(fantasy.id, coverOf('SERIES05')), findsNothing);
      expect(
        inGenreTile(
          fantasy.id,
          find.byKey(ValueKey('genre-${fantasy.id}-name-frame')),
        ),
        findsNothing,
      );
    });

    testWidgets('leaves the cells a genre cannot fill flat, at the same size', (
      tester,
    ) async {
      catalog.genres = [
        genreWith(fantasy, [
          for (var index = 1; index <= 4; index++)
            featuredWithCover('SERIES0$index'),
        ]),
        genreWith(romance, [
          featuredWithCover('SERIES11'),
          featuredWithCover('SERIES12'),
        ]),
      ];
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

      expect(inGenreTile(romance.id, coverOf('SERIES11')), findsOneWidget);
      expect(inGenreTile(romance.id, coverOf('SERIES12')), findsOneWidget);
      for (final index in [2, 3]) {
        final blank = find.byKey(ValueKey('genre-${romance.id}-blank-$index'));
        expect(inGenreTile(romance.id, blank), findsOneWidget);
        expect(
          find.descendant(of: blank, matching: find.byType(Text)),
          findsNothing,
        );
      }
      expect(
        tester.getSize(genreTileOf(romance.id)),
        tester.getSize(genreTileOf(fantasy.id)),
      );
    });

    testWidgets('draws a series without artwork as a flat cell in its place', (
      tester,
    ) async {
      catalog.genres = [
        genreWith(fantasy, [
          const GenreFeaturedSeries(id: 'SERIES01'),
          featuredWithCover('SERIES02'),
        ]),
      ];
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

      final flat = inGenreTile(
        fantasy.id,
        find.byKey(const ValueKey('series-cover-placeholder-SERIES01')),
      );
      expect(flat, findsOneWidget);
      expect(
        find.descendant(of: flat, matching: find.byType(Icon)),
        findsNothing,
      );
      expect(inGenreTile(fantasy.id, coverOf('SERIES02')), findsOneWidget);
    });

    testWidgets('announces each tile as one button naming the genre once', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      catalog.genres = [
        genreWith(fantasy, [featuredWithCover('SERIES01')]),
        // The name frame repeats the name the tile already reads out.
        genreWith(romance, const []),
      ];
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

      expect(
        tester.getSemantics(genreTileOf(fantasy.id)),
        isSemantics(
          label: 'Fantasy\n2 published series',
          isButton: true,
          hasTapAction: true,
        ),
      );
      expect(
        tester.getSemantics(genreTileOf(romance.id)),
        isSemantics(
          label: 'Romance\n0 published series',
          isButton: true,
          hasTapAction: true,
        ),
      );

      tester.semantics.tap(
        find.semantics.byLabel('Romance\n0 published series'),
      );
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('genre-body')),
      );
      expect(router.state.uri.path, AppRoutes.genreDetailPath(romance.id));
      semantics.dispose();
    });

    testWidgets('draws an uploaded eye-catch in place of the covers', (
      tester,
    ) async {
      catalog.genres = [
        genreWith(fantasy, [
          for (var index = 1; index <= 4; index++)
            featuredWithCover('SERIES0$index'),
        ], eyeCatch: genreEyeCatch(fantasy.id)),
        genreWith(romance, [
          for (var index = 1; index <= 4; index++)
            featuredWithCover('SERIES1$index'),
        ]),
      ];
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

      final cover = inGenreTile(fantasy.id, genreCoverOf(fantasy.id));
      expect(cover, findsOneWidget);
      final request = requestOf(tester, cover);
      expect(
        request.url,
        'http://images.test/images/genres/${fantasy.id}/portrait/600',
      );
      expect(request.headers, fixtureImageHeaders);
      expect(inGenreTile(fantasy.id, find.byType(Image)), findsOneWidget);
      // A genre without one keeps its mosaic, at the same size.
      expect(inGenreTile(romance.id, coverOf('SERIES11')), findsOneWidget);
      expect(inGenreTile(romance.id, genreCoverOf(romance.id)), findsNothing);
      expect(
        tester.getSize(genreTileOf(fantasy.id)),
        tester.getSize(genreTileOf(romance.id)),
      );
    });

    testWidgets('draws an uploaded eye-catch for a genre with no cover', (
      tester,
    ) async {
      catalog.genres = [
        genreWith(romance, const [], eyeCatch: genreEyeCatch(romance.id)),
      ];
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

      expect(inGenreTile(romance.id, genreCoverOf(romance.id)), findsOneWidget);
      expect(
        inGenreTile(
          romance.id,
          find.byKey(ValueKey('genre-${romance.id}-name-frame')),
        ),
        findsNothing,
      );
    });

    for (final (description, featured) in [
      ('has no series to draw', const <GenreFeaturedSeries>[]),
      (
        'has series, none with artwork',
        const [
          GenreFeaturedSeries(id: 'SERIES01'),
          GenreFeaturedSeries(id: 'SERIES02'),
        ],
      ),
    ]) {
      testWidgets('puts its name in one flat frame when it $description', (
        tester,
      ) async {
        catalog.genres = [
          genreWith(fantasy, [
            for (var index = 1; index <= 4; index++)
              featuredWithCover('SERIES1$index'),
          ]),
          genreWith(romance, featured),
        ];
        await pumpApp(tester, location: AppRoutes.genresPath);
        await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

        final frame = inGenreTile(
          romance.id,
          find.byKey(ValueKey('genre-${romance.id}-name-frame')),
        );
        expect(
          find.descendant(of: frame, matching: find.text('Romance')),
          findsOneWidget,
        );
        expect(inGenreTile(romance.id, find.byType(Image)), findsNothing);
        expect(
          tester.getSize(genreTileOf(romance.id)),
          tester.getSize(genreTileOf(fantasy.id)),
        );
      });
    }
  });

  group('a genre', () {
    testWidgets('shows its name, its count, and its series', (tester) async {
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, find.byKey(const ValueKey('genre-body')));

      expect(find.text('Fantasy'), findsWidgets);
      expect(find.text('2 published series'), findsOneWidget);
      expect(tileOf(fixtureSeries.first.id), findsOneWidget);
      expect(tileOf(taggedSeries.id), findsOneWidget);
      expect(genreCoverOf(fantasy.id), findsNothing);
      expect(
        catalog.classifiedSeriesRequests.single.filter,
        const SeriesListFilter(),
      );
    });

    testWidgets('opens on the eye-catch uploaded for it, above its name', (
      tester,
    ) async {
      catalog.genres = [
        genreWith(fantasy, [
          featuredWithCover('SERIES01'),
        ], eyeCatch: genreEyeCatch(fantasy.id)),
      ];
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, find.byKey(const ValueKey('genre-body')));

      final cover = genreCoverOf(fantasy.id);
      expect(
        requestOf(tester, cover).url,
        'http://images.test/images/genres/${fantasy.id}/landscape/600',
      );
      expect(
        tester.getBottomLeft(cover).dy,
        lessThan(tester.getTopLeft(find.text('2 published series')).dy),
      );
    });

    testWidgets('opens on the leaders of its week, above the filters', (
      tester,
    ) async {
      catalog.genreRankedSeries = {fantasy.id: fantasyChart};
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, find.byKey(const ValueKey('genre-ranking')));

      expect(find.text('Popular this week'), findsOneWidget);
      final leader = rankedCardOf(taggedSeries.id);
      expect(
        find.descendant(of: leader, matching: find.text('1')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: rankedCardOf(fixtureSeries.first.id),
          matching: find.text('3'),
        ),
        findsOneWidget,
      );
      expect(
        tester.getBottomLeft(find.text('2 published series')).dy,
        lessThan(tester.getTopLeft(leader).dy),
      );
      expect(
        tester.getBottomLeft(leader).dy,
        lessThanOrEqualTo(
          tester
              .getTopLeft(find.byKey(const ValueKey('series-filter-order')))
              .dy,
        ),
      );
      // The genre's own chart, which is an all-ages weekly one. The catalog
      // under the screen reads the tenant's chart, which names no genre.
      expect(genreChartReads(), [fantasy.id]);
      expect(catalog.rankedSeriesPeriods.last, RankingPeriod.weekly);
      expect(catalog.rankedSeriesAgeRatings.last, SeriesAgeRating.all);
      // The row sits over the list rather than in place of it.
      expect(tileOf(taggedSeries.id), findsOneWidget);
    });

    testWidgets('opens as it did before for a genre with no chart', (
      tester,
    ) async {
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, tileOf(taggedSeries.id));
      await pumpUntilGone(
        tester,
        find.byKey(const ValueKey('genre-ranking-loading')),
      );

      expect(genreChartReads(), [fantasy.id]);
      expect(find.byKey(const ValueKey('genre-ranking')), findsNothing);
      expect(find.byKey(const ValueKey('genre-ranking-loading')), findsNothing);
      expect(find.text('Popular this week'), findsNothing);
    });

    testWidgets('opens a series from the leaders of its week', (tester) async {
      catalog.genreRankedSeries = {fantasy.id: fantasyChart};
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, rankedCardOf(taggedSeries.id));

      await tester.tap(rankedCardOf(taggedSeries.id));

      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('series-detail-body')),
      );
      expect(find.text(taggedSeries.title), findsWidgets);
    });

    testWidgets('leads from the leaders of its week to the whole of it', (
      tester,
    ) async {
      catalog.genreRankedSeries = {fantasy.id: fantasyChart};
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, rankedCardOf(taggedSeries.id));

      await tester.tap(find.byKey(const ValueKey('genre-ranking-all')));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(ValueKey('ranking-tile-${taggedSeries.id}')),
      );

      expect(
        router.state.uri.toString(),
        '/ranking?genre=${fantasy.id}&period=weekly',
      );
      expect(find.text('Fantasy ranking'), findsOneWidget);
      // The row and the chart behind it are both the genre's own.
      expect(genreChartReads(), [fantasy.id, fantasy.id]);
      expect(catalog.rankedSeriesPeriods.last, RankingPeriod.weekly);
    });

    testWidgets('keeps the leaders of its week under a changed filter', (
      tester,
    ) async {
      catalog.genreRankedSeries = {fantasy.id: fantasyChart};
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, rankedCardOf(taggedSeries.id));

      await tester.tap(find.byKey(const ValueKey('series-filter-status')));
      await pumpUntilRouteSettled(tester, find.text('Completed').last);
      await tester.tap(find.text('Completed').last);
      await pumpUntilRouteSettled(tester, tileOf(taggedSeries.id));

      expect(rankedCardOf(taggedSeries.id), findsOneWidget);
      // A filter narrows the list, not the genre's chart.
      expect(genreChartReads(), [fantasy.id]);
    });

    testWidgets('retries the leaders of its week where they stand', (
      tester,
    ) async {
      catalog
        ..genreRankedSeries = {fantasy.id: fantasyChart}
        ..rankedSeriesError = const CatalogFailure(CatalogFailureKind.network);
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('genre-ranking-error')),
      );

      expect(find.text('Popular this week'), findsOneWidget);
      // The list under the row is untouched.
      expect(tileOf(taggedSeries.id), findsOneWidget);

      catalog.rankedSeriesError = null;
      await tester.tap(find.byKey(const ValueKey('genre-ranking-retry')));
      await pumpUntilFound(tester, rankedCardOf(taggedSeries.id));

      expect(find.byKey(const ValueKey('genre-ranking-error')), findsNothing);
    });

    testWidgets('pages its series as the reader reaches the end of them', (
      tester,
    ) async {
      catalog
        ..detailSeries = {fantasy.id: fixtureCatalog(30)}
        ..detailSeriesPageSize = 20;
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, tileOf('catalog-series-1'));

      await tester.scrollUntilVisible(
        tileOf('catalog-series-30'),
        300,
        scrollable: find.descendant(
          of: find.byKey(const ValueKey('genre-body')),
          matching: find.byType(Scrollable),
        ),
      );

      expect(find.byKey(const ValueKey('genre-not-found')), findsNothing);
      expect(
        [for (final request in catalog.classifiedSeriesRequests) request.token],
        ['', '20'],
      );
      // The genre was read once, for the first page. The other read is the
      // genre shelf's, on the catalog the screen is pushed over.
      expect(catalog.genresReads, 2);
      expect(find.text('2 published series'), findsOneWidget);
    });

    testWidgets('reads its series again from the top under a changed filter', (
      tester,
    ) async {
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, tileOf(taggedSeries.id));

      await tester.tap(find.byKey(const ValueKey('series-filter-status')));
      await pumpUntilRouteSettled(tester, find.text('Completed').last);
      await tester.tap(find.text('Completed').last);
      await pumpUntilRouteSettled(tester, tileOf(taggedSeries.id));

      expect(tileOf(fixtureSeries.first.id), findsNothing);
      expect(catalog.classifiedSeriesRequests.last, (
        id: fantasy.id,
        filter: const SeriesListFilter(status: SeriesStatus.completed),
        token: '',
      ));

      await tester.tap(find.byKey(const ValueKey('series-filter-free')));
      await tester.pump();
      await tester.tap(find.byKey(const ValueKey('series-filter-order')));
      await pumpUntilRouteSettled(tester, find.text('Title').last);
      await tester.tap(find.text('Title').last);
      await pumpUntilTrue(
        tester,
        () =>
            catalog.classifiedSeriesRequests.last.filter.order ==
            SeriesListOrder.title,
        description: 'the series to be read in title order',
      );

      expect(
        catalog.classifiedSeriesRequests.last.filter,
        const SeriesListFilter(
          order: SeriesListOrder.title,
          status: SeriesStatus.completed,
          freeOnly: true,
        ),
      );
      // The name was read once: a filter narrows the series, not the genre. The
      // other read is the genre shelf's, on the catalog the screen is pushed
      // over.
      expect(catalog.genresReads, 2);
      expect(find.text('2 published series'), findsOneWidget);
    });

    testWidgets('says a filter matched nothing and offers to clear it', (
      tester,
    ) async {
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, tileOf(taggedSeries.id));

      await tester.tap(find.byKey(const ValueKey('series-filter-status')));
      await pumpUntilRouteSettled(tester, find.text('On hiatus').last);
      await tester.tap(find.text('On hiatus').last);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('genre-series-filter-clear')),
      );
      expect(find.text('No series match these filters.'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('genre-series-filter-clear')));
      await pumpUntilFound(tester, tileOf(taggedSeries.id));

      expect(catalog.classifiedSeriesRequests.last.filter.status, isNull);
    });

    testWidgets('says so for a genre the tenant does not curate', (
      tester,
    ) async {
      await pumpApp(tester, location: AppRoutes.genreDetailPath('missing'));

      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('genre-not-found')),
      );
    });

    testWidgets('offers a retry when the API could not answer', (tester) async {
      catalog.classifiedSeriesError = const CatalogFailure(
        CatalogFailureKind.network,
      );
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, find.byKey(const ValueKey('genre-retry')));

      catalog.classifiedSeriesError = null;
      await tester.tap(find.byKey(const ValueKey('genre-retry')));

      await pumpUntilFound(tester, tileOf(taggedSeries.id));
    });

    testWidgets('opens a rated series behind the same confirmation', (
      tester,
    ) async {
      catalog
        ..detailSeries = {
          fantasy.id: [fixtureRatedSeries],
        }
        ..details = {fixtureRatedSeries.id: fixtureDetail(fixtureRatedSeries)};
      await pumpApp(tester, location: AppRoutes.genreDetailPath(fantasy.id));
      await pumpUntilFound(tester, tileOf(fixtureRatedSeries.id));

      await tester.tap(tileOf(fixtureRatedSeries.id));

      await pumpUntilRouteSettled(
        tester,
        find.text('“After Dark” is rated R15'),
      );
      expect(find.text('Episodes', skipOffstage: false), findsNothing);
    });
  });

  group('a tag', () {
    testWidgets('shows its name and the series carrying it', (tester) async {
      await pumpApp(tester, location: AppRoutes.tagDetailPath(timeTravel.slug));
      await pumpUntilFound(tester, find.byKey(const ValueKey('tag-body')));

      expect(find.text('Time travel'), findsWidgets);
      expect(find.text('1 published series'), findsOneWidget);
      expect(tileOf(taggedSeries.id), findsOneWidget);
    });

    testWidgets('says so for a tag nothing published carries', (tester) async {
      await pumpApp(tester, location: AppRoutes.tagDetailPath('missing'));

      await pumpUntilFound(tester, find.byKey(const ValueKey('tag-not-found')));
    });

    testWidgets('offers a retry when the tag could not be read', (
      tester,
    ) async {
      catalog.tagError = const CatalogFailure(CatalogFailureKind.network);
      await pumpApp(tester, location: AppRoutes.tagDetailPath(timeTravel.slug));
      await pumpUntilFound(tester, find.byKey(const ValueKey('tag-retry')));

      catalog.tagError = null;
      await tester.tap(find.byKey(const ValueKey('tag-retry')));

      await pumpUntilFound(tester, tileOf(taggedSeries.id));
    });
  });

  group('the series screen', () {
    testWidgets('leads from a genre it carries to that genre', (tester) async {
      await pumpApp(
        tester,
        location: AppRoutes.seriesDetailPath(taggedSeries.id),
      );
      final chip = find.byKey(ValueKey('series-genre-${fantasy.id}'));
      await pumpUntilRouteSettled(tester, chip);

      await tester.tap(chip);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('genre-body')),
      );

      expect(router.state.uri.path, AppRoutes.genreDetailPath(fantasy.id));
    });

    testWidgets('leads from a tag it carries to that tag', (tester) async {
      await pumpApp(
        tester,
        location: AppRoutes.seriesDetailPath(taggedSeries.id),
      );
      final chip = find.byKey(ValueKey('series-tag-${timeTravel.slug}'));
      await pumpUntilRouteSettled(tester, chip);

      await tester.tap(chip);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('tag-body')),
      );

      expect(router.state.uri.path, AppRoutes.tagDetailPath(timeTravel.slug));
      await tester.pageBack();
      await pumpUntilRouteSettled(tester, chip);
      expect(
        router.state.uri.path,
        AppRoutes.seriesDetailPath(taggedSeries.id),
      );
    });
  });

  // The tenant names its genres in Japanese by default, and only the first
  // has a name in English and in Korean; the app renders in English unless a
  // test moves it.
  group("in the app's language", () {
    const romanceInJapanese = PublishedGenre(
      id: 'SeedGENRAAA2',
      name: 'ロマンス',
      locale: 'ja',
      seriesCount: 0,
    );

    setUp(() {
      catalog.genresByLocale
        ..['en'] = const [
          PublishedGenre(
            id: 'SeedGENRAAA1',
            name: 'Fantasy',
            locale: 'en',
            seriesCount: 2,
          ),
          romanceInJapanese,
        ]
        ..['ko'] = const [
          PublishedGenre(
            id: 'SeedGENRAAA1',
            name: '판타지',
            locale: 'ko',
            seriesCount: 2,
          ),
          romanceInJapanese,
        ];
    });

    /// The locales the name [text] is set in, wherever the screen shows it.
    Set<Locale?> localesOf(WidgetTester tester, String text) => {
      for (final widget in tester.widgetList<AutospacedText>(
        find.byWidgetPredicate(
          (widget) => widget is AutospacedText && widget.data == text,
        ),
      ))
        widget.locale,
    };

    testWidgets('lists each genre by its English name where it has one, and '
        'by the default language\'s where it has none', (tester) async {
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

      expect(catalog.genresLocales, everyElement('en'));
      expect(localesOf(tester, 'Fantasy'), {const Locale('en')});
      expect(localesOf(tester, 'ロマンス'), {const Locale('ja')});
    });

    testWidgets('reads the genres again when the device changes language', (
      tester,
    ) async {
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      await pumpApp(tester, location: AppRoutes.genresPath);
      await pumpUntilFound(tester, find.byKey(const ValueKey('genres-body')));

      tester.platformDispatcher.localesTestValue = const [Locale('ko')];
      await tester.pump();
      await pumpUntilFound(tester, inGenreTile(fantasy.id, find.text('판타지')));

      expect(catalog.genresLocales.last, 'ko');
      expect(localesOf(tester, 'ロマンス'), {const Locale('ja')});
    });

    testWidgets('heads a genre with its name in the language it came in', (
      tester,
    ) async {
      await pumpApp(tester, location: AppRoutes.genreDetailPath(romance.id));
      await pumpUntilFound(tester, find.text('ロマンス'));

      expect(catalog.genresLocales, everyElement('en'));
      expect(localesOf(tester, 'ロマンス'), {const Locale('ja')});
    });

    testWidgets('sets a series\' genre in the language it came in', (
      tester,
    ) async {
      const series = SeriesItem(
        id: 'series-romance',
        title: 'Letters by the Sea',
        description: 'Two strangers write to each other.',
        locale: 'en',
        genres: [SeriesGenre(id: 'SeedGENRAAA2', name: 'ロマンス', locale: 'ja')],
      );
      catalog.details = {...catalog.details, series.id: fixtureDetail(series)};
      await pumpApp(tester, location: AppRoutes.seriesDetailPath(series.id));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('series-genre-SeedGENRAAA2')),
      );

      expect(localesOf(tester, 'ロマンス'), {const Locale('ja')});
    });
  });
}
