import 'dart:io';

import 'package:clock/clock.dart';
import 'package:fixnum/fixnum.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/announcements/dismissed_announcement_store.dart';
import 'package:publira/api/client_surface.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/auth.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/coin.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/notification.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/page.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/subscription.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/tenant.pb.dart' as pb;
import 'package:publira/api/image_cipher.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/account_icon_picker.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/catalog/series_tile.dart';
import 'package:publira/config.dart';
import 'package:publira/content_views/anonymous_id_store.dart';
import 'package:publira/links/external_browser.dart';
import 'package:publira/offline/file_offline_library.dart';
import 'package:publira/purchase/payment_provider_choice.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/ranking_screen.dart';

import '../../test/support/catalog_steps.dart';
import '../../test/support/connect_fixture_server.dart';
import '../../test/support/fake_account_icon_picker.dart';
import '../../test/support/fake_auth.dart';
import '../../test/support/fake_links.dart';
import '../../test/support/fake_purchase.dart';
import '../../test/support/icon_images.dart';
import '../../test/support/pump_until.dart';
import '../../test/support/tap.dart';
import '../../test/support/tooltip.dart';
import '../support/app_steps.dart';
import '../support/artifacts.dart';
import '../support/offline_root.dart';
import '../support/test_app.dart';
import '../support/type_text.dart';

/// The app over the on-device Connect fixture server.
void fixturePublicApi() {
  group('fixture public API', () {
    late ConnectFixtureServer server;
    late Directory offlineRoot;
    late List<FileOfflineLibrary> libraries;

    setUp(() async {
      // Its own directory per test, so no test reads what another one saved.
      offlineRoot = await Directory.systemTemp.createTemp('publira-offline-');
      libraries = [];
      server = ConnectFixtureServer(
        series: ConnectFixtureServer.populatedSeries(),
        details: ConnectFixtureServer.populatedDetails(),
        episodes: ConnectFixtureServer.populatedEpisodes(),
        entitledEpisodes: ConnectFixtureServer.populatedEntitledEpisodes(),
        genres: ConnectFixtureServer.populatedGenres(),
      );
      await server.start();
    });

    tearDown(() async {
      await server.close();
      await removeOfflineRoot(offlineRoot, libraries);
    });

    Future<void> pumpApp(
      WidgetTester tester, {
      String? initialLocation,
      AppConfig? config,
      AuthSession? session,
      FakeCheckoutLauncher? checkoutLauncher,
      FakeIncomingLinks? incomingLinks,
      FakeExternalBrowser? browser,
      AccountIconPicker? iconPicker,
    }) async {
      final offline = FileOfflineLibrary(
        tenantHost: 'localhost',
        root: () async => offlineRoot,
      );
      libraries.add(offline);
      await tester.pumpWidget(
        PubliraApp.fromConfig(
          checkoutLauncher: checkoutLauncher,
          incomingLinks: incomingLinks,
          browser: browser ?? const PluginExternalBrowser(),
          iconPicker: iconPicker,
          config:
              config ??
              AppConfig(
                baseUrl: server.baseUrl,
                tenantHost: 'localhost',
                // The fixture server answers the image routes too, so the
                // reader fetches real bytes over a real socket.
              ),
          router: createAppRouter(
            initialLocation: initialLocation ?? AppRoutes.catalog,
          ),
          store: InMemorySessionStore(session: session),
          dismissedAnnouncements: MemoryDismissedAnnouncementStore(),
          paymentProviderChoice: MemoryPaymentProviderChoiceStore(),
          anonymousIds: MemoryAnonymousIdStore(),
          offline: offline,
        ),
      );
      await tester.pump();
    }

    Future<void> signIn(WidgetTester tester) async {
      await typeText(
        tester,
        find.byKey(const ValueKey('sign-in-email')),
        ConnectFixtureServer.memberEmail,
      );
      await typeText(
        tester,
        find.byKey(const ValueKey('sign-in-password')),
        ConnectFixtureServer.memberPassword,
      );
      await tapReachable(tester, find.byKey(const ValueKey('sign-in-submit')));
    }

    testApp('launches onto a catalog populated from the public API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-launch', () async {
        await pumpApp(tester);
        // The tile rather than the title: the shelves above the list name the
        // same series, and they are answered by reads of their own.
        await pumpUntilCatalogShows(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
        );
        expect(find.text(ConnectFixtureServer.seedTenantName), findsOneWidget);
        expect(find.text(ConnectFixtureServer.seedSeriesTitle), findsWidgets);
      });
    });

    testApp('the shelves of the catalog stand above the whole of it', (
      tester,
    ) async {
      server.rankedSeries = ConnectFixtureServer.populatedRankedSeries();
      await withFailureScreenshot(tester, 'fixture-shelves', () async {
        await pumpApp(tester);
        // Each shelf is answered by a read of its own, so each is waited for
        // on its own.
        await pumpUntilFound(
          tester,
          find.byKey(
            const ValueKey(
              'catalog-ranking-${ConnectFixtureServer.seedSeriesId}',
            ),
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(
            const ValueKey(
              'catalog-new-arrivals-${ConnectFixtureServer.seedSeriesId}',
            ),
          ),
        );

        expect(
          find.byKey(const ValueKey('catalog-ranking-error')),
          findsNothing,
        );
        expect(
          find.byKey(const ValueKey('catalog-new-arrivals-error')),
          findsNothing,
        );
      });
    });

    testApp('opens series detail from the catalog list', (tester) async {
      await withFailureScreenshot(tester, 'fixture-detail', () async {
        await pumpApp(tester);
        await pumpUntilCatalogShows(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
        );
        await tapVisible(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          scrollable: catalogList(),
        );
        await pumpUntilRouteSettled(tester, find.text('2 episodes'));
        // The paid episode's row, below the free one: how far the list has to
        // move to build it depends on how tall the screen is.
        await scrollSeriesTo(tester, find.text('¥500'));

        expect(find.text(ConnectFixtureServer.seedSeriesTitle), findsWidgets);
        expect(
          find.text(ConnectFixtureServer.seedSeriesSynopsis),
          findsOneWidget,
        );
        expect(find.text('2 episodes'), findsOneWidget);
        expect(
          find.text(ConnectFixtureServer.seedEpisodeTitle),
          findsOneWidget,
        );
        expect(find.text('¥500'), findsOneWidget);
      });
    });

    testApp(
      'each episode row draws its own eye-catch, or the cover of its series',
      (tester) async {
        await withFailureScreenshot(
          tester,
          'fixture-episode-eye-catch',
          () async {
            await pumpApp(
              tester,
              initialLocation: AppRoutes.seriesDetailPath(
                ConnectFixtureServer.seedSeriesId,
              ),
            );
            const paidRow = ValueKey(
              'episode-tile-${ConnectFixtureServer.paidEpisodeId}',
            );
            await pumpUntilRouteSettled(tester, find.text('2 episodes'));
            await scrollSeriesTo(tester, find.byKey(paidRow));

            // The paid episode carries artwork of its own, and the app asks
            // image-server for it.
            await pumpUntilTrue(
              tester,
              () => server.imageRequestPaths.any(
                (path) => path.startsWith(
                  '/images/episode-eye-catches/'
                  '${ConnectFixtureServer.paidEpisodeImageId}/landscape/',
                ),
              ),
              description: "the paid episode's own eye-catch to be requested",
            );
            // The free one carries none, and its row stands on the series'
            // cover rather than a gap.
            final freeCover = tester.widget<Image>(
              find.byKey(
                const ValueKey(
                  'episode-cover-${ConnectFixtureServer.seedEpisodeId}',
                ),
              ),
            );
            final image = freeCover.image;
            final provider = image is ResizeImage ? image.imageProvider : image;
            expect(
              (provider as NetworkImage).url,
              contains(
                '/images/series/${ConnectFixtureServer.seedSeriesImageId}'
                '/landscape/',
              ),
            );
          },
        );
      },
    );

    testApp('returns to the catalog with the system back gesture', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-back', () async {
        await pumpApp(tester);
        await pumpUntilCatalogShows(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
        );
        await tapVisible(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          scrollable: catalogList(),
        );
        // The episode count, rather than the heading over the episodes, which
        // the follow controls and the authors above it push off a phone.
        await pumpUntilRouteSettled(tester, find.text('2 episodes'));
        await tapBack(tester);
        // The catalog names the series on its new-arrivals shelf as well as in
        // its list, so the screen that has to be gone is the detail one.
        await pumpUntilRouteSettled(
          tester,
          find.text(ConnectFixtureServer.seedTenantName),
        );
        expect(find.text('Episodes'), findsNothing);
        expect(
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          findsOneWidget,
        );
      });
    });

    testApp('finds a series by part of its title and opens it', (tester) async {
      await withFailureScreenshot(tester, 'fixture-search', () async {
        await pumpApp(tester);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('tab-search')),
        );
        await tapReachable(tester, find.byKey(const ValueKey('tab-search')));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('search-field')),
        );

        await typeText(
          tester,
          find.byKey(const ValueKey('search-field')),
          'Seed Series',
        );
        final tile = find.byKey(
          const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
        );
        await pumpUntilRouteSettled(tester, tile);
        await tapVisible(tester, tile);
        await pumpUntilRouteSettled(tester, find.text('2 episodes'));
        await scrollSeriesTo(
          tester,
          find.text(ConnectFixtureServer.seedEpisodeTitle),
        );

        expect(find.text(ConnectFixtureServer.seedSeriesTitle), findsWidgets);
      });
    });

    testApp('switches tabs and finds each where it was left', (tester) async {
      await withFailureScreenshot(tester, 'fixture-tabs', () async {
        final seriesTile = find.byKey(
          const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
        );
        final tabBar = find.byKey(const ValueKey('tab-bar'));
        await pumpApp(tester);
        await pumpUntilCatalogShows(tester, seriesTile);
        await tapVisible(tester, seriesTile, scrollable: catalogList());
        await pumpUntilRouteSettled(tester, find.text('2 episodes'));

        await tapReachable(tester, find.byKey(const ValueKey('tab-search')));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('search-field')),
        );
        await tapReachable(tester, find.byKey(const ValueKey('tab-library')));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('library-continue-signed-out')),
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('tab-notifications')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('notifications-signed-out')),
        );
        await tapReachable(tester, find.byKey(const ValueKey('tab-account')));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('account-sign-in')),
        );

        // The home tab is still on the series it was left on.
        await tapReachable(tester, find.byKey(const ValueKey('tab-home')));
        await pumpUntilRouteSettled(tester, find.text('2 episodes'));

        // The page takes the whole screen, and the bar is back once the
        // reader leaves it.
        final episode = find.text(ConnectFixtureServer.seedEpisodeTitle);
        await scrollSeriesTo(tester, episode);
        await tapVisible(tester, episode);
        await pumpUntilPagesDrawn(tester);
        expect(tabBar, findsNothing);

        await tapBack(tester);
        await pumpUntilRouteSettled(tester, episode);
        expect(tabBar, findsOneWidget);
      });
    });

    testApp('clearing the keyword takes the results away', (tester) async {
      await withFailureScreenshot(tester, 'fixture-search-cleared', () async {
        await pumpApp(tester, initialLocation: AppRoutes.search);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('search-field')),
        );

        await typeText(
          tester,
          find.byKey(const ValueKey('search-field')),
          'Seed Series',
        );
        await pumpUntilFound(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
        );

        await tapReachable(tester, find.byKey(const ValueKey('search-clear')));
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('search-prompt')),
        );

        expect(
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          findsNothing,
        );
      });
    });

    testApp('finds an author by name and opens their series', (tester) async {
      await withFailureScreenshot(tester, 'fixture-search-author', () async {
        await pumpApp(tester, initialLocation: AppRoutes.search);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('search-field')),
        );

        await typeText(
          tester,
          find.byKey(const ValueKey('search-field')),
          'Seed Author 001',
        );
        final author = find.byKey(const ValueKey('creator-tile-SeedCRTRAAA1'));
        await pumpUntilRouteSettled(tester, author);
        await tapVisible(tester, author);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('creator-body')),
        );

        expect(find.text('Profile text for Seed Author 001'), findsOneWidget);
        expect(
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          findsOneWidget,
        );
      });
    });

    testApp('a genre from the catalog lists the series carrying it', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-genre', () async {
        await pumpApp(tester);
        final genre = find.byKey(const ValueKey('genre-chip-SeedGENRAAA1'));
        await pumpUntilRouteSettled(tester, genre);
        await tapVisible(tester, genre, scrollable: catalogList());
        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
        );

        expect(find.byKey(const ValueKey('genre-body')), findsOneWidget);
        expect(
          find.byKey(const ValueKey('series-tile-series-kitchen')),
          findsNothing,
        );
        final request = server
            .requestsOf(pb.ListPublishedSeriesRequest.new)
            .last;
        expect(request.genrePublicId, 'SeedGENRAAA1');
        expect(request.surface, appClientSurface);
      });
    });

    testApp('a genre opens on the leaders of its week', (tester) async {
      server.genreRankedSeries = {
        'SeedGENRAAA1': ConnectFixtureServer.populatedRankedSeries(),
      };
      await withFailureScreenshot(tester, 'fixture-genre-ranking', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.genreDetailPath('SeedGENRAAA1'),
        );
        final leader = find.byKey(
          const ValueKey('genre-ranking-${ConnectFixtureServer.seedSeriesId}'),
        );
        await pumpUntilRouteSettled(tester, leader);

        expect(find.byKey(const ValueKey('genre-ranking-error')), findsNothing);
        final request = server
            .requestsOf(pb.ListRankedSeriesRequest.new)
            .lastWhere((request) => request.hasGenrePublicId());
        expect(request.genrePublicId, 'SeedGENRAAA1');
        expect(request.period, pb.RankingPeriod.RANKING_PERIOD_WEEKLY);
        expect(request.ageRating, pb.SeriesAgeRating.SERIES_AGE_RATING_ALL);

        await tapVisible(tester, leader);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-detail-body')),
        );
        expect(find.text(ConnectFixtureServer.seedSeriesTitle), findsWidgets);
      });
    });

    testApp('the leaders of a genre lead to the whole of its week', (
      tester,
    ) async {
      server.genreRankedSeries = {
        'SeedGENRAAA1': ConnectFixtureServer.populatedRankedSeries(),
      };
      await withFailureScreenshot(
        tester,
        'fixture-genre-full-ranking',
        () async {
          await pumpApp(
            tester,
            initialLocation: AppRoutes.genreDetailPath('SeedGENRAAA1'),
          );
          final all = find.byKey(const ValueKey('genre-ranking-all'));
          await pumpUntilRouteSettled(tester, all);
          await tapVisible(tester, all);
          await pumpUntilRouteSettled(
            tester,
            find.byKey(
              const ValueKey(
                'ranking-tile-${ConnectFixtureServer.seedSeriesId}',
              ),
            ),
          );

          expect(find.text('Fantasy ranking'), findsOneWidget);
          final request = server
              .requestsOf(pb.ListRankedSeriesRequest.new)
              .lastWhere((request) => request.limit == rankingPageLimit);
          expect(request.genrePublicId, 'SeedGENRAAA1');
          expect(request.period, pb.RankingPeriod.RANKING_PERIOD_WEEKLY);
          expect(request.ageRating, pb.SeriesAgeRating.SERIES_AGE_RATING_ALL);
        },
      );
    });

    testApp('a tag on a series lists the series carrying it', (tester) async {
      await withFailureScreenshot(tester, 'fixture-tag', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        final tag = find.byKey(const ValueKey('series-tag-time-travel'));
        await pumpUntilRouteSettled(tester, tag);
        await tapVisible(tester, tag);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('tag-body')),
        );

        expect(find.text('Time travel'), findsWidgets);
        expect(
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          findsOneWidget,
        );
      });
    });

    testApp('finds a label by name and opens its series', (tester) async {
      await withFailureScreenshot(tester, 'fixture-search-label', () async {
        await pumpApp(tester, initialLocation: AppRoutes.search);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('search-field')),
        );

        await typeText(
          tester,
          find.byKey(const ValueKey('search-field')),
          'Seed Label',
        );
        final label = find.byKey(const ValueKey('label-tile-SeedLABLAAA1'));
        await pumpUntilRouteSettled(tester, label);
        await tapVisible(tester, label);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('label-body')),
        );

        expect(
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          findsOneWidget,
        );
      });
    });

    testApp('pages through every author from the catalog and opens one', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-creators', () async {
        // Two to a page, so the third author arrives on a page of its own.
        server.seriesPageSize = 2;
        await pumpApp(tester);
        await openShelfList(tester, const ValueKey('catalog-creators-all'));
        final third = find.byKey(const ValueKey('creator-tile-SeedCRTRAAA3'));
        await pumpUntilRouteSettled(tester, third);

        expect(
          server
              .requestsOf(pb.ListPublishedCreatorsRequest.new)
              .map((request) => request.token),
          contains('2'),
        );
        await tapVisible(tester, third);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('creator-body')),
        );
        expect(find.text('Seed Author 003'), findsWidgets);
      });
    });

    testApp('lists every label from the catalog and opens one', (tester) async {
      await withFailureScreenshot(tester, 'fixture-labels', () async {
        await pumpApp(tester);
        await openShelfList(tester, const ValueKey('catalog-labels-all'));
        final label = find.byKey(const ValueKey('label-tile-SeedLABLAAA1'));
        await pumpUntilRouteSettled(tester, label);
        await tapVisible(tester, label);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
        );

        expect(find.byKey(const ValueKey('label-body')), findsOneWidget);
        final request = server
            .requestsOf(pb.ListPublishedLabelsRequest.new)
            .last;
        expect(request.surface, appClientSurface);
      });
    });

    testApp(
      'pages through the whole week from the ranking shelf and opens a series',
      (tester) async {
        await withFailureScreenshot(tester, 'fixture-ranking', () async {
          server
            ..rankedSeries = ConnectFixtureServer.populatedRankedSeries()
            // One to a page, so the second position arrives on a page of its
            // own.
            ..rankedSeriesPageSize = 1;
          await pumpApp(tester);
          await openShelfList(tester, const ValueKey('catalog-ranking-all'));
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('ranking-tile-series-kitchen')),
          );

          final pages = server
              .requestsOf(pb.ListRankedSeriesRequest.new)
              .where((request) => request.limit == rankingPageLimit);
          expect(
            pages.map((request) => request.hasToken() ? request.token : null),
            [null, '1'],
          );
          for (final page in pages) {
            expect(page.period, pb.RankingPeriod.RANKING_PERIOD_WEEKLY);
            expect(page.ageRating, pb.SeriesAgeRating.SERIES_AGE_RATING_ALL);
            expect(page.surface, appClientSurface);
          }

          await tapVisible(
            tester,
            find.byKey(
              const ValueKey(
                'ranking-tile-${ConnectFixtureServer.seedSeriesId}',
              ),
            ),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('series-detail-body')),
          );
          expect(find.text(ConnectFixtureServer.seedSeriesTitle), findsWidgets);
        });
      },
    );

    testApp('opens the reader on a free episode body', (tester) async {
      await withFailureScreenshot(tester, 'fixture-viewer', () async {
        await pumpApp(
          tester,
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
          find.text('1 / ${ConnectFixtureServer.seedEpisodePageCount}'),
          findsOneWidget,
        );
        // The page request is issued once the reader is on screen, so wait for
        // it instead of reading the header on the frame the viewer appears.
        await pumpUntilTrue(
          tester,
          () => server.lastImageRequestHeaders != null,
          description: 'an image-server request',
        );
        expect(
          server.lastImageRequestHeaders?.value('x-forwarded-host'),
          'localhost',
        );
        // Nobody is signed in, so the fixture encrypts this page under the
        // media token on its own URL, the way image-server does for a free
        // body. A frame on screen is therefore proof the device derived the
        // key from that token rather than drawing what it was sent.
        expect(server.lastImageRequestHeaders?.value('authorization'), isNull);
        await pumpUntilTrue(
          tester,
          () => tester
              .widgetList<RawImage>(find.byType(RawImage))
              .any((raw) => raw.image != null),
          description: 'a decrypted page to reach the screen',
        );
        expect(find.byKey(const ValueKey('episode-page-error')), findsNothing);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a paid episode turns its preview pages to the purchase gate', (
      tester,
    ) async {
      const paidEpisodeId = ConnectFixtureServer.paidEpisodeId;
      server.episodes[paidEpisodeId]!.previewPages.addAll([
        for (
          var page = 1;
          page <= ConnectFixtureServer.seedEpisodePageCount;
          page++
        )
          pb.EpisodeImage(
            id: '$paidEpisodeId-page-$page',
            imageUrl:
                '/images/episodes/$paidEpisodeId-page-$page'
                '?$mediaTokenQueryParam='
                '${ConnectFixtureServer.freeEpisodeMediaToken}',
            contentType: 'image/png',
            displayOrder: page,
            width: 800,
            height: 1200,
          ),
      ]);
      await withFailureScreenshot(tester, 'fixture-viewer-preview', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            paidEpisodeId,
          ),
        );
        // The preview's pages are fetched and decrypted as a free body's.
        await pumpUntilPagesDrawn(tester);
        const total = ConnectFixtureServer.seedEpisodePageCount;
        expect(find.text('1 / $total'), findsOneWidget);
        expect(find.byKey(const ValueKey('episode-locked')), findsNothing);

        for (var page = 2; page <= total; page++) {
          await tester.tap(find.byKey(const ValueKey('episode-next-page')));
          await pumpUntilFound(tester, find.text('$page / $total'));
          await pumpUntilNoPendingFrameCallbacks(tester);
        }
        await tester.tap(find.byKey(const ValueKey('episode-next-page')));
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-locked')),
        );
        expect(find.text('The preview ends here'), findsOneWidget);
        expect(find.text('Sign in'), findsWidgets);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a free body draws while the server encrypts nothing', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-viewer-plain', () async {
        // What a server instance a rolling deploy has not replaced
        // yet answers with: the image itself, under no stream to reverse.
        server.encryptImages = false;
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );

        await pumpUntilTrue(
          tester,
          () => tester
              .widgetList<RawImage>(find.byType(RawImage))
              .any((raw) => raw.image != null),
          description: 'a page to reach the screen',
        );
        expect(find.byKey(const ValueKey('episode-page-error')), findsNothing);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a free body draws while the server knows no AES', (tester) async {
      await withFailureScreenshot(tester, 'fixture-viewer-xor', () async {
        server.encryptImagesWithAes = false;
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilPagesDrawn(tester);

        expect(find.byKey(const ValueKey('episode-page-error')), findsNothing);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('turns to the next page from the reader controls', (tester) async {
      await withFailureScreenshot(tester, 'fixture-viewer-next', () async {
        await pumpApp(
          tester,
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
        await pumpUntilFound(
          tester,
          find.text('2 / ${ConnectFixtureServer.seedEpisodePageCount}'),
        );
        // The page number turns over halfway through the animation, so the
        // reader is still scrolling here and the incoming page's image is
        // still waiting on a frame callback.
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a paid episode stays locked without a purchase', (tester) async {
      await withFailureScreenshot(tester, 'fixture-viewer-locked', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-locked')),
        );
      });
    });

    testApp('signing in unlocks a paid episode body', (tester) async {
      await withFailureScreenshot(tester, 'fixture-sign-in-unlock', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('episode-locked')),
        );

        await tapReachable(tester, find.text('Sign in'));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );
        await signIn(tester);

        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );
        expect(
          find.text('1 / ${ConnectFixtureServer.seedEpisodePageCount}'),
          findsOneWidget,
        );
        await pumpUntilTrue(
          tester,
          () =>
              server.lastImageRequestHeaders?.value('authorization') ==
              'Bearer ${ConnectFixtureServer.memberAccessToken}',
          description: 'an authorized image-server request',
        );
        // The fixture answers an authorized page the way image-server does
        // for an entitled body: encrypted. A frame on screen is therefore
        // proof the device decrypted it rather than drawing what it was sent.
        await pumpUntilTrue(
          tester,
          () => tester
              .widgetList<RawImage>(find.byType(RawImage))
              .any((raw) => raw.image != null),
          description: 'a decrypted page to reach the screen',
        );
        expect(find.byKey(const ValueKey('episode-page-error')), findsNothing);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('signing out locks the paid episode again', (tester) async {
      await withFailureScreenshot(tester, 'fixture-sign-out-lock', () async {
        final seriesTile = find.byKey(
          const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
        );
        final paidEpisode = find.byKey(
          const ValueKey('episode-tile-${ConnectFixtureServer.paidEpisodeId}'),
        );

        // Every step here taps what the step before it opened, so each one
        // waits for its screen's route to come to rest and then for the frame
        // callbacks the reader's images leave behind.
        Future<void> settleOn(Finder finder) async {
          await pumpUntilRouteSettled(tester, finder);
          await pumpUntilNoPendingFrameCallbacks(tester);
        }

        /// The catalog, scrolled down to the series the steps open.
        ///
        /// Signing in, signing out, and coming back from the reader each make
        /// the shelves above the list read again — continue reading and the
        /// recommendations are the reader's own — and one that finishes after
        /// the tile was found can push it out of what the list keeps built.
        /// Every tap on the tile is therefore given the list to find it again.
        Future<void> settleOnCatalog() async {
          await pumpUntilCatalogShows(tester, seriesTile);
          await pumpUntilNoPendingFrameCallbacks(tester);
        }

        /// The series screen, scrolled down to the paid episode it opens.
        Future<void> settleOnPaidEpisode() async {
          await settleOn(find.text('2 episodes'));
          await scrollSeriesTo(tester, paidEpisode);
          await pumpUntilNoPendingFrameCallbacks(tester);
        }

        await pumpApp(tester, initialLocation: AppRoutes.signIn);
        await settleOn(find.byKey(const ValueKey('sign-in-submit')));
        await signIn(tester);
        await settleOnCatalog();

        await tapVisible(tester, seriesTile, scrollable: catalogList());
        await settleOnPaidEpisode();
        await tapVisible(tester, paidEpisode);
        await settleOn(find.byKey(const ValueKey('episode-page-view')));

        // The series screen is laid out without the tab bar while the reader
        // slides over it, and keeps the shorter offset that clamps it to, so
        // the paid episode is scrolled to again.
        await tapBack(tester);
        await settleOnPaidEpisode();
        await tapBack(tester);
        await settleOnCatalog();

        await tapReachable(tester, find.byKey(const ValueKey('tab-account')));
        await settleOn(find.byKey(const ValueKey('account-name')));
        await tapVisible(
          tester,
          find.byKey(const ValueKey('account-sign-out')),
          scrollable: accountList(),
        );
        await settleOn(find.text('You are not signed in.'));
        await tapReachable(tester, find.byKey(const ValueKey('tab-home')));
        await settleOnCatalog();

        await tapVisible(tester, seriesTile, scrollable: catalogList());
        await settleOnPaidEpisode();
        await tapVisible(tester, paidEpisode);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-locked')),
        );
      });
    });

    testApp('a purchase made in the browser opens the episode', (tester) async {
      server
        ..acceptsPayments = true
        ..entitledEpisodes = const {};
      final links = FakeIncomingLinks();
      addTearDown(links.close);
      // The browser: the payment goes through, the webhook records it, and
      // the success page hands the reader back through the app link.
      final launcher = _BrowserThatPays(() {
        server.entitledEpisodes =
            ConnectFixtureServer.populatedEntitledEpisodes();
        links.deliver(
          Uri.parse(
            'https://localhost/en/checkout/return'
            '?episode=${ConnectFixtureServer.paidEpisodeId}&status=success',
          ),
        );
      });
      await withFailureScreenshot(tester, 'fixture-purchase', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
          session: memberSession(),
          checkoutLauncher: launcher,
          incomingLinks: links,
        );
        final buy = find.byKey(
          const ValueKey('episode-buy-${ConnectFixtureServer.paidEpisodeId}'),
        );
        await pumpUntilRouteSettled(tester, buy);

        await tapReachable(tester, buy);
        await pumpUntilPagesDrawn(tester);

        expect(launcher.opened, [
          ConnectFixtureServer.checkoutUrlFor(
            ConnectFixtureServer.paidEpisodeId,
          ),
        ]);
        expect(
          server.requestsOf(pb.StartEpisodeCheckoutRequest.new).single.client,
          pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a reader picks the payment provider before buying an episode', (
      tester,
    ) async {
      server
        ..acceptsPayments = true
        ..entitledEpisodes = const {}
        ..paymentProviders = [
          pb.TenantPaymentProvider(id: 'stripe', displayName: 'Stripe'),
          pb.TenantPaymentProvider(id: 'payjp', displayName: 'PAY.JP'),
        ];
      final launcher = FakeCheckoutLauncher();
      await withFailureScreenshot(tester, 'fixture-provider-choice', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
          session: memberSession(),
          checkoutLauncher: launcher,
        );
        final buy = find.byKey(
          const ValueKey('episode-buy-${ConnectFixtureServer.paidEpisodeId}'),
        );
        await pumpUntilRouteSettled(tester, buy);

        await tapReachable(tester, buy);
        final payjp = find.byKey(const ValueKey('payment-provider-payjp'));
        await pumpUntilRouteSettled(tester, payjp);
        await tester.tap(payjp);
        await tester.pump();
        await tester.tap(
          find.byKey(const ValueKey('payment-provider-continue')),
        );
        await pumpUntilTrue(tester, () => launcher.opened.isNotEmpty);

        expect(launcher.opened, [
          ConnectFixtureServer.checkoutUrlFor(
            ConnectFixtureServer.paidEpisodeId,
            provider: 'payjp',
          ),
        ]);
        expect(
          server.requestsOf(pb.StartEpisodeCheckoutRequest.new).single.provider,
          'payjp',
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a tenant with a tax rate says so on a price', (tester) async {
      server
        ..acceptsPayments = true
        ..entitledEpisodes = const {}
        ..invoice = pb.TenantInvoiceDetails(taxRateBps: 1000);
      await withFailureScreenshot(tester, 'fixture-tax-price', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
          session: memberSession(),
        );
        final buy = find.byKey(
          const ValueKey('episode-buy-${ConnectFixtureServer.paidEpisodeId}'),
        );
        await pumpUntilRouteSettled(tester, buy);

        expect(
          find.descendant(of: buy, matching: find.textContaining('incl. tax')),
          findsOne,
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a purchase states its tax and who charged it', (tester) async {
      pb.MyPurchase purchase(String id, {pb.InAppPurchaseStore? store}) =>
          pb.MyPurchase(
            id: id,
            episode: pb.Episode(
              publicId: ConnectFixtureServer.paidEpisodeId,
              title: 'Seed Episode 001-10',
              orderIndex: 10,
            ),
            series: pb.Series(
              publicId: ConnectFixtureServer.seedSeriesId,
              title: 'Seed Series 001',
            ),
            priceAtPurchase: 500,
            currency: 'JPY',
            isActive: true,
            taxRateBps: 1000,
            taxAmount: 46,
            inAppPurchaseStore: store,
          );
      server
        ..invoice = pb.TenantInvoiceDetails(
          taxRateBps: 1000,
          legalName: 'Seed Publishing LLC',
          registrationNumber: 'T1234567890123',
        )
        ..myPurchases = [
          purchase('purchase-site'),
          purchase(
            'purchase-store',
            store: pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
          ),
        ];
      await withFailureScreenshot(tester, 'fixture-tax-purchase', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.accountPurchases,
          session: memberSession(),
        );
        final site = find.byKey(const ValueKey('purchase-tax-purchase-site'));
        await pumpUntilRouteSettled(
          tester,
          find.descendant(
            of: site,
            matching: find.textContaining('T1234567890123'),
          ),
        );

        expect(
          find.descendant(
            of: find.byKey(const ValueKey('purchase-tax-purchase-store')),
            matching: find.text('Tax included ¥46 (10%)'),
          ),
          findsOne,
        );
        expect(
          find.byKey(const ValueKey('purchase-store-receipt-purchase-store')),
          findsOne,
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a tip given in the browser thanks the reader', (tester) async {
      const total = ConnectFixtureServer.seedEpisodePageCount;
      server
        ..acceptsPayments = true
        ..episodes = ConnectFixtureServer.populatedEpisodes()
        ..episodes[ConnectFixtureServer.seedEpisodeId]!.tipAmounts.addAll([
          300,
          1000,
        ]);
      final links = FakeIncomingLinks();
      addTearDown(links.close);
      // The browser: the payment goes through and the success page hands the
      // reader back through the app link, naming the amount given.
      final launcher = _BrowserThatPays(() {
        links.deliver(
          Uri.parse(
            'https://localhost/en/checkout/return'
            '?episode=${ConnectFixtureServer.seedEpisodeId}&tip=300'
            '&status=success',
          ),
        );
      });
      await withFailureScreenshot(tester, 'fixture-tip', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
          session: memberSession(),
          checkoutLauncher: launcher,
          incomingLinks: links,
        );
        await pumpUntilPagesDrawn(tester);
        await turnPastLastPage(tester, pageCount: total);
        final tip = find.byKey(const ValueKey('episode-end-tip'));
        await pumpUntilFound(tester, tip);

        await tapReachable(tester, tip);
        final amount = find.byKey(const ValueKey('tip-amount-300'));
        await pumpUntilRouteSettled(tester, amount);
        await tapReachable(tester, amount);
        await pumpUntilFound(
          tester,
          find.text(
            'Thank you for your tip. It goes to the Authors of this episode.',
          ),
        );

        expect(launcher.opened, [
          ConnectFixtureServer.tipCheckoutUrlFor(
            ConnectFixtureServer.seedEpisodeId,
            300,
          ),
        ]);
        final request = server
            .requestsOf(pb.StartTipCheckoutRequest.new)
            .single;
        expect(request.amount, 300);
        expect(
          request.client,
          pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a volume bought in the browser opens every episode in it', (
      tester,
    ) async {
      const volumeId = 'VOLUME000001';
      final volumeInternalId = ConnectFixtureServer.internalIdOf(volumeId);
      server
        ..acceptsPayments = true
        ..entitledEpisodes = const {}
        ..details = {
          ConnectFixtureServer.seedSeriesId:
              ConnectFixtureServer.populatedDetails()[ConnectFixtureServer
                    .seedSeriesId]!
                ..volumes.add(
                  pb.Volume(
                    id: volumeInternalId,
                    publicId: volumeId,
                    title: 'Seed Volume 1',
                    orderIndex: 1,
                    price: 400,
                    episodeIds: [
                      ConnectFixtureServer.internalIdOf(
                        ConnectFixtureServer.paidEpisodeId,
                      ),
                    ],
                  ),
                ),
        };
      final links = FakeIncomingLinks();
      addTearDown(links.close);
      // The browser: the payment goes through, the webhook records the volume,
      // which opens the episode it holds, and the success page hands the
      // reader back to the series through the app link.
      final launcher = _BrowserThatPays(() {
        server
          ..entitledEpisodes = ConnectFixtureServer.populatedEntitledEpisodes()
          ..ownedEpisodes = {ConnectFixtureServer.paidEpisodeId};
        links.deliver(
          Uri.parse(
            'https://localhost/en/checkout/return'
            '?series=${ConnectFixtureServer.seedSeriesId}'
            '&volume=$volumeId&status=success',
          ),
        );
      });
      await withFailureScreenshot(tester, 'fixture-volume-purchase', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
          session: memberSession(),
          checkoutLauncher: launcher,
          incomingLinks: links,
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-detail-body')),
        );
        // The card is drawn from the series; its purchase waits on what the
        // reader holds.
        await scrollSeriesTo(
          tester,
          find.byKey(const ValueKey('series-volume-$volumeId')),
        );
        final buy = find.byKey(const ValueKey('volume-buy-$volumeId'));
        await pumpUntilFound(tester, buy);

        await tapVisible(tester, buy);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('series-checkout-complete')),
        );
        // The return takes the list back up to the notice.
        await scrollSeriesTo(
          tester,
          find.byKey(const ValueKey('series-volume-$volumeId')),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('volume-owned-$volumeId')),
        );

        expect(launcher.opened, [
          ConnectFixtureServer.checkoutUrlFor(volumeInternalId),
        ]);
        final request = server
            .requestsOf(pb.StartVolumeCheckoutRequest.new)
            .single;
        expect(
          request.client,
          pb.StartEpisodeCheckoutRequest_Client.CLIENT_MOBILE,
        );
        expect(request.volumeId, volumeInternalId);

        final paidEpisode = find.byKey(
          const ValueKey('episode-tile-${ConnectFixtureServer.paidEpisodeId}'),
        );
        await scrollSeriesTo(tester, paidEpisode);
        await tapVisible(tester, paidEpisode);
        await pumpUntilPagesDrawn(tester);
        // The wait the return started ends while the episode is open.
        for (final delay in checkoutConfirmationDelays) {
          await tester.pump(delay);
        }
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('the bookstores selling a volume open in the browser', (
      tester,
    ) async {
      const volumeId = 'VOLUME000001';
      server.details = {
        ConnectFixtureServer.seedSeriesId:
            ConnectFixtureServer.populatedDetails()[ConnectFixtureServer
                  .seedSeriesId]!
              ..volumes.add(
                pb.Volume(
                  id: ConnectFixtureServer.internalIdOf(volumeId),
                  publicId: volumeId,
                  title: 'Seed Volume 1',
                  orderIndex: 1,
                  price: 400,
                  episodeIds: [
                    ConnectFixtureServer.internalIdOf(
                      ConnectFixtureServer.paidEpisodeId,
                    ),
                  ],
                  bookstoreLinks: [
                    pb.BookstoreLink(
                      label: 'Bookstore A',
                      url: 'https://books.example.com/seed-volume-1',
                    ),
                    pb.BookstoreLink(
                      label: 'Bookstore B',
                      url: 'https://shop.example.net/seed-volume-1',
                    ),
                  ],
                ),
              ),
      };
      final browser = FakeExternalBrowser();
      await withFailureScreenshot(tester, 'fixture-bookstore-links', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
          browser: browser,
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-detail-body')),
        );
        final bookstoreB = find.byKey(
          const ValueKey('volume-bookstore-link-$volumeId-1'),
        );
        await scrollSeriesTo(tester, bookstoreB);

        await tapVisible(tester, bookstoreB);
        await pumpUntilTrue(tester, () => browser.opened.isNotEmpty);

        expect(browser.opened, [
          Uri.parse('https://shop.example.net/seed-volume-1'),
        ]);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    /// The seed series offering wait-for-free, its paid episode locked to the
    /// member until a ticket opens it.
    void offerWaitFree() {
      final detail =
          ConnectFixtureServer.populatedDetails()[ConnectFixtureServer
              .seedSeriesId]!;
      server
        ..details = {
          ConnectFixtureServer.seedSeriesId: detail
            ..waitFree = pb.WaitFreeRule(rechargeHours: 23, accessHours: 72),
        }
        ..entitledEpisodes = const {};
    }

    testApp('a member opens a paid episode with their wait-for-free ticket', (
      tester,
    ) async {
      offerWaitFree();
      await withFailureScreenshot(tester, 'fixture-wait-free', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
          session: memberSession(),
        );
        final use = find.byKey(const ValueKey('episode-wait-free-use'));
        await pumpUntilRouteSettled(tester, use);

        await tapReachable(tester, use);
        await pumpUntilPagesDrawn(tester);

        expect(server.ticketsUsed, [ConnectFixtureServer.paidEpisodeId]);
        expect(
          server.requestsOf(pb.UseTicketRequest.new).single.surface,
          pb.ClientSurface.CLIENT_SURFACE_APP,
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a member whose ticket is recharging is counted down to it', (
      tester,
    ) async {
      offerWaitFree();
      // Spent on the site, which the API answers the app with as well.
      server.ticketState = pb.GetMyTicketStateResponse(
        nextAvailableAt: clock
            .now()
            .toUtc()
            .add(const Duration(hours: 5))
            .toIso8601String(),
      );
      await withFailureScreenshot(
        tester,
        'fixture-wait-free-recharging',
        () async {
          await pumpApp(
            tester,
            initialLocation: AppRoutes.episodeViewerPath(
              ConnectFixtureServer.seedSeriesId,
              ConnectFixtureServer.paidEpisodeId,
            ),
            session: memberSession(),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('wait-free-recharging')),
          );

          expect(
            find.textContaining('Your next free ticket is ready in 4:'),
            findsOneWidget,
          );
          expect(
            find.byKey(const ValueKey('episode-wait-free-use')),
            findsNothing,
          );
        },
      );
    });

    testApp('rejected credentials keep the reader on the form', (tester) async {
      await withFailureScreenshot(tester, 'fixture-sign-in-error', () async {
        await pumpApp(tester, initialLocation: AppRoutes.signIn);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );

        await typeText(
          tester,
          find.byKey(const ValueKey('sign-in-email')),
          ConnectFixtureServer.memberEmail,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-in-password')),
          'wrong-password',
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );

        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('sign-in-error')),
        );
        expect(invalidCredentialsError(), findsOneWidget);
      });
    });

    testApp('a reader signs up, opens the confirmation link, and signs in', (
      tester,
    ) async {
      const email = 'new-reader@example.test';
      const password = 'new-reader-password';
      // The mailbox: the confirmation link the API would have sent arrives
      // as an app link, the way the OS hands one over on a tap.
      final links = FakeIncomingLinks();
      addTearDown(links.close);
      await withFailureScreenshot(tester, 'fixture-sign-up', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.signUp,
          incomingLinks: links,
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-up-submit')),
        );

        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-name')),
          'New Reader',
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-email')),
          email,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-password')),
          password,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-password-confirm')),
          password,
        );
        await tapVisible(tester, find.byKey(const ValueKey('sign-up-submit')));
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('sign-up-pending')),
        );

        links.deliver(
          Uri.parse(
            'https://localhost/en/verify'
            '?token=${ConnectFixtureServer.verificationToken}',
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('verify-email-verified')),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('verify-email-sign-in')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-in-email')),
          email,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-in-password')),
          password,
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );

        await pumpUntilFound(tester, signedInAccountEntry());
        // The first frame after signing in proves nothing about the session:
        // the screens it opens are still to read the new account, and a read
        // the API refused would sign the reader back out.
        await tester.scrollUntilVisible(
          find.byKey(const ValueKey(('account-data-export', 'none'))),
          300,
          scrollable: accountList(),
        );
        expect(signedInAccountEntry(), findsOneWidget);
        expect(server.signups[email]!.verified, isTrue);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('an unconfirmed address is sent a fresh confirmation link', (
      tester,
    ) async {
      const email = 'unconfirmed@example.test';
      const password = 'unconfirmed-password';
      await withFailureScreenshot(tester, 'fixture-resend', () async {
        await pumpApp(tester, initialLocation: AppRoutes.signUp);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-up-submit')),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-name')),
          'Unconfirmed Reader',
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-email')),
          email,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-password')),
          password,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-password-confirm')),
          password,
        );
        await tapVisible(tester, find.byKey(const ValueKey('sign-up-submit')));
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('sign-up-pending')),
        );

        // The first mail never arrived, so the reader asks for another.
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-up-pending-resend')),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('sign-up-pending-resent')),
        );

        expect(
          server
              .requestsOf(pb.RequestEmailVerificationRequest.new)
              .single
              .email,
          email,
        );
      });
    });

    testApp('signing in before confirming says to open the mail', (
      tester,
    ) async {
      const email = 'waiting@example.test';
      const password = 'waiting-password';
      server.signups[email] = FixtureSignup(
        name: 'Waiting Reader',
        password: password,
        birthDate: '',
      );
      await withFailureScreenshot(
        tester,
        'fixture-unverified-sign-in',
        () async {
          await pumpApp(tester, initialLocation: AppRoutes.signIn);
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('sign-in-submit')),
          );

          await typeText(
            tester,
            find.byKey(const ValueKey('sign-in-email')),
            email,
          );
          await typeText(
            tester,
            find.byKey(const ValueKey('sign-in-password')),
            password,
          );
          await tapReachable(
            tester,
            find.byKey(const ValueKey('sign-in-submit')),
          );
          await pumpUntilFound(
            tester,
            find.byKey(const ValueKey('sign-in-resend-verification')),
          );

          expect(
            find.text(
              'Your email address has not been confirmed yet. '
              'Open the link in the confirmation email.',
            ),
            findsOneWidget,
          );
        },
      );
    });

    testApp('a member who forgot their password sets a new one and signs in', (
      tester,
    ) async {
      const newPassword = 'replaced-member-password';
      // The mailbox: the reset link the API would have sent arrives as an
      // app link, the way the OS hands one over on a tap.
      final links = FakeIncomingLinks();
      addTearDown(links.close);
      await withFailureScreenshot(tester, 'fixture-password-reset', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.signIn,
          incomingLinks: links,
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-in-email')),
          ConnectFixtureServer.memberEmail,
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-in-forgot-password')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('reset-password-submit')),
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('reset-password-submit')),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('reset-password-sent')),
        );
        expect(
          server.requestsOf(pb.RequestPasswordResetRequest.new).single.email,
          ConnectFixtureServer.memberEmail,
        );

        links.deliver(
          Uri.parse(
            'https://localhost/ja/confirm-password'
            '?token=${ConnectFixtureServer.passwordResetToken}',
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('confirm-password-submit')),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('confirm-password-password')),
          newPassword,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('confirm-password-password-confirm')),
          newPassword,
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('confirm-password-submit')),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('confirm-password-done')),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('confirm-password-sign-in')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-in-email')),
          ConnectFixtureServer.memberEmail,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-in-password')),
          newPassword,
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );

        await pumpUntilFound(tester, signedInAccountEntry());
        expect(server.memberCurrentPassword, newPassword);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp(
      'a member renames the account and changes the password in the app',
      (tester) async {
        const newPassword = 'replaced-member-password';
        await withFailureScreenshot(tester, 'fixture-account-edit', () async {
          await pumpApp(tester, initialLocation: AppRoutes.signIn);
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('sign-in-submit')),
          );
          await signIn(tester);
          await pumpUntilFound(tester, signedInAccountEntry());
          await tapReachable(tester, find.byKey(const ValueKey('tab-account')));
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('account-name')),
          );

          await tapReachable(
            tester,
            find.byKey(const ValueKey('account-name')),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('edit-name-submit')),
          );
          await typeText(
            tester,
            find.byKey(const ValueKey('edit-name-name')),
            'Renamed Member',
          );
          await tapReachable(
            tester,
            find.byKey(const ValueKey('edit-name-submit')),
          );
          await pumpUntilRouteSettled(
            tester,
            find.descendant(
              of: find.byKey(const ValueKey('account-name')),
              matching: find.text('Renamed Member'),
            ),
          );
          expect(server.memberCurrentName, 'Renamed Member');

          await tapVisible(
            tester,
            find.byKey(const ValueKey('account-change-password')),
            scrollable: accountList(),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('change-password-submit')),
          );
          await typeText(
            tester,
            find.byKey(const ValueKey('change-password-current')),
            ConnectFixtureServer.memberPassword,
          );
          await typeText(
            tester,
            find.byKey(const ValueKey('change-password-new')),
            newPassword,
          );
          await typeText(
            tester,
            find.byKey(const ValueKey('change-password-confirm')),
            newPassword,
          );
          await tapReachable(
            tester,
            find.byKey(const ValueKey('change-password-submit')),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('account-change-password')),
          );
          expect(server.memberCurrentPassword, newPassword);

          // The change ended the token the member signed in with, so a
          // request that still goes through proves the app moved to the one
          // the API handed back.
          await tapVisible(
            tester,
            find.byKey(const ValueKey('account-change-email')),
            scrollable: accountList(),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('change-email-current')),
          );
          expect(find.text(ConnectFixtureServer.memberEmail), findsOneWidget);
          await pumpUntilNoPendingFrameCallbacks(tester);
        });
      },
    );

    testApp('a member uploads, replaces, and removes the icon in the app', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-account-icon', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.signIn,
          iconPicker: FakeAccountIconPicker([
            pngIcon(),
            webpIcon(WebpForm.extended, width: 640, height: 480),
          ]),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );
        await signIn(tester);
        await pumpUntilFound(tester, signedInAccountEntry());
        await tapReachable(tester, find.byKey(const ValueKey('tab-account')));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('account-icon-fallback')),
        );

        final upload = find.byKey(const ValueKey('account-icon-upload'));
        await tapReachable(tester, upload);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('account-icon')),
        );
        expect(server.iconUploads.single.contentType, 'image/png');
        final uploaded = server.memberIconPath;
        expect(uploaded, isNotNull);

        await tapReachable(tester, upload);
        await pumpUntilTrue(
          tester,
          () => server.iconUploads.length == 2,
          description: 'the replacing upload',
        );
        expect(server.iconUploads.last.contentType, 'image/webp');
        expect(server.memberIconPath, isNot(uploaded));

        // The controls stay off until the app has taken the API's answer.
        final remove = find.byKey(const ValueKey('account-icon-remove'));
        await pumpUntilTrue(
          tester,
          () => tester.widget<TextButton>(remove).onPressed != null,
          description: 'the replaced icon taken',
        );
        await tapReachable(tester, remove);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('account-icon-fallback')),
        );
        expect(server.iconRemovals, 1);
        expect(server.memberIconPath, isNull);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a member picks a preset icon the tenant offers in the app', (
      tester,
    ) async {
      server
        ..readerIconPolicy = pb.ReaderIconPolicy.READER_ICON_POLICY_PRESET
        ..readerIconPresets = [
          ConnectFixtureServer.readerIconPreset('preset-a'),
          ConnectFixtureServer.readerIconPreset('preset-b'),
        ];
      await withFailureScreenshot(
        tester,
        'fixture-account-icon-preset',
        () async {
          await pumpApp(
            tester,
            initialLocation: AppRoutes.signIn,
            iconPicker: FakeAccountIconPicker([]),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('sign-in-submit')),
          );
          await signIn(tester);
          await pumpUntilFound(tester, signedInAccountEntry());
          await tapReachable(tester, find.byKey(const ValueKey('tab-account')));
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('account-icon-presets')),
          );
          // The tenant takes no upload, so the app offers none.
          expect(
            find.byKey(const ValueKey('account-icon-upload')),
            findsNothing,
          );

          await tapReachable(
            tester,
            find.byKey(const ValueKey(('account-icon-preset', 'preset-b'))),
          );
          await pumpUntilFound(
            tester,
            find.byKey(const ValueKey('account-icon')),
          );
          expect(server.iconSelections, ['preset-b']);
          expect(server.memberIconPresetId, 'preset-b');
          expect(server.iconUploads, isEmpty);
          await pumpUntilNoPendingFrameCallbacks(tester);
        },
      );
    });

    testApp('an email change is requested and its link opens the app', (
      tester,
    ) async {
      final links = FakeIncomingLinks();
      addTearDown(links.close);
      await withFailureScreenshot(tester, 'fixture-email-change', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.signIn,
          incomingLinks: links,
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );
        await signIn(tester);
        await pumpUntilFound(tester, signedInAccountEntry());
        await tapReachable(tester, find.byKey(const ValueKey('tab-account')));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('account-change-email')),
        );
        await tapVisible(
          tester,
          find.byKey(const ValueKey('account-change-email')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('change-email-submit')),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('change-email-new')),
          'moved@example.com',
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('change-email-password')),
          ConnectFixtureServer.memberPassword,
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('change-email-submit')),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('change-email-requested')),
        );
        expect(server.requestedEmailChanges, ['moved@example.com']);

        links.deliver(
          Uri.parse(
            'https://localhost/en/confirm-email'
            '?token=${ConnectFixtureServer.emailChangeToken}',
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.text('Your email address has been changed.'),
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('deleting the account signs the device out for good', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-account-delete', () async {
        server
          ..mySubscription = pb.Subscription(
            plan: pb.SubscriptionPlan(name: 'Unlimited'),
            status: pb.SubscriptionStatus.SUBSCRIPTION_STATUS_ACTIVE,
            store: pb.InAppPurchaseStore.IN_APP_PURCHASE_STORE_GOOGLE_PLAY,
          )
          ..coinSettings = pb.CoinSettings(coinName: 'Points')
          ..coinBalance = pb.CoinBalance(coins: Int64(120), coinName: 'Points');
        await pumpApp(tester, initialLocation: AppRoutes.signIn);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );
        await signIn(tester);
        await pumpUntilFound(tester, signedInAccountEntry());
        await tapReachable(tester, find.byKey(const ValueKey('tab-account')));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('account-name')),
        );
        await tapVisible(
          tester,
          find.byKey(const ValueKey('account-delete')),
          scrollable: accountList(),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('delete-account-submit')),
        );
        expect(
          find.byKey(const ValueKey('delete-account-manage-subscription')),
          findsOneWidget,
        );
        expect(
          find.text('Your balance of 120 Points is lost.'),
          findsOneWidget,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('delete-account-password')),
          ConnectFixtureServer.memberPassword,
        );
        // The keyboard the password field opened can cover the button.
        await tapVisible(
          tester,
          find.byKey(const ValueKey('delete-account-submit')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('delete-account-confirm-delete')),
        );
        expect(server.memberDeleted, isFalse);

        await tapReachable(
          tester,
          find.byKey(const ValueKey('delete-account-confirm-delete')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.text(
            'Your account has been deleted. Thank you for using the site.',
          ),
        );
        expect(server.memberDeleted, isTrue);
        // The catalog's account entry leads to sign-in once nobody is.
        expect(
          find.descendant(
            of: find.byKey(const ValueKey('tab-account')),
            matching: find.byIcon(Icons.person_outline),
          ),
          findsOneWidget,
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp(
      'a reader turns on multi-factor authentication and signs in with its code and a recovery code',
      (tester) async {
        await withFailureScreenshot(tester, 'fixture-two-step', () async {
          await pumpApp(tester, initialLocation: AppRoutes.account);
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('account-sign-in')),
          );
          await signInFromAccount(
            tester,
            email: ConnectFixtureServer.memberEmail,
          );

          await turnOnTwoStepAndSignInWithIt(
            tester,
            email: ConnectFixtureServer.memberEmail,
            codeFor: (_, _) => ConnectFixtureServer.mfaCode,
          );

          expect(server.memberMfaEnabled, isTrue);
          expect(server.memberRecoveryCodes, hasLength(9));
          expect(server.mfaVerifyRequests.map((request) => request.code), [
            ConnectFixtureServer.mfaCode,
            isNot(ConnectFixtureServer.mfaCode),
          ]);
          await pumpUntilNoPendingFrameCallbacks(tester);
        });
      },
    );

    testApp('an expired reset link leads to a fresh request', (tester) async {
      await withFailureScreenshot(tester, 'fixture-reset-expired', () async {
        await pumpApp(
          tester,
          initialLocation:
              '${AppRoutes.confirmPassword}'
              '?token=${ConnectFixtureServer.expiredPasswordResetToken}',
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('confirm-password-submit')),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('confirm-password-password')),
          'replaced-member-password',
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('confirm-password-password-confirm')),
          'replaced-member-password',
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('confirm-password-submit')),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('confirm-password-link-error')),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('confirm-password-request-again')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('reset-password-submit')),
        );
        expect(
          server.memberCurrentPassword,
          ConnectFixtureServer.memberPassword,
        );
      });
    });

    testApp('missing series shows the not-found state', (tester) async {
      await withFailureScreenshot(tester, 'fixture-not-found', () async {
        await pumpApp(tester, initialLocation: '/series/ZZZZZZZZZZZZ');
        await pumpUntilRouteSettled(
          tester,
          find.textContaining('Series not found'),
        );
        await tapReachable(tester, find.text('Back to the catalog'));
        await pumpUntilCatalogShows(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
        );
      });
    });

    testApp('a series the storefront alone shows is not in the catalog', (
      tester,
    ) async {
      server.seriesAvailability = {
        ConnectFixtureServer.seedSeriesId:
            pb.SurfaceAvailability.SURFACE_AVAILABILITY_WEB,
      };
      await withFailureScreenshot(tester, 'fixture-web-only', () async {
        await pumpApp(tester);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('series-tile-series-kitchen')),
        );

        expect(
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          findsNothing,
        );
        expect(find.text(ConnectFixtureServer.seedSeriesTitle), findsNothing);
      });
    });

    testApp('a link to a series the storefront alone shows opens nothing', (
      tester,
    ) async {
      server.seriesAvailability = {
        ConnectFixtureServer.seedSeriesId:
            pb.SurfaceAvailability.SURFACE_AVAILABILITY_WEB,
      };
      final links = FakeIncomingLinks(
        initialUri: Uri.parse(
          'https://localhost/en/series/${ConnectFixtureServer.seedSeriesId}',
        ),
      );
      addTearDown(links.close);
      await withFailureScreenshot(tester, 'fixture-web-only-link', () async {
        await pumpApp(tester, incomingLinks: links);
        await pumpUntilRouteSettled(
          tester,
          find.textContaining('Series not found'),
        );

        links.deliver(
          Uri.parse(
            'https://localhost/en/series/${ConnectFixtureServer.seedSeriesId}'
            '/episodes/${ConnectFixtureServer.seedEpisodeId}',
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('episode-not-found')),
        );
        expect(find.byKey(const ValueKey('episode-page-view')), findsNothing);
      });
    });

    testApp('a series the app alone shows is in the catalog and opens', (
      tester,
    ) async {
      server.seriesAvailability = {
        ConnectFixtureServer.seedSeriesId:
            pb.SurfaceAvailability.SURFACE_AVAILABILITY_APP,
      };
      await withFailureScreenshot(tester, 'fixture-app-only', () async {
        await pumpApp(tester);
        final tile = find.byKey(
          const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
        );
        await pumpUntilCatalogShows(tester, tile);

        await tapVisible(tester, tile, scrollable: catalogList());
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-detail-body')),
        );
        expect(find.textContaining('Series not found'), findsNothing);
      });
    });

    testApp('empty catalog shows the empty-state copy', (tester) async {
      server.series = const [];
      await withFailureScreenshot(tester, 'fixture-empty', () async {
        await pumpApp(tester);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('catalog-empty')),
        );
        expect(find.text('No series have been published yet.'), findsOneWidget);
      });
    });

    testApp('an unreachable API with nothing saved offers a retry', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-error', () async {
        final closedBaseUrl = server.baseUrl;
        await server.close();
        await pumpApp(
          tester,
          config: AppConfig(baseUrl: closedBaseUrl, tenantHost: 'localhost'),
        );
        // Every shelf above the list offers its own retry, and they push the
        // list's below the fold.
        await pumpUntilCatalogShows(
          tester,
          find.byKey(const ValueKey('catalog-error')),
        );
        expect(find.textContaining('You are offline'), findsOneWidget);
        expect(find.byKey(const ValueKey('catalog-retry')), findsOneWidget);
      });
    });

    testApp('an episode opens on the page the member stopped on', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-resume', () async {
        // A position this install never wrote, which is what one saved on the
        // website looks like to the app opening the episode afterwards.
        server.readingPositions = {ConnectFixtureServer.seedEpisodeId: 1};
        await pumpApp(
          tester,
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

    testApp('an episode left partway is reopened from the history', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-history-resume', () async {
        const episodeId = ConnectFixtureServer.seedEpisodeId;
        server
          ..readingPositions = {episodeId: 1}
          ..recentSeries = [
            ConnectFixtureServer.populatedRecentSeries().single
              ..position = pb.ReadingPosition(
                episodeId: ConnectFixtureServer.internalIdOf(episodeId),
                pageIndex: 1,
                pageCount: ConnectFixtureServer.seedEpisodePageCount,
              ),
          ];
        await pumpApp(
          tester,
          session: memberSession(),
          initialLocation: AppRoutes.accountReadingHistory,
        );
        final row = find.byKey(
          const ValueKey('reading-history-in-progress-$episodeId'),
        );
        await pumpUntilRouteSettled(tester, row);

        await tapReachable(tester, row);
        await pumpUntilRouteSettled(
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

    testApp('the page a member turns to is recorded at the API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-record-position', () async {
        await pumpApp(
          tester,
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
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a series with related works lists them and opens each one', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-series-related', () async {
        server
          ..relatedSeries = {
            ConnectFixtureServer.seedSeriesId: ['series-kitchen'],
          }
          ..details = {
            ...ConnectFixtureServer.populatedDetails(),
            'series-kitchen': pb.GetSeriesDetailResponse(
              series: pb.Series(
                publicId: 'series-kitchen',
                title: 'The Little Kitchen',
                synopsis: 'Everyday cooking, one plate at a time.',
              ),
              episodes: [],
            ),
          };
        await pumpApp(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-detail-body')),
        );
        final card = find.byKey(
          const ValueKey('series-related-series-kitchen'),
        );
        // The row is read once the screen is scrolled down to it, under the
        // last episode.
        await scrollSeriesTo(tester, find.text('¥500'));
        await pumpUntilFound(tester, card);
        await scrollSeriesTo(tester, card);

        final request = server
            .requestsOf(pb.ListRelatedSeriesRequest.new)
            .single;
        expect(
          request.seriesId,
          ConnectFixtureServer.internalIdOf(ConnectFixtureServer.seedSeriesId),
        );
        expect(request.surface, appClientSurface);
        expect(
          find.descendant(
            of: find.byKey(const ValueKey('series-related')),
            matching: find.text('You may also like'),
          ),
          findsOne,
        );

        await tapReachable(tester, card);
        await pumpUntilRouteSettled(
          tester,
          find.text('Everyday cooking, one plate at a time.'),
        );
        expect(
          find.descendant(
            of: find.byType(AppBar),
            matching: find.text('The Little Kitchen'),
          ),
          findsOne,
        );
      });
    });

    testApp('a series without related works shows no row', (tester) async {
      await withFailureScreenshot(tester, 'fixture-series-unrelated', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-detail-body')),
        );
        await scrollSeriesTo(tester, find.text('¥500'));
        await pumpUntilTrue(
          tester,
          () => server.requestsTo('ListRelatedSeries').isNotEmpty,
          description: 'the related row to be asked for',
        );
        await pumpUntilTrue(
          tester,
          () => find
              .byKey(const ValueKey('series-related-loading'))
              .evaluate()
              .isEmpty,
          description: 'the related row to be answered',
        );

        expect(find.byKey(const ValueKey('series-related')), findsNothing);
        expect(
          find.byKey(const ValueKey('series-related-loading')),
          findsNothing,
        );
        expect(find.text('You may also like'), findsNothing);
      });
    });

    testApp('the last episode of a series offers related ones to go on to', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-end-related', () async {
        server
          ..relatedSeries = {
            ConnectFixtureServer.seedSeriesId: ['series-kitchen'],
          }
          ..details = {
            ...ConnectFixtureServer.populatedDetails(),
            'series-kitchen': pb.GetSeriesDetailResponse(
              series: pb.Series(
                publicId: 'series-kitchen',
                title: 'The Little Kitchen',
                synopsis: 'Everyday cooking, one plate at a time.',
              ),
              episodes: [],
            ),
          };
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilPagesDrawn(tester);
        await turnPastLastPage(
          tester,
          pageCount: ConnectFixtureServer.seedEpisodePageCount,
        );
        final card = find.byKey(
          const ValueKey('episode-end-related-series-kitchen'),
        );
        await pumpUntilFound(tester, card);

        // The series screen under the reader reads its own, longer row.
        final request = server
            .requestsOf(pb.ListRelatedSeriesRequest.new)
            .singleWhere((request) => request.limit == 3);
        expect(
          request.seriesId,
          ConnectFixtureServer.internalIdOf(ConnectFixtureServer.seedSeriesId),
        );
        expect(request.surface, appClientSurface);

        await tapReachable(tester, card);
        await pumpUntilRouteSettled(
          tester,
          find.text('Everyday cooking, one plate at a time.'),
        );
      });
    });

    testApp('an episode with a next one offers no related series', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-end-next', () async {
        server
          ..relatedSeries = {
            ConnectFixtureServer.seedSeriesId: ['series-kitchen'],
          }
          ..episodes = ConnectFixtureServer.populatedEpisodes()
          ..episodes[ConnectFixtureServer.seedEpisodeId]!.nextEpisode =
              pb.EpisodeNeighbor(
                publicId: ConnectFixtureServer.paidEpisodeId,
                title: 'Seed Episode 001-10',
                orderIndex: 10,
                price: 500,
              );
        await pumpApp(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        await pumpUntilPagesDrawn(tester);
        await turnPastLastPage(
          tester,
          pageCount: ConnectFixtureServer.seedEpisodePageCount,
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-end-next')),
        );
        await pumpUntilNoPendingFrameCallbacks(tester);

        expect(
          server
              .requestsOf(pb.ListRelatedSeriesRequest.new)
              .where((request) => request.limit == 3),
          isEmpty,
        );
        expect(find.byKey(const ValueKey('episode-end-related')), findsNothing);
      });
    });

    testApp('a tenant with no chart recommends a guest its order instead', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-recommended', () async {
        server.recommendedSeries = ConnectFixtureServer.populatedSeries();
        await pumpApp(tester);
        final card = find.byKey(
          const ValueKey(
            'catalog-recommended-${ConnectFixtureServer.seedSeriesId}',
          ),
        );
        await pumpUntilFound(tester, card);

        // The tenant has no weekly chart, so the shelf stands under the
        // heading of what it shows rather than the chart's.
        expect(
          find.descendant(
            of: find.byKey(const ValueKey('catalog-ranking')),
            matching: find.text('Recommended'),
          ),
          findsOne,
        );
        expect(find.text('Top 10 this week'), findsNothing);
        final request = server
            .requestsOf(pb.ListRecommendedSeriesRequest.new)
            .single;
        expect(request.surface, appClientSurface);
        expect(server.requestsTo('ListMyRecommendedSeries'), isEmpty);

        await tapReachable(
          tester,
          find.byKey(const ValueKey('catalog-recommended-all')),
        );
        final tile = find.byKey(
          const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
        );
        await pumpUntilRouteSettled(tester, tile);
        expect(
          find.byKey(const ValueKey('series-tile-series-kitchen')),
          findsOne,
        );

        await tapReachable(tester, tile);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-detail-body')),
        );
      });
    });

    testApp('the library recommends a member their own order', (tester) async {
      await withFailureScreenshot(
        tester,
        'fixture-library-recommended',
        () async {
          server
            ..recommendedSeries = ConnectFixtureServer.populatedSeries()
            ..myRecommendedSeries = ConnectFixtureServer.populatedSeries()
                .reversed
                .toList();
          await pumpApp(
            tester,
            initialLocation: AppRoutes.library,
            session: memberSession(),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('library-tab-recommended')),
          );
          // The tab bar scrolls, and a narrow window leaves the last tab partly
          // past its edge, so it is tapped where it shows: its leading edge.
          final tab = find.byKey(const ValueKey('library-tab-recommended'));
          await tester.tapAt(
            Offset(tester.getTopLeft(tab).dx + 16, tester.getCenter(tab).dy),
          );
          await pumpUntilFound(
            tester,
            find.byKey(const ValueKey('library-recommended-results')),
          );

          // The member's own order puts the kitchen first, where the tenant's
          // puts the seed series.
          final tiles = find.descendant(
            of: find.byKey(const ValueKey('library-recommended-results')),
            matching: find.byType(SeriesTile),
          );
          await pumpUntilFound(tester, tiles);
          expect(
            tester.widget<SeriesTile>(tiles.first).series.id,
            'series-kitchen',
          );
          final request = server.requestsTo('ListMyRecommendedSeries').single;
          expect(
            request.headers[HttpHeaders.authorizationHeader],
            'Bearer ${ConnectFixtureServer.memberAccessToken}',
          );
          expect(
            request.decode(pb.ListMyRecommendedSeriesRequest()).surface,
            appClientSurface,
          );
        },
      );
    });

    testApp('a guest is offered a series from its first episode', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-series-start', () async {
        await pumpApp(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        final action = find.byKey(const ValueKey('series-reading-action'));
        await pumpUntilRouteSettled(tester, action);

        expect(
          find.descendant(
            of: action,
            matching: find.text('Read from episode 1'),
          ),
          findsOne,
        );
        // A guest keeps no place in a series, so nothing is asked for one.
        expect(server.requestsTo('GetMySeriesProgress'), isEmpty);

        await tapReachable(tester, action);
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-page-view')),
        );
        expect(find.text(ConnectFixtureServer.seedEpisodeTitle), findsWidgets);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a member resumes a series on the episode and page they left', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-series-resume', () async {
        // Where the member stopped on the website, which the app has never
        // seen until the series screen asks.
        server
          ..readingPositions = {ConnectFixtureServer.seedEpisodeId: 1}
          ..seriesProgress = {
            ConnectFixtureServer.seedSeriesId: pb.SeriesProgress(
              episode: pb.Episode(
                publicId: ConnectFixtureServer.seedEpisodeId,
                title: ConnectFixtureServer.seedEpisodeTitle,
                orderIndex: 1,
              ),
              position: pb.ReadingPosition(
                episodeId: ConnectFixtureServer.internalIdOf(
                  ConnectFixtureServer.seedEpisodeId,
                ),
                pageIndex: 1,
              ),
            ),
          };
        await pumpApp(
          tester,
          session: memberSession(),
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        final action = find.byKey(const ValueKey('series-reading-action'));
        final resume = find.descendant(
          of: action,
          matching: find.text('Continue reading'),
        );
        await pumpUntilRouteSettled(tester, resume);

        await tapReachable(tester, action);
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

    testApp('the episodes a member finished are marked on their series', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-series-finished', () async {
        server
          ..episodeReads[ConnectFixtureServer.seedEpisodeId] =
              '2026-09-01T00:00:00Z'
          ..seriesProgress = {
            ConnectFixtureServer.seedSeriesId: pb.SeriesProgress(
              episode: pb.Episode(
                publicId: ConnectFixtureServer.seedEpisodeId,
                title: ConnectFixtureServer.seedEpisodeTitle,
                orderIndex: 1,
              ),
              isFinished: true,
            ),
          };
        await pumpApp(
          tester,
          session: memberSession(),
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        final finished = find.byKey(
          const ValueKey(
            'episode-finished-${ConnectFixtureServer.seedEpisodeId}',
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-reading-action')),
        );
        await scrollSeriesTo(tester, find.text('¥500'));
        await pumpUntilFound(tester, finished);

        // The episode after the finished one is the one still ahead.
        expect(
          find.byKey(
            const ValueKey(
              'episode-finished-${ConnectFixtureServer.paidEpisodeId}',
            ),
          ),
          findsNothing,
        );
        expect(
          find.descendant(of: finished, matching: find.text('Finished')),
          findsOne,
        );
      });
    });

    testApp('a guest sees the series rating and none of their own', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'fixture-series-rating', () async {
        server.details[ConnectFixtureServer.seedSeriesId]!.series
          ..ratingAverage = 4.2
          ..ratingCount = Int64(12);
        await pumpApp(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-rating')),
        );

        expect(find.text('Rating: 4.2 · 12 readers'), findsOne);
        expect(find.text('React to episodes to rate this series.'), findsOne);
        expect(find.byKey(const ValueKey('series-rating-own')), findsNothing);
        // A guest has reacted to nothing, so nothing is asked for them.
        expect(server.requestsTo('GetMySeriesRating'), isEmpty);
      });
    });

    testApp('a member sees their own rating beside the series rating', (
      tester,
    ) async {
      await withFailureScreenshot(
        tester,
        'fixture-series-own-rating',
        () async {
          server.details[ConnectFixtureServer.seedSeriesId]!.series
            ..ratingAverage = 4.2
            ..ratingCount = Int64(12);
          // What the member's reactions on the website make of the series.
          server.seriesRatings = {
            ConnectFixtureServer.seedSeriesId: pb.GetMySeriesRatingResponse(
              ratingAverage: 3.5,
              ratedEpisodeCount: 2,
            ),
          };
          await pumpApp(
            tester,
            session: memberSession(),
            initialLocation: AppRoutes.seriesDetailPath(
              ConnectFixtureServer.seedSeriesId,
            ),
          );
          final own = find.byKey(const ValueKey('series-rating-own'));
          await pumpUntilRouteSettled(tester, own);

          expect(
            find.descendant(of: own, matching: find.text('Your rating: 3.5')),
            findsOne,
          );
          expect(find.text('Rating: 4.2 · 12 readers'), findsOne);
          expect(
            server.requestsOf(pb.GetMySeriesRatingRequest.new).single.seriesId,
            ConnectFixtureServer.internalIdOf(
              ConnectFixtureServer.seedSeriesId,
            ),
          );
        },
      );
    });

    testApp('a member drags the progress slider to a page and reopens the '
        'episode there', (tester) async {
      await withFailureScreenshot(tester, 'fixture-progress-slider', () async {
        const lastPage = ConnectFixtureServer.seedEpisodePageCount - 1;
        final status = find.text(
          '${lastPage + 1} / ${ConnectFixtureServer.seedEpisodePageCount}',
        );
        final episode = find.text(ConnectFixtureServer.seedEpisodeTitle);
        final pageView = find.byKey(const ValueKey('episode-page-view'));
        await pumpApp(
          tester,
          session: memberSession(),
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        await pumpUntilRouteSettled(tester, find.text('2 episodes'));
        await scrollSeriesTo(tester, episode);
        await tapVisible(tester, episode);
        await pumpUntilRouteSettled(tester, pageView);

        // The episode reads right to left, so its track starts on the right
        // and the thumb is there, inset from the slider's end the way
        // Material draws the track.
        final slider = tester.getRect(
          find.byKey(const ValueKey('episode-progress')),
        );
        const inset = 24.0;
        final gesture = await tester.startGesture(
          Offset(slider.right - inset, slider.center.dy),
        );
        // The track runs on to the end panel past the last page, so a little
        // short of the last page's place is nearer it than either neighbour.
        const share = (lastPage - 0.2) / (lastPage + 1);
        await gesture.moveTo(
          Offset(
            slider.right - inset - (slider.width - inset * 2) * share,
            slider.center.dy,
          ),
        );
        await tester.pump();
        await gesture.up();
        await pumpUntilFound(tester, status);
        await pumpUntilTrue(
          tester,
          () =>
              server.readingPositions[ConnectFixtureServer.seedEpisodeId] ==
              lastPage,
          description: 'the position to reach the API',
        );
        await pumpUntilNoPendingFrameCallbacks(tester);

        await tapBack(tester);
        await pumpUntilRouteSettled(tester, episode);
        await tapVisible(tester, episode);
        await pumpUntilRouteSettled(tester, pageView);

        expect(status, findsOneWidget);
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('a notification no push delivered is found in the inbox', (
      tester,
    ) async {
      // The fixture app carries no Firebase project, so nothing but the inbox
      // can tell the reader about this episode.
      server.notifications = [
        pb.NotificationItem(
          id: 'fixture-notification-1',
          notificationType: 'episode_published',
          payload:
              '{"series_id":"${ConnectFixtureServer.seedSeriesId}",'
              '"episode_id":"${ConnectFixtureServer.seedEpisodeId}",'
              '"series_title":"${ConnectFixtureServer.seedSeriesTitle}",'
              '"episode_title":"${ConnectFixtureServer.seedEpisodeTitle}"}',
          createdAt: '2026-09-08T10:30:00Z',
        ),
        pb.NotificationItem(
          id: 'fixture-notification-2',
          notificationType: 'comment_approved',
          payload: '{}',
          isRead: true,
          createdAt: '2026-09-01T10:30:00Z',
        ),
      ];
      await withFailureScreenshot(tester, 'fixture-notifications', () async {
        await pumpApp(tester, session: memberSession());
        await pumpUntilFound(tester, findTooltip('Notifications, 1 unread'));

        await tapReachable(
          tester,
          find.byKey(const ValueKey('tab-notifications')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey('notification-unread-fixture-notification-1'),
          ),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('notification-fixture-notification-1')),
        );
        await pumpUntilPagesDrawn(tester);
        await pumpUntilTrue(
          tester,
          () => server.notifications.every((item) => item.isRead),
          description: 'the read mark to reach the API',
        );
      });
    });

    testApp('a pinned announcement is read, closed, and marked read', (
      tester,
    ) async {
      server
        ..announcements = [
          pb.AnnouncementItem(
            id: 'fixture-announcement-1',
            announcementType: 'system',
            title: 'Scheduled maintenance',
            body: 'The site pauses for an hour tonight.',
            createdAt: '2026-09-20T09:00:00Z',
            pinned: true,
          ),
          pb.AnnouncementItem(
            id: 'fixture-announcement-2',
            announcementType: 'system',
            title: 'A new series has started',
            body: 'Read the first episode today.',
            linkUrl: '/series/${ConnectFixtureServer.seedSeriesId}',
            createdAt: '2026-09-19T09:00:00Z',
          ),
        ]
        ..pinnedAnnouncementId = 'fixture-announcement-1';
      await withFailureScreenshot(tester, 'fixture-announcements', () async {
        await pumpApp(tester, session: memberSession());
        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey('pinned-announcement-fixture-announcement-1'),
          ),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('pinned-announcement-open')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('announcement-fixture-announcement-1')),
        );
        await pumpUntilTrue(
          tester,
          () => server.announcements.first.isRead,
          description: 'the opened announcement to be marked read',
        );
        await tapBack(tester);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('pinned-announcement-dismiss')),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('pinned-announcement-dismiss')),
        );
        await tester.pump();
        expect(
          find.byKey(
            const ValueKey('pinned-announcement-fixture-announcement-1'),
          ),
          findsNothing,
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('catalog-announcements')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey('announcement-unread-fixture-announcement-2'),
          ),
        );
        // Closing the banner took nothing out of the list.
        expect(
          find.byKey(const ValueKey('announcement-row-fixture-announcement-1')),
          findsOneWidget,
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('announcements-mark-all-read')),
        );
        await pumpUntilTrue(
          tester,
          () => server.announcements.every((item) => item.isRead),
          description: 'mark all read to reach the API',
        );
      });
    });

    testApp('every page the footer lists opens from the account screen', (
      tester,
    ) async {
      server.publishedPages = {
        '/legal/terms': (
          title: 'Terms of service',
          contentMarkdown: '## Using the site',
          locale: 'en',
        ),
        '/privacy': (
          title: 'Privacy policy',
          contentMarkdown: '## What we collect',
          locale: 'en',
        ),
      };
      await withFailureScreenshot(tester, 'fixture-published-pages', () async {
        await pumpApp(tester, initialLocation: AppRoutes.account);
        await tapReachable(tester, find.byKey(const ValueKey('account-pages')));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('pages-list')),
        );
        expect(
          server.requestsOf(pb.ListPublishedPagesRequest.new).single.locale,
          'en',
        );

        for (final (slug, heading) in [
          ('/legal/terms', 'Using the site'),
          ('/privacy', 'What we collect'),
        ]) {
          await tapReachable(tester, find.byKey(ValueKey('pages-row-$slug')));
          await pumpUntilRouteSettled(tester, find.text(heading));
          await tapBack(tester);
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('pages-list')),
          );
        }
      });
    });

    testApp('a member asked to agree to revised terms agrees once in the app', (
      tester,
    ) async {
      server
        ..publishedPages = {
          '/legal/terms': (
            title: 'Terms of service',
            contentMarkdown: '## What changed',
            locale: 'en',
          ),
        }
        ..owedTermsPage = pb.TenantLegalPage(
          slug: '/legal/terms',
          title: 'Terms of service',
          versionId: 'terms-v2',
          locale: 'en',
        );
      await withFailureScreenshot(tester, 'fixture-legal-agreement', () async {
        await pumpApp(tester, session: memberSession());
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('legal-page-agreement-submit')),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-up-legal-page-/legal/terms')),
        );
        await pumpUntilRouteSettled(tester, find.text('What changed'));
        await tapBack(tester);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('legal-page-agreement-submit')),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-up-consent')),
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('legal-page-agreement-submit')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('tab-home')),
        );
        expect(server.legalPageAgreements, [
          ['terms-v2'],
        ]);

        // The next launch asks the API again, which records the agreement for
        // the site as well, and the member is not asked a second time.
        await tester.pumpWidget(const SizedBox.shrink());
        await pumpApp(tester, session: memberSession());
        await pumpUntilTrue(
          tester,
          () => server.requestsTo('GetMyLegalPageAgreements').length >= 2,
          description: 'the second launch to ask the API',
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('tab-home')),
        );
        expect(
          find.byKey(const ValueKey('legal-page-agreement-submit')),
          findsNothing,
        );
        expect(server.legalPageAgreements, hasLength(1));
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });
  });
}

/// A browser that completes the payment it is handed, then runs [onPaid] the
/// way a real one returns through the checkout's success URL.
class _BrowserThatPays extends FakeCheckoutLauncher {
  _BrowserThatPays(this.onPaid);

  final void Function() onPaid;

  @override
  Future<bool> open(Uri url) async {
    final opened = await super.open(url);
    onPaid();
    return opened;
  }
}
