import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';

import 'support/episode_eye_catch.dart';
import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/pump_until.dart';
import 'support/session_refusal.dart';
import 'support/text_locale.dart';

void main() {
  final series = fixtureSeries.first;

  EpisodeReadItem read(
    int orderIndex, {
    List<EyeCatchVariant> eyeCatchVariants = const [],
  }) => EpisodeReadItem(
    series: series,
    episode: EpisodeItem(
      id: '${series.id}-ep-$orderIndex',
      title: 'Episode $orderIndex',
      orderIndex: orderIndex,
      price: 0,
      eyeCatchVariants: eyeCatchVariants,
    ),
    readAt: DateTime.utc(2026, 9, 1, 12),
  );

  RecentSeriesItem recent(int orderIndex, {int? pageIndex}) => RecentSeriesItem(
    series: series,
    episode: read(orderIndex).episode,
    position: pageIndex == null
        ? null
        : SavedPosition(pageIndex: pageIndex, pageCount: 12),
  );

  final list = find.byKey(const ValueKey('reading-history-list'));
  Finder row(int orderIndex) =>
      find.byKey(ValueKey('reading-history-row-${series.id}-ep-$orderIndex'));

  Finder inProgressRow(int orderIndex) => find.byKey(
    ValueKey('reading-history-in-progress-${series.id}-ep-$orderIndex'),
  );

  late GoRouter router;
  late FakeCatalogRepository catalog;
  late AuthController auth;

  setUp(() {
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(),
    );
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String initialLocation = AppRoutes.accountReadingHistory,
    AuthSession? session = fakeSession,
  }) async {
    tester.view
      ..physicalSize = const Size(400, 900)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    router = createAppRouter(initialLocation: initialLocation);
    auth = fakeAuthController(
      session: session,
      repository: FakeAuthRepository(
        session: const AuthSession(
          accessToken: 'another-access-token',
          userPublicId: 'SeedMMBRAAA2',
          userName: 'Another Member',
        ),
      ),
    );
    await tester.pumpWidget(
      PubliraApp(router: router, catalog: catalog, auth: auth),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  testWidgets('each title is set in the language it was served in', (
    tester,
  ) async {
    catalog.episodeReads = [
      EpisodeReadItem(
        series: SeriesItem(
          id: series.id,
          title: series.title,
          description: series.description,
          locale: 'ja',
        ),
        episode: EpisodeItem(
          id: '${series.id}-ep-1',
          title: 'Episode 1',
          locale: 'ko',
          orderIndex: 1,
          price: 0,
        ),
        readAt: DateTime.utc(2026, 9, 1, 12),
      ),
    ];
    await pumpApp(tester);
    await pumpUntilFound(tester, row(1));

    expect(textLocaleOf(tester, '#1 Episode 1'), const Locale('ko'));
    expect(textLocaleOf(tester, series.title), const Locale('ja'));
  });

  testWidgets('the account screen leads a signed-in reader to their history', (
    tester,
  ) async {
    catalog.episodeReads = [read(1)];
    await pumpApp(tester, initialLocation: AppRoutes.account);
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('account-reading-history')),
    );

    await tester.tap(find.byKey(const ValueKey('account-reading-history')));
    await pumpUntilFound(tester, row(1));

    expect(router.state.uri.path, AppRoutes.accountReadingHistory);
  });

  testWidgets('a row names the episode, its series, and when it was finished', (
    tester,
  ) async {
    catalog.episodeReads = [read(2), read(1)];
    await pumpApp(tester);
    await pumpUntilFound(tester, list);

    expect(
      find.descendant(of: row(2), matching: find.text('#2 Episode 2')),
      findsOne,
    );
    expect(
      find.descendant(of: row(2), matching: find.textContaining(series.title)),
      findsOne,
    );
    expect(
      find.descendant(of: row(2), matching: find.textContaining('Finished')),
      findsOne,
    );
    // Most recently finished first, as the API answers.
    expect(
      tester.getTopLeft(row(2)).dy,
      lessThan(tester.getTopLeft(row(1)).dy),
    );
  });

  Finder cover(int orderIndex) => find.descendant(
    of: row(orderIndex),
    matching: find.byKey(ValueKey('episode-cover-${series.id}-ep-$orderIndex')),
  );

  testWidgets("a row draws the episode's own eye-catch", (tester) async {
    catalog.episodeReads = [
      read(2, eyeCatchVariants: episodeEyeCatch('${series.id}-ep-2')),
    ];
    await pumpApp(tester);
    await pumpUntilFound(tester, list);

    final request = requestOf(tester, cover(2));
    // The row's box is 16:9, so the landscape cut is the one it asks for.
    expect(
      request.url,
      'http://images.test/images/episode-eye-catches/${series.id}-ep-2/landscape',
    );
    expect(request.headers, fixtureImageHeaders);
  });

  testWidgets("an episode without artwork of its own draws the series' cover", (
    tester,
  ) async {
    catalog.episodeReads = [read(1)];
    await pumpApp(tester);
    await pumpUntilFound(tester, list);

    expect(
      requestOf(tester, cover(1)).url,
      'http://images.test/images/series/SeedSIMGAAA1/landscape/800',
    );
  });

  testWidgets('a row opens the episode it stands for', (tester) async {
    catalog.episodeReads = [read(1)];
    await pumpApp(tester);
    await pumpUntilFound(tester, row(1));

    await tester.tap(row(1));
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    expect(
      router.state.uri.path,
      AppTab.account.locate(
        AppRoutes.episodeViewerPath(series.id, '${series.id}-ep-1'),
      ),
    );
  });

  testWidgets('the button beside a row opens its series', (tester) async {
    catalog.episodeReads = [read(1)];
    await pumpApp(tester);
    await pumpUntilFound(tester, row(1));

    await tester.tap(
      find.byKey(ValueKey('reading-history-series-${series.id}-ep-1')),
    );
    await pumpUntilRouteSettled(tester, find.text('Episodes'));

    expect(
      router.state.uri.path,
      AppTab.account.locate(AppRoutes.seriesDetailPath(series.id)),
    );
  });

  testWidgets('reads the page under it as the reader nears the end', (
    tester,
  ) async {
    catalog.episodeReads = [
      for (var index = 21; index >= 1; index--) read(index),
    ];
    await pumpApp(tester);
    await pumpUntilFound(tester, list);

    await tester.fling(list, const Offset(0, -4000), 1000);
    await pumpUntilFound(tester, row(1));

    expect(catalog.episodeReadsTokens, ['', '20']);
  });

  testWidgets('offers a retry under the rows for a page it could not read', (
    tester,
  ) async {
    catalog
      ..episodeReads = [for (var index = 21; index >= 1; index--) read(index)]
      ..episodeReadsMoreError = const CatalogFailure(
        CatalogFailureKind.network,
      );
    await pumpApp(tester);
    await pumpUntilFound(tester, list);

    await tester.fling(list, const Offset(0, -4000), 1000);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reading-history-more-retry')),
    );

    catalog.episodeReadsMoreError = null;
    await tester.tap(find.byKey(const ValueKey('reading-history-more-retry')));
    await pumpUntilFound(tester, row(1));
  });

  testWidgets('tells a reader who finished nothing so', (tester) async {
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reading-history-empty')),
    );

    expect(list, findsNothing);
  });

  testWidgets('offers a retry after a history it could not read', (
    tester,
  ) async {
    catalog
      ..episodeReads = [read(1)]
      ..episodeReadsError = const CatalogFailure(CatalogFailureKind.network);
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reading-history-error')),
    );

    expect(
      find.text('Could not connect to the server. Please try again later.'),
      findsOne,
    );

    catalog.episodeReadsError = null;
    await tester.tap(find.byKey(const ValueKey('reading-history-retry')));
    await pumpUntilFound(tester, row(1));
  });

  testWidgets('shows a reader whose session was refused signed out', (
    tester,
  ) async {
    catalog.episodeReadsError = const CatalogFailure(
      CatalogFailureKind.sessionExpired,
    );
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reading-history-error')),
    );

    await refuseHeldToken(
      tester,
      find.byKey(const ValueKey('reading-history-error')),
    );
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reading-history-signed-out')),
    );

    expect(
      find.text('Your session is no longer valid. Please sign in again.'),
      findsOne,
    );
  });

  testWidgets('reads the history again when the reader pulls it down', (
    tester,
  ) async {
    catalog.episodeReads = [read(1)];
    await pumpApp(tester);
    await pumpUntilFound(tester, row(1));

    catalog.episodeReads = [read(2), read(1)];
    await tester.fling(list, const Offset(0, 400), 1000);
    await pumpUntilFound(tester, row(2));
  });

  testWidgets('reads an empty history again when the reader pulls it down', (
    tester,
  ) async {
    await pumpApp(tester);
    final empty = find.byKey(const ValueKey('reading-history-empty'));
    await pumpUntilFound(tester, empty);

    catalog.episodeReads = [read(1)];
    await tester.fling(empty, const Offset(0, 400), 1000);
    await pumpUntilFound(tester, row(1));
  });

  testWidgets('asks a reader who is signed out to sign in', (tester) async {
    await pumpApp(tester, session: null);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reading-history-signed-out')),
    );

    expect(catalog.episodeReadsTokens, isEmpty);
    await tester.tap(find.byKey(const ValueKey('reading-history-sign-in')));
    await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-email')));

    expect(router.state.uri.path, AppTab.account.locate(AppRoutes.signIn));
  });

  testWidgets('another reader signing in reads their own history', (
    tester,
  ) async {
    catalog.episodeReads = [read(1)];
    await pumpApp(tester);
    await pumpUntilFound(tester, row(1));

    await auth.signOut();
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('reading-history-signed-out')),
    );
    expect(row(1), findsNothing);

    catalog.episodeReads = [read(3)];
    await auth.signIn(email: 'another@example.com', password: 'password');
    await pumpUntilFound(tester, row(3));

    expect(row(1), findsNothing);
    expect(catalog.episodeReadsTokens, ['', '']);
  });

  group('the episodes in progress', () {
    testWidgets('stand above the finished ones with the page they stopped on', (
      tester,
    ) async {
      catalog
        ..recentSeries = [recent(2, pageIndex: 3)]
        ..episodeReads = [read(1)];
      await pumpApp(tester);
      await pumpUntilFound(tester, list);

      for (final copy in ['#2 Episode 2', series.title, 'Page 4 of 12']) {
        expect(
          find.descendant(of: inProgressRow(2), matching: find.text(copy)),
          findsOne,
        );
      }
      final heights = [
        for (final finder in [
          find.text('In progress'),
          inProgressRow(2),
          find.text('Finished'),
          row(1),
        ])
          tester.getTopLeft(finder).dy,
      ];
      expect(heights, [...heights]..sort());
    });

    testWidgets('leave out a next episode the reader never opened', (
      tester,
    ) async {
      catalog
        ..recentSeries = [recent(2)]
        ..episodeReads = [read(1)];
      await pumpApp(tester);
      await pumpUntilFound(tester, row(1));

      expect(inProgressRow(2), findsNothing);
      expect(find.text('In progress'), findsNothing);
    });

    testWidgets('are listed for a reader who has finished nothing', (
      tester,
    ) async {
      catalog.recentSeries = [recent(1, pageIndex: 3)];
      await pumpApp(tester);
      await pumpUntilFound(tester, inProgressRow(1));

      expect(find.byKey(const ValueKey('reading-history-empty')), findsNothing);
      expect(find.text('Finished'), findsNothing);
    });

    testWidgets('open on the page the reader stopped on', (tester) async {
      final episodeId = '${series.id}-ep-1';
      catalog
        ..recentSeries = [recent(1, pageIndex: 1)]
        ..readingPositions = {episodeKey(series.id, episodeId): 1};
      await pumpApp(tester);
      await pumpUntilFound(tester, inProgressRow(1));

      await tester.tap(inProgressRow(1));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('episode-page-view')),
      );

      expect(
        router.state.uri.path,
        AppTab.account.locate(
          AppRoutes.episodeViewerPath(series.id, episodeId),
        ),
      );
      expect(find.textContaining(RegExp(r'^2 / ')), findsOne);
    });

    testWidgets('move to the finished ones once the reader is back', (
      tester,
    ) async {
      catalog.recentSeries = [recent(1, pageIndex: 1)];
      await pumpApp(tester);
      await pumpUntilFound(tester, inProgressRow(1));
      await tester.tap(inProgressRow(1));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('episode-page-view')),
      );

      catalog
        ..recentSeries = []
        ..episodeReads = [read(1)];
      router.pop();
      await pumpUntilFound(tester, row(1));

      expect(inProgressRow(1), findsNothing);
    });

    testWidgets('follow a write that lands after the reader is back', (
      tester,
    ) async {
      catalog.recentSeries = [recent(1, pageIndex: 1)];
      await pumpApp(tester);
      await pumpUntilFound(tester, inProgressRow(1));

      catalog
        ..recentSeries = []
        ..episodeReads = [read(1)];
      await catalog.markEpisodeAsRead(
        '${series.id}-ep-1',
        episodeInternalId: '${series.id}-ep-1',
      );
      await pumpUntilFound(tester, row(1));

      expect(inProgressRow(1), findsNothing);
    });

    testWidgets('wait for the tab to come back to follow another tab', (
      tester,
    ) async {
      catalog.recentSeries = [recent(1, pageIndex: 1)];
      await pumpApp(tester);
      await pumpUntilFound(tester, inProgressRow(1));
      await tester.tap(find.byKey(const ValueKey('tab-library')));
      await tester.pump();
      final reads = catalog.episodeReadsTokens.length;

      catalog.recentSeries = [recent(1, pageIndex: 5)];
      for (var page = 2; page <= 5; page++) {
        await catalog.saveReadingPosition(
          series.id,
          '${series.id}-ep-1',
          page,
          episodeInternalId: '${series.id}-ep-1',
        );
      }
      await tester.pump();
      expect(catalog.episodeReadsTokens, hasLength(reads));

      await tester.tap(find.byKey(const ValueKey('tab-account')));
      await pumpUntilFound(tester, find.text('Page 6 of 12'));
      expect(catalog.episodeReadsTokens, hasLength(reads + 1));
    });

    testWidgets('offer a retry above the finished ones when unread', (
      tester,
    ) async {
      catalog
        ..recentSeries = [recent(2, pageIndex: 3)]
        ..recentSeriesError = const CatalogFailure(
          CatalogFailureKind.unexpected,
        )
        ..episodeReads = [read(1)];
      await pumpApp(tester);
      await pumpUntilFound(tester, row(1));

      expect(
        find.text('Could not show what you were reading. Try again.'),
        findsOne,
      );

      catalog.recentSeriesError = null;
      await tester.tap(
        find.byKey(const ValueKey('reading-history-in-progress-retry')),
      );
      await pumpUntilFound(tester, inProgressRow(2));
      expect(row(1), findsOne);
    });

    testWidgets('stay on screen when the finished ones are unread', (
      tester,
    ) async {
      catalog
        ..recentSeries = [recent(2, pageIndex: 3)]
        ..episodeReads = [read(1)]
        ..episodeReadsError = const CatalogFailure(
          CatalogFailureKind.unexpected,
        );
      await pumpApp(tester);
      await pumpUntilFound(tester, inProgressRow(2));

      catalog.episodeReadsError = null;
      await tester.tap(
        find.byKey(const ValueKey('reading-history-finished-retry')),
      );
      await pumpUntilFound(tester, row(1));
      expect(inProgressRow(2), findsOne);
    });

    testWidgets('are not called an empty history when unread', (tester) async {
      catalog.recentSeriesError = const CatalogFailure(
        CatalogFailureKind.unexpected,
      );
      await pumpApp(tester);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('reading-history-error')),
      );

      expect(find.byKey(const ValueKey('reading-history-empty')), findsNothing);
    });
  });
}
