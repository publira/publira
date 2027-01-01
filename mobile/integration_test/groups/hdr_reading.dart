import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/announcements/dismissed_announcement_store.dart';
import 'package:publira/api/episode_page_store.dart';
import 'package:publira/app.dart';
import 'package:publira/config.dart';
import 'package:publira/content_views/anonymous_id_store.dart';
import 'package:publira/hdr/hdr_images.dart';
import 'package:publira/offline/file_offline_library.dart';
import 'package:publira/pictures/encoded_image.dart';
import 'package:publira/router.dart';

import '../../test/support/connect_fixture_server.dart';
import '../../test/support/fake_auth.dart';
import '../../test/support/hdr_rendition.dart';
import '../../test/support/pump_until.dart';
import '../support/artifacts.dart';
import '../support/offline_root.dart';
import '../support/test_app.dart';

/// The pages of an episode in HDR, decoded and drawn by the device itself.
///
/// No emulator says it shows HDR, so the app is told that the screen does. What
/// is brighter than SDR white is then drawn as SDR white.
void hdrReading() {
  group('reading in HDR', () {
    late ConnectFixtureServer server;
    late Directory offlineRoot;
    late FileOfflineLibrary offline;

    setUp(() async {
      offlineRoot = await Directory.systemTemp.createTemp('publira-hdr-');
      offline = FileOfflineLibrary(
        tenantHost: 'localhost',
        root: () async => offlineRoot,
      );
      server = ConnectFixtureServer(
        series: ConnectFixtureServer.populatedSeries(),
        details: ConnectFixtureServer.populatedDetails(),
        episodes: ConnectFixtureServer.populatedEpisodes(),
      )..hdrRendition = EncodedImage(pqRendition);
      await server.start();
    });

    tearDown(() async {
      await server.close();
      await removeOfflineRoot(offlineRoot, [offline]);
    });

    Future<void> pumpLaunch(
      WidgetTester tester, {
      required String key,
      required String baseUrl,
    }) async {
      await tester.pumpWidget(
        PubliraApp.fromConfig(
          key: ValueKey(key),
          config: AppConfig(baseUrl: baseUrl, tenantHost: 'localhost'),
          router: createAppRouter(
            initialLocation: AppRoutes.episodeViewerPath(
              ConnectFixtureServer.seedSeriesId,
              ConnectFixtureServer.seedEpisodeId,
            ),
          ),
          store: InMemorySessionStore(),
          dismissedAnnouncements: MemoryDismissedAnnouncementStore(),
          anonymousIds: MemoryAnonymousIdStore(),
          offline: offline,
          hdrDisplay: HdrDisplay(true),
        ),
      );
      await tester.pump();
    }

    final platformPage = find.descendant(
      of: find.byKey(const ValueKey('episode-page-view')),
      matching: find.byType(PlatformViewLink),
    );

    testWidgets('the highlights of a translucent image keep their range', (
      tester,
    ) async {
      final picture = await HdrPicture.decode(
        EncodedImage(translucentPqRendition),
      );
      addTearDown(picture.release);

      // Four bytes a pixel for its color, and one for how far it is above SDR
      // white, which only an image with highlights has.
      expect(picture.byteCount, 16 * 16 * (4 + 1));
    });

    testApp('an encrypted page is drawn, online and from the device', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'hdr-reading', () async {
        const page =
            '/images/episodes/${ConnectFixtureServer.seedEpisodeId}-page-1';
        await pumpLaunch(tester, key: 'online', baseUrl: server.baseUrl);
        await pumpUntilFound(
          tester,
          platformPage,
          timeout: const Duration(seconds: 30),
        );
        // A page the device does not decode is asked for a second time.
        expect(
          server.imageRequestPaths.where((path) => path == page),
          hasLength(1),
        );
        final saved = episodePageKey(Uri.parse('${server.baseUrl}$page'));
        await pumpUntilTrueAsync(
          tester,
          () async => await offline.readPage(saved) != null,
          description: 'the page to reach the device',
        );
        expect(await offline.readPage(saved), pqRendition);

        final closedBaseUrl = server.baseUrl;
        await server.close();

        await pumpLaunch(tester, key: 'offline', baseUrl: closedBaseUrl);
        await pumpUntilFound(
          tester,
          platformPage,
          timeout: const Duration(seconds: 30),
        );
      });
    });
  }, skip: defaultTargetPlatform != TargetPlatform.android);
}
