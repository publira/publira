import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/announcements/dismissed_announcement_store.dart';
import 'package:publira/api/episode_page_store.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/config.dart';
import 'package:publira/content_views/anonymous_id_store.dart';
import 'package:publira/offline/file_offline_library.dart';
import 'package:publira/router.dart';

import '../../test/support/connect_fixture_server.dart';
import '../../test/support/fake_auth.dart';
import '../../test/support/pump_until.dart';
import '../../test/support/tap.dart';
import '../support/app_steps.dart';
import '../support/artifacts.dart';
import '../support/offline_root.dart';
import '../support/test_app.dart';

/// What the app still opens from the device once the API is gone.
void offlineReading() {
  group('offline reading', () {
    late ConnectFixtureServer server;
    late Directory offlineRoot;
    late FileOfflineLibrary offline;
    var launch = 0;

    setUp(() async {
      offlineRoot = await Directory.systemTemp.createTemp('publira-offline-');
      offline = FileOfflineLibrary(
        tenantHost: 'localhost',
        root: () async => offlineRoot,
      );
      launch = 0;
      server = ConnectFixtureServer(
        series: ConnectFixtureServer.populatedSeries(),
        details: ConnectFixtureServer.populatedDetails(),
        episodes: ConnectFixtureServer.populatedEpisodes(),
        entitledEpisodes: ConnectFixtureServer.populatedEntitledEpisodes(),
      );
      await server.start();
    });

    tearDown(() async {
      await server.close();
      await removeOfflineRoot(offlineRoot, [offline]);
    });

    /// Pumps the app the way a launch would.
    ///
    /// Each call carries its own key so the second one builds a fresh tree
    /// rather than updating the first: what is being tested is what survives
    /// between launches, which is only what reached the device.
    Future<void> pumpLaunch(
      WidgetTester tester, {
      required String baseUrl,
      String? initialLocation,
      AuthSession? session,
    }) async {
      launch++;
      await tester.pumpWidget(
        PubliraApp.fromConfig(
          key: ValueKey('launch-$launch'),
          config: AppConfig(baseUrl: baseUrl, tenantHost: 'localhost'),
          router: createAppRouter(
            initialLocation: initialLocation ?? AppRoutes.catalog,
          ),
          store: InMemorySessionStore(session: session),
          dismissedAnnouncements: MemoryDismissedAnnouncementStore(),
          anonymousIds: MemoryAnonymousIdStore(),
          offline: offline,
        ),
      );
      await tester.pump();
    }

    /// The name the library keeps page [page] of [episodeId] under.
    String pageKey(String episodeId, int page) => episodePageKey(
      Uri.parse('${server.baseUrl}/images/episodes/$episodeId-page-$page'),
    );

    Future<void> waitForSavedPage(WidgetTester tester, String key) {
      return pumpUntilTrueAsync(
        tester,
        () async => await offline.readPage(key) != null,
        description: 'the page to reach the device',
      );
    }

    testApp('a free episode read online turns again with the API gone', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'offline-free-episode', () async {
        await pumpLaunch(
          tester,
          baseUrl: server.baseUrl,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );
        await waitForSavedPage(
          tester,
          pageKey(ConnectFixtureServer.seedEpisodeId, 1),
        );

        final closedBaseUrl = server.baseUrl;
        await server.close();

        await pumpLaunch(
          tester,
          baseUrl: closedBaseUrl,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );

        expect(
          find.byKey(const ValueKey('episode-viewer-error')),
          findsNothing,
        );
        expect(
          find.text('1 / ${ConnectFixtureServer.seedEpisodePageCount}'),
          findsOneWidget,
        );
      });
    });

    testApp('the catalog opens from the device with the API gone', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'offline-catalog', () async {
        // The list rather than the shelves above it: what the device keeps is
        // the catalog page, and the API has to have answered it before it can
        // be taken away.
        final tile = find.byKey(
          const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
        );
        await pumpLaunch(tester, baseUrl: server.baseUrl);
        await pumpUntilCatalogShows(tester, tile);

        final closedBaseUrl = server.baseUrl;
        await server.close();

        await pumpLaunch(tester, baseUrl: closedBaseUrl);
        await pumpUntilCatalogShows(tester, tile);

        expect(find.byKey(const ValueKey('catalog-error')), findsNothing);
      });
    });

    testApp('an unsaved episode says so rather than failing blankly', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'offline-unsaved-episode', () async {
        final closedBaseUrl = server.baseUrl;
        await server.close();

        await pumpLaunch(
          tester,
          baseUrl: closedBaseUrl,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-viewer-error')),
        );

        // Scoped to the viewer: a deep link builds the series screen under it,
        // and that screen has nothing saved to show either.
        expect(
          find.descendant(
            of: find.byKey(const ValueKey('episode-viewer-error')),
            matching: find.textContaining('You are offline'),
          ),
          findsOneWidget,
        );
      });
    });

    testApp('a paid episode saved by a member stops opening once they '
        'sign out', (tester) async {
      await withFailureScreenshot(tester, 'offline-signed-out', () async {
        await pumpLaunch(
          tester,
          baseUrl: server.baseUrl,
          session: memberSession(),
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );
        await waitForSavedPage(
          tester,
          pageKey(ConnectFixtureServer.paidEpisodeId, 1),
        );

        final closedBaseUrl = server.baseUrl;
        await server.close();

        await pumpLaunch(
          tester,
          baseUrl: closedBaseUrl,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-viewer-error')),
        );

        expect(find.byKey(const ValueKey('episode-page-view')), findsNothing);
        expect(
          find.descendant(
            of: find.byKey(const ValueKey('episode-viewer-error')),
            matching: find.textContaining('You are offline'),
          ),
          findsOneWidget,
        );
      });
    });

    testApp('an episode the API takes back leaves the device', (tester) async {
      await withFailureScreenshot(tester, 'offline-revoked', () async {
        await pumpLaunch(
          tester,
          baseUrl: server.baseUrl,
          session: memberSession(),
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );
        await waitForSavedPage(
          tester,
          pageKey(ConnectFixtureServer.paidEpisodeId, 1),
        );

        // The access ticket has lapsed: the API answers the same reader with
        // the locked body it serves anyone without one.
        server.entitledEpisodes = const {};

        await pumpLaunch(
          tester,
          baseUrl: server.baseUrl,
          session: memberSession(),
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-locked')),
        );

        expect(
          await offline.readEpisode(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
          isNull,
        );
      });
    });

    testApp('an episode reopens on its saved page with the API gone', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'offline-resume', () async {
        await pumpLaunch(
          tester,
          baseUrl: server.baseUrl,
          session: memberSession(),
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('episode-next-page')),
        );
        await pumpUntilTrue(
          tester,
          () =>
              server.readingPositions[ConnectFixtureServer.seedEpisodeId] == 1,
          description: 'the position to reach the API',
        );
        await waitForSavedPage(
          tester,
          pageKey(ConnectFixtureServer.seedEpisodeId, 2),
        );

        final closedBaseUrl = server.baseUrl;
        await server.close();

        await pumpLaunch(
          tester,
          baseUrl: closedBaseUrl,
          session: memberSession(),
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );

        expect(
          find.text('2 / ${ConnectFixtureServer.seedEpisodePageCount}'),
          findsOneWidget,
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('an episode finished with the API gone is recorded once it is '
        'back', (tester) async {
      await withFailureScreenshot(tester, 'offline-progress-sent', () async {
        const lastPage = ConnectFixtureServer.seedEpisodePageCount - 1;
        final save = find.byKey(
          const ValueKey(
            'episode-save-offline-${ConnectFixtureServer.seedEpisodeId}',
          ),
        );
        await pumpLaunch(
          tester,
          baseUrl: server.baseUrl,
          session: memberSession(),
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        await pumpUntilRouteSettled(tester, find.text('2 episodes'));
        await scrollSeriesTo(tester, save);
        await tapReachable(tester, save);
        await pumpUntilTrueAsync(
          tester,
          () async => (await offline.readableEpisodeIds(
            ConnectFixtureServer.seedSeriesId,
            readerId: ConnectFixtureServer.memberPublicId,
          )).contains(ConnectFixtureServer.seedEpisodeId),
          description: 'the whole episode to reach the device',
          timeout: const Duration(seconds: 30),
        );
        // The episode is readable before the save returns, and the app is
        // replaced below, so the save is let finish on the screen it began on.
        await pumpUntilFound(
          tester,
          find.text(
            '“${ConnectFixtureServer.seedEpisodeTitle}” is saved on this '
            'device.',
          ),
        );

        final closedBaseUrl = server.baseUrl;
        await server.close();

        await pumpLaunch(
          tester,
          baseUrl: closedBaseUrl,
          session: memberSession(),
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilPagesDrawn(tester);
        for (var page = 0; page < lastPage; page++) {
          await tapReachable(
            tester,
            find.byKey(const ValueKey('episode-next-page')),
          );
          await pumpUntilPagesDrawn(tester);
        }
        await pumpUntilTrueAsync(tester, () async {
          final unsent = await offline.readUnsentProgress(
            readerId: ConnectFixtureServer.memberPublicId,
          );
          return unsent.any(
            (progress) => progress.finished && progress.pageIndex == lastPage,
          );
        }, description: 'the finish and the last page to be queued');

        // Back on a new port, as a device that has reconnected reaches the API
        // at whatever address it answers at.
        await server.start();
        await pumpLaunch(
          tester,
          baseUrl: server.baseUrl,
          session: memberSession(),
        );
        await pumpUntilTrue(
          tester,
          () =>
              server.episodeReads.containsKey(
                ConnectFixtureServer.seedEpisodeId,
              ) &&
              server.readingPositions[ConnectFixtureServer.seedEpisodeId] ==
                  lastPage,
          description: 'the finish and the last page to reach the API',
        );
        // The device drops an entry only after the API has answered, so the
        // queue can still hold it when the API already has the page.
        await pumpUntilTrueAsync(
          tester,
          () async => (await offline.readUnsentProgress(
            readerId: ConnectFixtureServer.memberPublicId,
          )).isEmpty,
          description: 'the sent progress to leave the device',
        );
      });
    });
  });
}
