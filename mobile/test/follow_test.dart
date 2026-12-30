import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/follow/follow_control.dart';
import 'package:publira/follow/follow_failure.dart';
import 'package:publira/follow/follow_repository.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/localizations.dart';
import 'package:publira/models/follow.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_follow_repository.dart';
import 'support/pump_until.dart';
import 'support/rate_limit.dart';
import 'support/session_refusal.dart';
import 'support/text_locale.dart';

void main() {
  final series = fixtureSeries.first;
  final creator = fixtureCreators.first;

  late GoRouter router;
  late FakeCatalogRepository catalog;
  late FakeFollowRepository follows;

  setUp(() {
    router = createAppRouter();
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
    );
    follows = FakeFollowRepository();
  });

  /// The app as [session] holds it, with the follow repository installed
  /// unless [withFollows] takes it away.
  Future<void> pumpApp(
    WidgetTester tester, {
    AuthSession? session,
    bool withFollows = true,
  }) async {
    // The series screen is taller than the default test surface, and a lazy
    // list does not build what no viewport reaches: the authors and the
    // episodes under them would never be laid out.
    tester.view.physicalSize = const Size(1000, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(session: session),
        follows: withFollows ? follows : null,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  /// The series screen of the fixture series, open and settled.
  Future<void> openSeries(
    WidgetTester tester, {
    AuthSession? session,
    bool withFollows = true,
  }) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(series.id),
    );
    await pumpApp(tester, session: session, withFollows: withFollows);
    await pumpUntilRouteSettled(tester, find.text('Episodes'));
  }

  /// The library's list of what the reader follows, open and settled.
  Future<void> openFollows(
    WidgetTester tester, {
    AuthSession? session = fakeSession,
  }) async {
    router = createAppRouter(initialLocation: AppRoutes.library);
    await pumpApp(tester, session: session);
    await pumpUntilRouteSettled(
      tester,
      find.byKey(const ValueKey('library-tab-follows')),
    );
    await tester.tap(find.byKey(const ValueKey('library-tab-follows')));
    // The tab view slides the list in.
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
  }

  group('the control on a series screen', () {
    testWidgets('offers the series and each of its authors', (tester) async {
      await openSeries(tester, session: fakeSession);
      await pumpUntilFound(
        tester,
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
      );

      expect(find.text('Authors'), findsOneWidget);
      for (final credit in fixtureCreators) {
        expect(find.byKey(ValueKey('series-creator-${credit.id}')), findsOne);
        expect(
          find.byKey(ValueKey('follow-${fixtureInternalId(credit.id)}')),
          findsOne,
        );
      }
    });

    testWidgets('offers an author credited in two roles once', (tester) async {
      catalog.details = {
        series.id: SeriesDetail(
          series: SeriesItem(
            id: series.id,
            internalId: fixtureInternalId(series.id),
            title: series.title,
            description: series.description,
            creators: [
              SeriesCreator(
                id: creator.id,
                internalId: fixtureInternalId(creator.id),
                name: creator.name,
                roleName: 'Story',
              ),
              SeriesCreator(
                id: creator.id,
                internalId: fixtureInternalId(creator.id),
                name: creator.name,
                roleName: 'Art',
              ),
            ],
          ),
          episodes: fixtureDetail(series).episodes,
        ),
      };
      await openSeries(tester, session: fakeSession);
      await pumpUntilFound(
        tester,
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
      );

      expect(find.byKey(ValueKey('series-creator-${creator.id}')), findsOne);
      expect(
        find.byKey(ValueKey('follow-${fixtureInternalId(creator.id)}')),
        findsOne,
      );
    });

    testWidgets('sends a reader who is signed out to sign in', (tester) async {
      await openSeries(tester);

      expect(
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
        findsNothing,
      );
      await tester.tap(
        find.byKey(ValueKey('follow-sign-in-${fixtureInternalId(series.id)}')),
      );
      await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-email')));

      expect(router.state.uri.path, AppRoutes.signIn);
      expect(follows.statusReads, 0);
    });

    testWidgets('follows the series and then stops following it', (
      tester,
    ) async {
      await openSeries(tester, session: fakeSession);
      await pumpUntilFound(
        tester,
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
      );

      await tester.tap(
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
      );
      await pumpUntilFound(tester, find.text('Unfollow'));

      expect(follows.followed, ['series:${fixtureInternalId(series.id)}']);

      await tester.tap(
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
      );
      await pumpUntilFound(tester, find.text('Follow'));

      expect(follows.unfollowed, ['series:${fixtureInternalId(series.id)}']);
    });

    testWidgets('opens on the state the API already holds', (tester) async {
      follows.following.add('creator:${fixtureInternalId(creator.id)}');
      await openSeries(tester, session: fakeSession);
      await pumpUntilFound(tester, find.text('Unfollow'));

      final button = find.descendant(
        of: find.byKey(ValueKey('series-creator-${creator.id}')),
        matching: find.text('Unfollow'),
      );
      expect(button, findsOne);
    });

    for (final (kind, copy) in [
      (
        FollowFailureKind.network,
        'Could not connect to the server. Please try again later.',
      ),
      (
        FollowFailureKind.sessionExpired,
        'Your session is no longer valid. Please sign in again.',
      ),
      (FollowFailureKind.rateLimited, rateLimitCopy),
      (
        FollowFailureKind.gone,
        'The requested item could not be found. '
            'Go back and open it from the list.',
      ),
      (
        FollowFailureKind.unexpected,
        'Could not change what you follow. Try again.',
      ),
    ]) {
      testWidgets('says why a follow that failed as ${kind.name} did not '
          'happen', (tester) async {
        follows.writeFailure = FollowFailure(kind);
        await openSeries(tester, session: fakeSession);
        final control = find.byKey(
          ValueKey('follow-${fixtureInternalId(series.id)}'),
        );
        await pumpUntilFound(tester, control);

        await tester.tap(control);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('follow-failure')),
        );

        expect(find.text(copy), findsOne);
        expect(
          find.descendant(of: control, matching: find.text('Follow')),
          findsOne,
        );
      });
    }

    testWidgets('offers to follow when the state could not be read', (
      tester,
    ) async {
      follows.statusFailure = const FollowFailure(FollowFailureKind.network);
      await openSeries(tester, session: fakeSession);
      await pumpUntilFound(
        tester,
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
      );

      await tester.tap(
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
      );
      await pumpUntilFound(tester, find.text('Unfollow'));

      expect(follows.followed, ['series:${fixtureInternalId(series.id)}']);
    });

    testWidgets('names the target it acts on, and can be activated by name', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      await openSeries(tester, session: fakeSession);
      await pumpUntilFound(
        tester,
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
      );

      final node = tester.getSemantics(
        find.byKey(ValueKey('follow-${fixtureInternalId(creator.id)}')),
      );
      expect(node.label, 'Follow ${creator.name}');

      // Activating it the way assistive technology does is what proves the
      // control kept the tap action: naming the target excludes the button's
      // own semantics, and its action would go with them.
      tester.semantics.tap(find.semantics.byLabel('Follow ${creator.name}'));
      await pumpUntilTrue(
        tester,
        () => follows.followed.isNotEmpty,
        description: 'the follow the semantics action asked for',
      );

      expect(follows.followed, ['creator:${fixtureInternalId(creator.id)}']);
      semantics.dispose();
    });

    testWidgets('reads again when its row is recycled onto another target', (
      tester,
    ) async {
      final auth = fakeAuthController(session: fakeSession);
      follows.following.add(
        FakeFollowRepository.targetKey(
          FollowTargetKind.creator,
          fixtureCreators.first.id,
        ),
      );

      Future<void> pumpControl(SeriesCreator target) async {
        await tester.pumpWidget(
          AuthScope(
            controller: auth,
            child: FollowScope(
              repository: follows,
              child: MaterialApp(
                localizationsDelegates: appLocalizationsDelegates,
                supportedLocales: AppMessages.supportedLocales,
                home: Scaffold(
                  body: FollowControl(
                    kind: FollowTargetKind.creator,
                    targetId: target.id,
                    targetName: target.name,
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pump();
      }

      await pumpControl(fixtureCreators.first);
      await pumpUntilFound(tester, find.text('Unfollow'));

      // The same control, rebuilt against an author nothing follows: keeping
      // the state of the one before it would offer to unfollow a stranger.
      await pumpControl(fixtureCreators.last);
      await pumpUntilFound(tester, find.text('Follow'));

      expect(follows.statusReads, 2);
    });

    testWidgets('is left out of a build that follows nothing', (tester) async {
      await openSeries(tester, withFollows: false);

      expect(
        find.byKey(ValueKey('follow-${fixtureInternalId(series.id)}')),
        findsNothing,
      );
      expect(
        find.byKey(ValueKey('follow-sign-in-${fixtureInternalId(series.id)}')),
        findsNothing,
      );
      expect(find.text('Authors'), findsNothing);
    });
  });

  group('the list of what a reader follows', () {
    testWidgets('is a tab of the library', (tester) async {
      router = createAppRouter();
      await pumpApp(tester, session: fakeSession);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('tab-library')),
      );

      await tester.tap(find.byKey(const ValueKey('tab-library')));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('library-tab-follows')),
      );
      await tester.tap(find.byKey(const ValueKey('library-tab-follows')));
      await pumpUntilFound(tester, find.byKey(const ValueKey('follows-empty')));

      expect(router.state.uri.path, AppRoutes.library);
    });

    testWidgets('is left out of the library of a build that follows nothing', (
      tester,
    ) async {
      router = createAppRouter(initialLocation: AppRoutes.library);
      await pumpApp(tester, session: fakeSession, withFollows: false);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('library-tab-continue')),
      );

      expect(find.byKey(const ValueKey('library-tab-follows')), findsNothing);
    });

    testWidgets('names each row as the API answers it', (tester) async {
      follows.pages = [
        [
          MyFollow(
            kind: FollowTargetKind.series,
            targetId: series.id,
            targetInternalId: fixtureInternalId(series.id),
            name: series.title,
            followedAt: DateTime.utc(2026, 9, 8, 10, 30),
          ),
          MyFollow(
            kind: FollowTargetKind.creator,
            targetId: creator.id,
            targetInternalId: fixtureInternalId(creator.id),
            name: creator.name,
          ),
        ],
      ];
      await openFollows(tester);
      await pumpUntilFound(tester, find.text(series.title));

      expect(find.text(creator.name), findsOne);
      expect(
        find.descendant(
          of: find.byKey(ValueKey('follow-row-${creator.id}')),
          matching: find.text('Author'),
        ),
        findsOne,
      );
      expect(
        find.descendant(
          of: find.byKey(ValueKey('follow-row-${series.id}')),
          matching: find.textContaining('Series · Followed '),
        ),
        findsOne,
      );
    });

    testWidgets('names a series in the language its title was served in', (
      tester,
    ) async {
      follows.pages = [
        [
          MyFollow(
            kind: FollowTargetKind.series,
            targetId: series.id,
            targetInternalId: fixtureInternalId(series.id),
            name: series.title,
            nameLocale: 'ja',
          ),
        ],
      ];
      await openFollows(tester);
      await pumpUntilRouteSettled(tester, find.text(series.title));

      expect(textLocaleOf(tester, series.title), const Locale('ja'));
    });

    testWidgets(
      'names a row by its public id when the server answers no name',
      (tester) async {
        follows.pages = [
          [
            MyFollow(
              kind: FollowTargetKind.series,
              targetId: series.id,
              targetInternalId: fixtureInternalId(series.id),
            ),
          ],
        ];
        await openFollows(tester);

        await pumpUntilRouteSettled(tester, find.text(series.id));
      },
    );

    testWidgets('opens the series a row stands for', (tester) async {
      follows.pages = [
        [
          MyFollow(
            kind: FollowTargetKind.series,
            targetId: series.id,
            targetInternalId: fixtureInternalId(series.id),
            name: series.title,
          ),
        ],
      ];
      await openFollows(tester);
      await pumpUntilRouteSettled(tester, find.text(series.title));

      await tester.tap(find.byKey(ValueKey('follow-row-${series.id}')));
      await pumpUntilFound(tester, find.text('Episodes'));

      expect(
        router.state.uri.path,
        AppTab.library.locate(AppRoutes.seriesDetailPath(series.id)),
      );
    });

    testWidgets('opens the author a row stands for', (tester) async {
      catalog.publishedCreators = {creator.id: fixturePublishedCreator};
      follows.pages = [
        [
          MyFollow(
            kind: FollowTargetKind.creator,
            targetId: creator.id,
            targetInternalId: fixtureInternalId(creator.id),
            name: creator.name,
          ),
        ],
      ];
      await openFollows(tester);
      await pumpUntilRouteSettled(tester, find.text(creator.name));

      await tester.tap(find.byKey(ValueKey('follow-row-${creator.id}')));
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('creator-body')),
      );

      expect(
        router.state.uri.path,
        AppTab.library.locate(AppRoutes.creatorDetailPath(creator.id)),
      );
    });

    testWidgets('offers to unfollow without asking for the state', (
      tester,
    ) async {
      follows.pages = [
        [
          MyFollow(
            kind: FollowTargetKind.creator,
            targetId: creator.id,
            targetInternalId: fixtureInternalId(creator.id),
            name: creator.name,
          ),
        ],
      ];
      await openFollows(tester);
      await pumpUntilFound(tester, find.text('Unfollow'));

      expect(follows.statusReads, 0);

      await tester.tap(
        find.byKey(ValueKey('follow-${fixtureInternalId(creator.id)}')),
      );
      await pumpUntilFound(tester, find.text('Follow'));

      expect(follows.unfollowed, ['creator:${fixtureInternalId(creator.id)}']);
    });

    testWidgets('reads the page under it as the reader nears the end', (
      tester,
    ) async {
      follows.pages = [
        [
          for (var index = 0; index < 20; index++)
            MyFollow(
              kind: FollowTargetKind.creator,
              targetId: 'SeedCRTRPAGE$index',
              targetInternalId: 'internal-SeedCRTRPAGE$index',
            ),
        ],
        [
          MyFollow(
            kind: FollowTargetKind.series,
            targetId: series.id,
            targetInternalId: fixtureInternalId(series.id),
            name: series.title,
          ),
        ],
      ];
      await openFollows(tester);
      await pumpUntilFound(tester, find.byKey(const ValueKey('follows-list')));

      await tester.fling(
        find.byKey(const ValueKey('follows-list')),
        const Offset(0, -2000),
        1000,
      );
      await pumpUntilFound(tester, find.text(series.title));

      expect(find.byKey(ValueKey('follow-row-${series.id}')), findsOne);
    });

    testWidgets('tells a reader who follows nothing so', (tester) async {
      await openFollows(tester);
      await pumpUntilFound(tester, find.byKey(const ValueKey('follows-empty')));

      expect(find.byKey(const ValueKey('follows-list')), findsNothing);
    });

    testWidgets('offers a retry after a page it could not read', (
      tester,
    ) async {
      follows
        ..pages = [
          [
            MyFollow(
              kind: FollowTargetKind.series,
              targetId: series.id,
              targetInternalId: fixtureInternalId(series.id),
              name: series.title,
            ),
          ],
        ]
        ..listFailure = const FollowFailure(FollowFailureKind.network);
      await openFollows(tester);
      await pumpUntilFound(tester, find.byKey(const ValueKey('follows-error')));

      expect(
        find.text('Could not connect to the server. Please try again later.'),
        findsOne,
      );

      follows.listFailure = null;
      await tester.tap(find.byKey(const ValueKey('follows-retry')));
      await pumpUntilFound(tester, find.text(series.title));
    });

    testWidgets('holds the retry of a rate-limited list back', (tester) async {
      follows.listFailure = const FollowFailure(
        FollowFailureKind.rateLimited,
        retryAfter: rateLimitWait,
      );
      await openFollows(tester);
      await pumpUntilFound(tester, find.byKey(const ValueKey('follows-error')));

      expect(find.text(rateLimitCopy), findsOne);
      await expectHeldForRateLimit(
        tester,
        find.byKey(const ValueKey('follows-retry')),
      );
    });

    testWidgets('shows a reader whose session was refused signed out', (
      tester,
    ) async {
      follows.listFailure = const FollowFailure(
        FollowFailureKind.sessionExpired,
      );
      await openFollows(tester);
      await pumpUntilFound(tester, find.byKey(const ValueKey('follows-error')));

      await refuseHeldToken(
        tester,
        find.byKey(const ValueKey('follows-error')),
      );
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('follows-signed-out')),
      );

      expect(
        find.text('Your session is no longer valid. Please sign in again.'),
        findsOne,
      );
    });

    testWidgets('asks a reader who is signed out to sign in', (tester) async {
      await openFollows(tester, session: null);
      await pumpUntilRouteSettled(
        tester,
        find.byKey(const ValueKey('follows-signed-out')),
      );

      await tester.tap(find.byKey(const ValueKey('follows-sign-in')));
      await pumpUntilFound(tester, find.byKey(const ValueKey('sign-in-email')));

      expect(router.state.uri.path, AppTab.library.locate(AppRoutes.signIn));
    });
  });
}
