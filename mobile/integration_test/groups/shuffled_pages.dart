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
import 'package:publira/pictures/picture_overlay.dart';
import 'package:publira/router.dart';

import '../../test/support/composed_page.dart';
import '../../test/support/connect_fixture_server.dart';
import '../../test/support/fake_auth.dart';
import '../../test/support/pump_until.dart';
import '../../test/support/puzzle_rendition.dart';
import '../support/artifacts.dart';
import '../support/offline_root.dart';
import '../support/test_app.dart';

/// The pages of a tenant that has them delivered as shuffled tiles, composed by
/// the renderer of the device.
void shuffledPages() {
  group('reading shuffled pages', () {
    late ConnectFixtureServer server;
    late Directory offlineRoot;
    late FileOfflineLibrary offline;

    setUp(() async {
      offlineRoot = await Directory.systemTemp.createTemp('publira-shuffled-');
      offline = FileOfflineLibrary(
        tenantHost: 'localhost',
        root: () async => offlineRoot,
      );
      server = ConnectFixtureServer(
        series: ConnectFixtureServer.populatedSeries(),
        details: ConnectFixtureServer.populatedDetails(),
        episodes: ConnectFixtureServer.populatedEpisodes(),
      )..sdrRendition = shuffledPage;
      await server.start();
    });

    tearDown(() async {
      await server.close();
      await removeOfflineRoot(offlineRoot, [offline]);
    });

    /// Opens the seed episode as a launch would, waits for [page], and does the
    /// same again with the API gone once the page is on the device.
    Future<void> readOnlineThenOffline(
      WidgetTester tester, {
      required Finder page,
      required EncodedImage expected,
      required bool hdr,
    }) async {
      final baseUrl = server.baseUrl;

      Future<void> launch(String key) async {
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
            hdrDisplay: HdrDisplay(hdr),
          ),
        );
        await tester.pump();
        await pumpUntilFound(
          tester,
          page,
          timeout: const Duration(seconds: 30),
        );
      }

      await launch('online');
      final saved = episodePageKey(
        Uri.parse(
          '$baseUrl/images/episodes/'
          '${ConnectFixtureServer.seedEpisodeId}-page-1',
        ),
      );
      await pumpUntilTrueAsync(
        tester,
        () async => await offline.readPage(saved) != null,
        description: 'the page to reach the device',
      );
      final kept = EncodedImage.fromStored((await offline.readPage(saved))!);
      expect(kept.bytes, expected.bytes);
      expect(kept.puzzle?.header, expected.puzzle!.header);

      await server.close();
      await launch('offline');
    }

    testApp('a page is composed of its atlas without a seam', (tester) async {
      for (final (size, tolerance) in const [
        (Size(150, 97), 0.0),
        (Size(61, 53), scaledDownTolerance),
        (Size(411, 300), 0.5),
      ]) {
        await expectComposed(
          shuffledPage,
          wholePage,
          size: size,
          tolerance: tolerance,
        );
      }
    });

    testApp('a page is drawn online and from the device', (tester) async {
      await withFailureScreenshot(tester, 'shuffled-pages', () async {
        await readOnlineThenOffline(
          tester,
          page: find.descendant(
            of: find.byKey(const ValueKey('episode-page-view')),
            matching: find.byWidgetPredicate(
              (widget) =>
                  widget is CustomPaint && widget.painter is PuzzlePainter,
            ),
          ),
          expected: shuffledPage,
          hdr: false,
        );
      });
    });

    group('in HDR', () {
      testApp('a page is drawn online and from the device', (tester) async {
        server.hdrRendition = shuffledPqRendition;
        await withFailureScreenshot(tester, 'shuffled-pages-hdr', () async {
          await readOnlineThenOffline(
            tester,
            page: find.descendant(
              of: find.byKey(const ValueKey('episode-page-view')),
              matching: find.byType(PlatformViewLink),
            ),
            expected: shuffledPqRendition,
            hdr: true,
          );
        });
      });
    }, skip: defaultTargetPlatform != TargetPlatform.android);
  });
}
