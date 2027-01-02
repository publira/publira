import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:publira/announcements/dismissed_announcement_store.dart';
import 'package:publira/api/client_surface.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/connect_exception.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/auth.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/notification.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/http_auth_repository.dart';
import 'package:publira/auth/two_step_verification.dart';
import 'package:publira/catalog/catalog_shelf.dart';
import 'package:publira/catalog/http_catalog_repository.dart';
import 'package:publira/catalog/series_tile.dart';
import 'package:publira/config.dart';
import 'package:publira/content_views/anonymous_id_store.dart';
import 'package:publira/content_views/content_view_repository.dart';
import 'package:publira/content_views/http_content_view_repository.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/file_offline_library.dart';
import 'package:publira/router.dart';

import '../../test/support/catalog_steps.dart';
import '../../test/support/connect_fixture_server.dart';
import '../../test/support/fake_auth.dart';
import '../../test/support/live_api_precondition.dart';
import '../../test/support/pump_until.dart';
import '../../test/support/tap.dart';
import '../support/app_steps.dart';
import '../support/artifacts.dart';
import '../support/offline_root.dart';
import '../support/test_app.dart';
import '../support/two_step.dart';
import '../support/type_text.dart';

/// Live public API, used when CI / `pnpm e2e:mobile` starts publira server.
const _liveApi = bool.fromEnvironment('PUBLIRA_LIVE_API');

/// Keeps the `Set-Cookie` header of every answer that carries one.
class _SetCookieRecorder extends http.BaseClient {
  final _inner = http.Client();
  final setCookies = <String>[];

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final response = await _inner.send(request);
    if (response.headers[HttpHeaders.setCookieHeader] case final header?) {
      setCookies.add(header);
    }
    return response;
  }

  @override
  void close() => _inner.close();
}

/// The app over a running public API with the development seed, skipped unless
/// the run says one is there with `PUBLIRA_LIVE_API`.
void livePublicApi() {
  group('live public API', skip: !_liveApi, () {
    late Directory offlineRoot;
    late List<FileOfflineLibrary> libraries;

    setUp(() async {
      offlineRoot = await Directory.systemTemp.createTemp('publira-offline-');
      libraries = [];
    });

    tearDown(() async {
      await removeOfflineRoot(offlineRoot, libraries);
    });

    // Loopback inside an emulator is the emulator, so the live stack is
    // addressed as the host it runs on.
    const liveBaseUrl = String.fromEnvironment(
      'PUBLIRA_BASE_URL',
      defaultValue: AppConfig.androidEmulatorBaseUrl,
    );
    const liveTenantHost = String.fromEnvironment(
      'PUBLIRA_TENANT_HOST',
      defaultValue: AppConfig.defaultTenantHost,
    );
    // The scenario tenants `scripts/e2e-db-setup.sh` adds are served on the
    // seed tenant's host with a label in front, as the scenarios write them.
    const ageVerificationTenantHost = 'age.$liveTenantHost';
    const boundaryTenantHost = 'other.$liveTenantHost';
    // A failing setUpAll skips the rest of the group, so a run with nothing
    // to read fails once, here, instead of once per test.
    setUpAll(
      () => expectLiveSeed(
        baseUrl: liveBaseUrl,
        tenantHost: liveTenantHost,
        seriesPublicId: ConnectFixtureServer.seedSeriesId,
      ),
    );

    Future<void> pumpLive(
      WidgetTester tester, {
      String? initialLocation,
      AuthSession? session,
      String tenantHost = liveTenantHost,
    }) async {
      final offline = FileOfflineLibrary(
        tenantHost: tenantHost,
        root: () async => offlineRoot,
      );
      libraries.add(offline);
      await tester.pumpWidget(
        PubliraApp.fromConfig(
          config: AppConfig(baseUrl: liveBaseUrl, tenantHost: tenantHost),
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

    /// The seed account [email] of the tenant served on [tenantHost] signed in
    /// over the live API with the seed password, with the client that reads
    /// their own records.
    Future<
      ({ConnectClient client, TenantResolver tenants, AuthSession session})
    >
    signInSeedAccount(
      String email, {
      String tenantHost = liveTenantHost,
    }) async {
      final httpClient = http.Client();
      addTearDown(httpClient.close);
      final client = ConnectClient(
        baseUrl: liveBaseUrl,
        httpClient: httpClient,
      );
      final tenants = TenantResolver(client: client, tenantHost: tenantHost);
      final session = await HttpAuthRepository(
        config: AppConfig(baseUrl: liveBaseUrl, tenantHost: tenantHost),
        client: client,
        tenants: tenants,
      ).signIn(email: email, password: ConnectFixtureServer.memberPassword);
      return (client: client, tenants: tenants, session: session);
    }

    /// The seed member signed in over the live API, with the client that
    /// reads their own records.
    Future<
      ({ConnectClient client, TenantResolver tenants, AuthSession session})
    >
    signInSeedMember() => signInSeedAccount(ConnectFixtureServer.memberEmail);

    /// Opens the free seed episode for [session] one page before its end and
    /// turns to its last page.
    ///
    /// The position is saved at the API first, so the viewer draws two pages
    /// rather than the whole body: an emulator decodes in software, and every
    /// page it holds is memory the host may not have.
    Future<void> finishSeedEpisode(
      WidgetTester tester,
      AuthSession session,
    ) async {
      final httpClient = http.Client();
      addTearDown(httpClient.close);
      final client = ConnectClient(
        baseUrl: liveBaseUrl,
        httpClient: httpClient,
      );
      final tenantId = await TenantResolver(
        client: client,
        tenantHost: liveTenantHost,
      ).resolve();
      final ctx = ConnectCallContext(
        tenantId: tenantId,
        accessToken: session.accessToken,
      );
      final detail = await pb.CatalogServiceApi(client).getEpisodeDetail(
        ctx,
        pb.GetEpisodeDetailRequest(
          publicId: ConnectFixtureServer.seedEpisodeId,
          surface: appClientSurface,
          tenant: pb.TenantContext(tenantId: tenantId),
        ),
      );
      final pageCount = detail.images.length;
      await pb.EpisodeReadServiceApi(client).saveReadingPosition(
        ctx,
        pb.SaveReadingPositionRequest(
          episodeId: detail.episode.id,
          pageIndex: pageCount - 2,
          surface: appClientSurface,
          tenant: pb.TenantContext(tenantId: tenantId),
        ),
      );

      await pumpLive(
        tester,
        initialLocation: AppRoutes.episodeViewerPath(
          ConnectFixtureServer.seedSeriesId,
          ConnectFixtureServer.seedEpisodeId,
        ),
        session: session,
      );
      await pumpUntilPagesDrawn(tester);
      await pumpUntilFound(tester, find.text('${pageCount - 1} / $pageCount'));
      await tapReachable(
        tester,
        find.byKey(const ValueKey('episode-next-page')),
      );
      await pumpUntilFound(tester, find.text('$pageCount / $pageCount'));
      await pumpUntilNoPendingFrameCallbacks(tester);
    }

    /// The public ids of the episodes [member] finished, as the API lists
    /// them.
    Future<List<String>> finishedEpisodeIds(
      ({ConnectClient client, TenantResolver tenants, AuthSession session})
      member,
    ) async {
      final tenantId = await member.tenants.resolve();
      final response = await pb.EpisodeReadServiceApi(member.client)
          .listMyEpisodeReads(
            ConnectCallContext(
              tenantId: tenantId,
              accessToken: member.session.accessToken,
            ),
            pb.ListMyEpisodeReadsRequest(
              surface: appClientSurface,
              tenant: pb.TenantContext(tenantId: tenantId),
            ),
          );
      return [for (final read in response.reads) read.episode.publicId];
    }

    /// The rows `ListMyFollowUpdates` answers [member] with, first page only.
    Future<List<pb.FollowUpdate>> followUpdates(
      ({ConnectClient client, TenantResolver tenants, AuthSession session})
      member,
    ) async {
      final tenantId = await member.tenants.resolve();
      final response = await pb.FollowServiceApi(member.client)
          .listMyFollowUpdates(
            ConnectCallContext(
              tenantId: tenantId,
              accessToken: member.session.accessToken,
            ),
            pb.ListMyFollowUpdatesRequest(
              surface: appClientSurface,
              tenant: pb.TenantContext(tenantId: tenantId),
            ),
          );
      return response.updates;
    }

    /// Which notifications reach [member] per category and channel, as
    /// `GetNotificationSettings` answers them to the storefront's notification
    /// settings.
    Future<pb.NotificationPreferences> notificationPreferencesAtApi(
      ({ConnectClient client, TenantResolver tenants, AuthSession session})
      member,
    ) async {
      final tenantId = await member.tenants.resolve();
      final response = await pb.AuthServiceApi(member.client)
          .getNotificationSettings(
            ConnectCallContext(
              tenantId: tenantId,
              accessToken: member.session.accessToken,
            ),
            pb.GetNotificationSettingsRequest(
              tenant: pb.TenantContext(tenantId: tenantId),
            ),
          );
      return response.preferences;
    }

    /// Saves [request]'s cells for [member], the way the storefront's
    /// notification settings save them. [request] names an email cell, since
    /// the API reads one that names none as the single email switch of an
    /// older client.
    Future<void> saveNotificationPreferencesAtApi(
      ({ConnectClient client, TenantResolver tenants, AuthSession session})
      member,
      pb.UpdateNotificationSettingsRequest request,
    ) async {
      final tenantId = await member.tenants.resolve();
      await pb.AuthServiceApi(member.client).updateNotificationSettings(
        ConnectCallContext(
          tenantId: tenantId,
          accessToken: member.session.accessToken,
        ),
        request..tenant = pb.TenantContext(tenantId: tenantId),
      );
    }

    /// Whether the API holds the row [id] of the first page [rows] reads
    /// as read for [member], or null when the page does not list it.
    Future<bool?> isReadAtApi(
      ({ConnectClient client, TenantResolver tenants, AuthSession session})
      member, {
      required Future<Iterable<({String id, bool isRead})>> Function(
        ConnectCallContext ctx,
        pb.TenantContext tenant,
      )
      rows,
      required String id,
    }) async {
      final tenantId = await member.tenants.resolve();
      final page = await rows(
        ConnectCallContext(
          tenantId: tenantId,
          accessToken: member.session.accessToken,
        ),
        pb.TenantContext(tenantId: tenantId),
      );
      for (final row in page) {
        if (row.id == id) {
          return row.isRead;
        }
      }
      return null;
    }

    /// Waits for the API to answer [read] with true: a read mark is sent
    /// without holding up the screen, so it may land a moment after it.
    Future<void> pumpUntilReadAtApi(
      WidgetTester tester,
      Future<bool?> Function() read,
    ) async {
      final end = DateTime.now().add(const Duration(seconds: 10));
      var isRead = await read();
      while (isRead != true && DateTime.now().isBefore(end)) {
        await tester.pump(const Duration(milliseconds: 200));
        isRead = await read();
      }
      expect(isRead, isTrue);
    }

    /// Waits for the API to list the free seed episode among what [member]
    /// finished. The finish is sent once the last page is drawn, without
    /// holding up the reader, so it may land a moment after the page does.
    Future<void> pumpUntilSeedEpisodeRecorded(
      WidgetTester tester,
      ({ConnectClient client, TenantResolver tenants, AuthSession session})
      member,
    ) async {
      final end = DateTime.now().add(const Duration(seconds: 10));
      var readIds = await finishedEpisodeIds(member);
      while (!readIds.contains(ConnectFixtureServer.seedEpisodeId) &&
          DateTime.now().isBefore(end)) {
        await tester.pump(const Duration(milliseconds: 200));
        readIds = await finishedEpisodeIds(member);
      }
      expect(readIds, contains(ConnectFixtureServer.seedEpisodeId));
    }

    testApp('catalog lists series from the seed tenant', (tester) async {
      await withFailureScreenshot(tester, 'live-catalog', () async {
        await pumpLive(tester);
        await pumpUntilFound(
          tester,
          find.text(ConnectFixtureServer.seedTenantName),
          timeout: const Duration(seconds: 20),
        );
        // The shelves above the list fill a phone's screen, so its first row,
        // the seed's first series by title, is scrolled to as a reader would.
        await tester.scrollUntilVisible(
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          300,
          scrollable: find
              .byWidgetPredicate(
                (widget) =>
                    widget is Scrollable &&
                    widget.axisDirection == AxisDirection.down,
              )
              .first,
        );
        expect(find.byKey(const ValueKey('catalog-error')), findsNothing);
      });
    });

    testApp('a published page is set from its Markdown', (tester) async {
      await withFailureScreenshot(tester, 'live-published-page', () async {
        // `db/seeds/dev/040_pages.sql` publishes the privacy policy.
        await pumpLive(
          tester,
          initialLocation: AppRoutes.publishedPagePath('/privacy'),
        );
        await pumpUntilFound(
          tester,
          find.text('What we collect'),
          timeout: const Duration(seconds: 20),
        );
        expect(find.text('Privacy policy'), findsOneWidget);
      });
    });

    testApp('the seed pages open from the account screen on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-published-pages', () async {
        // `db/seeds/dev/040_pages.sql` puts the privacy policy and the terms
        // of service in the footer.
        await pumpLive(tester, initialLocation: AppRoutes.account);
        await tapReachable(tester, find.byKey(const ValueKey('account-pages')));
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('pages-row-/terms')),
          timeout: const Duration(seconds: 20),
        );
        expect(
          find.byKey(const ValueKey('pages-row-/privacy')),
          findsOneWidget,
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('pages-row-/terms')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.text('Article 1 (Scope)'),
          timeout: const Duration(seconds: 20),
        );
      });
    });

    testApp('the creator reader opens their author page', (tester) async {
      await withFailureScreenshot(tester, 'live-creator-pages', () async {
        // `db/seeds/scenarios/730_creator_pages.sql` turns the pages on with
        // sales shown, links this account to Seed Authors 001 and 002, and
        // closes November and December 2025.
        final signedIn = await signInSeedAccount('creator-reader@example.com');
        await pumpLive(
          tester,
          initialLocation: AppRoutes.account,
          session: signedIn.session,
        );
        final entry = find.byKey(const ValueKey('account-creator-pages'));
        await pumpUntilFound(
          tester,
          entry,
          timeout: const Duration(seconds: 20),
        );
        await tapReachable(tester, entry);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('creator-pages-stats')),
          timeout: const Duration(seconds: 20),
        );
        expect(
          find.byKey(const ValueKey('creator-pages-stats-error')),
          findsNothing,
        );
        expect(
          find.byKey(
            const ValueKey(
              'creator-pages-tab-018f0e71-0002-7000-8000-000000000002',
            ),
          ),
          findsOneWidget,
        );
        expect(find.text('Seed Author 001'), findsWidgets);

        // The closed months follow every episode, so the list is scrolled
        // to them before they are read.
        final page = find.descendant(
          of: find.byKey(
            const ValueKey(
              'creator-pages-018f0e71-0001-7000-8000-000000000001',
            ),
          ),
          matching: find.byType(Scrollable),
        );
        await tester.scrollUntilVisible(
          find.byKey(const ValueKey('creator-pages-statements')),
          600,
          scrollable: page.first,
        );
        final december = find.byKey(
          const ValueKey('creator-pages-statement-2025-12'),
        );
        await pumpUntilFound(
          tester,
          december,
          timeout: const Duration(seconds: 20),
        );
        await tapVisible(tester, december, scrollable: page.first);
        await pumpUntilRouteSettled(
          tester,
          find.text('Refund adjustment for November 2025'),
          timeout: const Duration(seconds: 20),
        );
        expect(find.text('December 2025 statement'), findsOneWidget);
        expect(find.text('Seed Episode 001-10'), findsWidgets);
        expect(
          find.byKey(const ValueKey('creator-statement-tip-4')),
          findsOneWidget,
        );
      });
    });

    testApp('the creator reader reads the comments on their episodes', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-creator-comments', () async {
        // `db/seeds/scenarios/730_creator_pages.sql` publishes a seed member's
        // comment on Seed Episode 001-01 and the creator reader's own, later
        // one on Seed Episode 001-10, both crediting Seed Author 001, and one
        // on an episode of an Author the reader is not linked to.
        final signedIn = await signInSeedAccount('creator-reader@example.com');
        await pumpLive(
          tester,
          initialLocation: AppRoutes.accountCreatorPagePath(
            '018f0e71-0001-7000-8000-000000000001',
          ),
          session: signedIn.session,
        );
        final entry = find.byKey(
          const ValueKey(
            'creator-pages-comments-018f0e71-0001-7000-8000-000000000001',
          ),
        );
        await pumpUntilFound(
          tester,
          entry,
          timeout: const Duration(seconds: 20),
        );
        await tapReachable(tester, entry);
        final own = find.byKey(
          const ValueKey(
            'creator-comments-row-018f1741-0001-7000-8000-000000000002',
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          own,
          timeout: const Duration(seconds: 20),
        );
        final other = find.byKey(
          const ValueKey(
            'creator-comments-row-018f1741-0001-7000-8000-000000000001',
          ),
        );
        expect(other, findsOneWidget);
        expect(
          tester.getTopLeft(own).dy,
          lessThan(tester.getTopLeft(other).dy),
        );
        expect(
          find.descendant(
            of: own,
            matching: find.byKey(const ValueKey('comment-creator-badge')),
          ),
          findsOneWidget,
        );
        expect(
          find.byKey(
            const ValueKey(
              'creator-comments-row-018f1741-0001-7000-8000-000000000003',
            ),
          ),
          findsNothing,
        );

        await tapReachable(tester, own);
        // The seed tenant takes no comments, so the episode's comments say
        // so rather than list any.
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('episode-comments-disabled')),
          timeout: const Duration(seconds: 20),
        );
      });
    });

    testApp('the seed tenant chart reaches the catalog', (tester) async {
      await withFailureScreenshot(tester, 'live-ranking', () async {
        await pumpLive(tester);
        // `db/seeds/scenarios/170_ranking.sql` is the snapshot the engagement
        // batch would have written for this tenant, and the E2E stack applies
        // it, so the weekly chart has positions to show here.
        // Each shelf is answered by a read of its own, so each is waited for
        // on its own.
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('catalog-ranking')),
          timeout: const Duration(seconds: 20),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('catalog-new-arrivals')),
          timeout: const Duration(seconds: 20),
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

    testApp('the seed tenant chart is listed in full on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-full-ranking', () async {
        await pumpLive(tester);
        await openShelfList(
          tester,
          const ValueKey('catalog-ranking-all'),
          timeout: const Duration(seconds: 20),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('ranking-results')),
          timeout: const Duration(seconds: 20),
        );
        // `db/seeds/scenarios/170_ranking.sql` puts Seed Series 042 at the
        // top of the week and Seed Series 100 at the top of the day.
        final rows = find.byWidgetPredicate(
          (widget) => switch (widget.key) {
            ValueKey<String>(:final value) => value.startsWith('ranking-tile-'),
            _ => false,
          },
        );
        // The chart has no rows while a period is being read, so the first
        // row is looked for only once there is one.
        bool firstRowIs(String title) =>
            rows.evaluate().isNotEmpty &&
            find
                .descendant(of: rows.first, matching: find.text(title))
                .evaluate()
                .isNotEmpty;
        await pumpUntilTrue(
          tester,
          () => firstRowIs('Seed Series 042'),
          description: 'Seed Series 042 at the top of the week',
          timeout: const Duration(seconds: 20),
        );

        await tapVisible(
          tester,
          find.byKey(const ValueKey('ranking-period-daily')),
        );
        await pumpUntilTrue(
          tester,
          () => firstRowIs('Seed Series 100'),
          description: 'Seed Series 100 at the top of the day',
          timeout: const Duration(seconds: 20),
        );
        expect(find.byKey(const ValueKey('ranking-error')), findsNothing);

        await tapVisible(tester, rows.first);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('series-detail-body')),
          timeout: const Duration(seconds: 20),
        );
        expect(find.text('Seed Series 100'), findsWidgets);
      });
    });

    testApp('a keyword finds the seed series on the live API', (tester) async {
      await withFailureScreenshot(tester, 'live-search', () async {
        await pumpLive(tester, initialLocation: AppRoutes.search);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('search-field')),
          timeout: const Duration(seconds: 20),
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
          timeout: const Duration(seconds: 20),
        );

        expect(find.byKey(const ValueKey('search-series-error')), findsNothing);
      });
    });

    testApp('a name reaches the seed author and label on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-search-author-label', () async {
        await pumpLive(tester, initialLocation: AppRoutes.search);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('search-field')),
          timeout: const Duration(seconds: 20),
        );

        await typeText(
          tester,
          find.byKey(const ValueKey('search-field')),
          'Seed Author 001',
        );
        final author = find.byKey(const ValueKey('creator-tile-SeedCRTRAAA1'));
        await pumpUntilRouteSettled(
          tester,
          author,
          timeout: const Duration(seconds: 20),
        );
        await tapVisible(tester, author);
        // The seed credits its first author on its first series.
        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
          ),
          timeout: const Duration(seconds: 20),
        );

        await tapBack(tester);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('search-field')),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('search-field')),
          'Seed Label 01',
        );
        final label = find.byKey(const ValueKey('label-tile-SeedLABLAAA1'));
        await pumpUntilRouteSettled(
          tester,
          label,
          timeout: const Duration(seconds: 20),
        );
        await tapVisible(tester, label);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('label-body')),
          timeout: const Duration(seconds: 20),
        );

        expect(find.byKey(const ValueKey('label-error')), findsNothing);
      });
    });

    testApp('the seed authors and labels are listed on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-creators-labels', () async {
        await pumpLive(tester);
        await openShelfList(
          tester,
          const ValueKey('catalog-labels-all'),
          timeout: const Duration(seconds: 20),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('labels-results')),
          timeout: const Duration(seconds: 20),
        );
        final label = find.byKey(const ValueKey('label-tile-SeedLABLAAA1'));
        await tester.scrollUntilVisible(
          label,
          300,
          scrollable: find.descendant(
            of: find.byKey(const ValueKey('labels-results')),
            matching: find.byType(Scrollable),
          ),
        );
        await tapVisible(tester, label);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('label-body')),
          timeout: const Duration(seconds: 20),
        );
        expect(find.byKey(const ValueKey('label-error')), findsNothing);

        await tapBack(tester);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('labels-results')),
        );
        await tapBack(tester);
        await openShelfList(
          tester,
          const ValueKey('catalog-creators-all'),
          timeout: const Duration(seconds: 20),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('creators-results')),
          timeout: const Duration(seconds: 20),
        );
        // The seed credits more authors than a page of twenty holds, and the
        // last of them by name is reached only by paging.
        final author = find.byKey(const ValueKey('creator-tile-SeedCRTRA1AA'));
        await tester.scrollUntilVisible(
          author,
          300,
          scrollable: find.descendant(
            of: find.byKey(const ValueKey('creators-results')),
            matching: find.byType(Scrollable),
          ),
        );
        await tapVisible(tester, author);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('creator-body')),
          timeout: const Duration(seconds: 20),
        );
        expect(find.byKey(const ValueKey('creator-error')), findsNothing);
      });
    });

    testApp('the seed genre chart reaches the genre screen on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-genre-ranking', () async {
        await pumpLive(
          tester,
          initialLocation: AppRoutes.genreDetailPath('SeedGENRAAA3'),
        );
        // `db/seeds/scenarios/170_ranking.sql` puts Seed Series 063 at the
        // top of the third genre's week. The first genre's leader is rated
        // R18, which a genre's all-ages chart leaves out of what it answers.
        final leader = find.byKey(const ValueKey('genre-ranking-SeedSERSAA63'));
        await pumpUntilRouteSettled(
          tester,
          leader,
          timeout: const Duration(seconds: 20),
        );
        expect(
          find.descendant(of: leader, matching: find.text('1')),
          findsOneWidget,
        );
        expect(find.byKey(const ValueKey('genre-ranking-error')), findsNothing);
      });
    });

    testApp('the seed genre chart is listed in full on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-genre-full-ranking', () async {
        await pumpLive(
          tester,
          initialLocation: AppRoutes.rankingPath(
            period: RankingPeriod.weekly,
            genreId: 'SeedGENRAAA3',
          ),
        );
        // `db/seeds/scenarios/170_ranking.sql` puts Seed Series 063 at the
        // top of the third genre's week.
        final leader = find.byKey(const ValueKey('ranking-tile-SeedSERSAA63'));
        await pumpUntilRouteSettled(
          tester,
          leader,
          timeout: const Duration(seconds: 20),
        );
        expect(
          find.descendant(of: leader, matching: find.text('1')),
          findsOneWidget,
        );
        expect(find.text('Mystery ranking'), findsOneWidget);
        expect(find.byKey(const ValueKey('ranking-error')), findsNothing);
      });
    });

    testApp('the seed genres and tags reach the app on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-genre-tag', () async {
        await pumpLive(tester);
        // The seed deals its genres and tags round-robin over the series in
        // title order, so its first series is in the first genre and carries
        // the first tag by slug.
        final genre = find.byKey(const ValueKey('genre-chip-SeedGENRAAA1'));
        await pumpUntilRouteSettled(
          tester,
          genre,
          timeout: const Duration(seconds: 20),
        );
        await tapVisible(tester, genre, scrollable: catalogList());
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('genre-body')),
          timeout: const Duration(seconds: 20),
        );
        expect(find.byKey(const ValueKey('genre-error')), findsNothing);
        expect(find.byKey(const ValueKey('genre-series-empty')), findsNothing);

        final series = find.byKey(
          const ValueKey('series-tile-${ConnectFixtureServer.seedSeriesId}'),
        );
        await tester.tap(find.byKey(const ValueKey('series-filter-order')));
        final byTitle = find.text('Title').last;
        await pumpUntilRouteSettled(tester, byTitle);
        await tester.tap(byTitle);
        await pumpUntilRouteSettled(
          tester,
          series,
          timeout: const Duration(seconds: 20),
        );
        await tapVisible(tester, series);

        final tag = find.byKey(const ValueKey('series-tag-found-family'));
        await pumpUntilRouteSettled(
          tester,
          tag,
          timeout: const Duration(seconds: 20),
        );
        await tapVisible(tester, tag);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('tag-body')),
          timeout: const Duration(seconds: 20),
        );

        expect(find.byKey(const ValueKey('tag-error')), findsNothing);
        expect(find.byKey(const ValueKey('tag-series-empty')), findsNothing);
      });
    });

    testApp('seed series detail is reachable by public id', (tester) async {
      await withFailureScreenshot(tester, 'live-detail', () async {
        await pumpLive(
          tester,
          initialLocation: '/series/${ConnectFixtureServer.seedSeriesId}',
        );
        await pumpUntilFound(
          tester,
          find.text(ConnectFixtureServer.seedSeriesTitle),
          timeout: const Duration(seconds: 20),
        );
        await scrollSeriesTo(
          tester,
          find.text(ConnectFixtureServer.seedEpisodeTitle),
        );

        expect(find.text('Episodes'), findsOneWidget);
        expect(
          find.text(ConnectFixtureServer.seedEpisodeTitle),
          findsOneWidget,
        );
      });
    });

    testApp('a free seed episode reaches the reader on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-viewer', () async {
        await pumpLive(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.seedEpisodeId,
          ),
        );
        // The dev seed gives every episode a body, so a drawn page is what a
        // working round trip looks like here.
        await pumpUntilPagesDrawn(tester);
      });
    });

    testApp('a paid seed episode is locked for an anonymous reader', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-viewer-locked', () async {
        await pumpLive(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('episode-locked')),
          timeout: const Duration(seconds: 20),
        );

        // The lock is only the app's reading of the answer's access. What
        // keeps the body closed is the answer carrying no page of it.
        final httpClient = http.Client();
        addTearDown(httpClient.close);
        final detail =
            await HttpCatalogRepository(
              config: const AppConfig(
                baseUrl: liveBaseUrl,
                tenantHost: liveTenantHost,
              ),
              client: ConnectClient(
                baseUrl: liveBaseUrl,
                httpClient: httpClient,
              ),
            ).getEpisode(
              ConnectFixtureServer.seedSeriesId,
              ConnectFixtureServer.paidEpisodeId,
              locale: 'en',
            );
        expect(detail?.access, EpisodeAccess.locked);
        expect(detail?.images, isEmpty);
      });
    });

    testApp('missing public id is not found on the live API', (tester) async {
      await withFailureScreenshot(tester, 'live-not-found', () async {
        await pumpLive(tester, initialLocation: '/series/ZZZZZZZZZZZZ');
        await pumpUntilFound(
          tester,
          find.textContaining('Series not found'),
          timeout: const Duration(seconds: 20),
        );
      });
    });

    group('a tenant that makes readers prove their age for r18', () {
      /// The rated episode as the live API answers it to [session], read the
      /// way the viewer reads it.
      Future<EpisodeDetail?> readRatedEpisode(AuthSession session) {
        final httpClient = http.Client();
        addTearDown(httpClient.close);
        return HttpCatalogRepository(
          config: const AppConfig(
            baseUrl: liveBaseUrl,
            tenantHost: ageVerificationTenantHost,
          ),
          client: ConnectClient(
            baseUrl: liveBaseUrl,
            httpClient: httpClient,
            accessToken: () => session.accessToken,
          ),
        ).getEpisode(
          ConnectFixtureServer.ageVerificationSeriesId,
          ConnectFixtureServer.ageVerificationEpisodeId,
          locale: 'en',
        );
      }

      testApp('keeps the body closed to a reader with no proven age', (
        tester,
      ) async {
        await withFailureScreenshot(tester, 'live-age-restricted', () async {
          final reader = await signInSeedAccount(
            ConnectFixtureServer.ageVerificationUndeclaredEmail,
            tenantHost: ageVerificationTenantHost,
          );
          await pumpLive(
            tester,
            tenantHost: ageVerificationTenantHost,
            session: reader.session,
            initialLocation: AppRoutes.episodeViewerPath(
              ConnectFixtureServer.ageVerificationSeriesId,
              ConnectFixtureServer.ageVerificationEpisodeId,
            ),
          );
          await pumpUntilFound(
            tester,
            find.byKey(const ValueKey('episode-age-restricted')),
            timeout: const Duration(seconds: 20),
          );

          // The gate is only the app's reading of the answer. What keeps the
          // body closed is the answer carrying no page of it: the episode is
          // free, so a server that skipped the rule would hand them over.
          final detail = await readRatedEpisode(reader.session);
          expect(detail?.access, EpisodeAccess.ageRestricted);
          expect(detail?.images, isEmpty);
        });
      });

      // Without this, an episode that lost its pages would pass the test
      // above on an answer that never had a body to withhold.
      test('answers the body to an adult reader', () async {
        final adult = await signInSeedAccount(
          ConnectFixtureServer.ageVerificationAdultEmail,
          tenantHost: ageVerificationTenantHost,
        );

        final detail = await readRatedEpisode(adult.session);
        expect(detail?.access, EpisodeAccess.free);
        expect(detail?.images, isNotEmpty);
      });
    });

    group("another tenant's catalog", () {
      HttpCatalogRepository catalogOn(String tenantHost) {
        final httpClient = http.Client();
        addTearDown(httpClient.close);
        return HttpCatalogRepository(
          config: AppConfig(baseUrl: liveBaseUrl, tenantHost: tenantHost),
          client: ConnectClient(baseUrl: liveBaseUrl, httpClient: httpClient),
        );
      }

      // Without this, a stack missing the second tenant would pass the test
      // below on ids that name nothing anywhere.
      test('is answered on its own host', () async {
        final catalog = catalogOn(boundaryTenantHost);

        expect(
          await catalog.getSeries(
            ConnectFixtureServer.boundarySeriesId,
            locale: 'en',
          ),
          isNotNull,
        );
        expect(
          await catalog.getEpisode(
            ConnectFixtureServer.boundarySeriesId,
            ConnectFixtureServer.boundaryEpisodeId,
            locale: 'en',
          ),
          isNotNull,
        );
      });

      test("is not found through the seed tenant's host", () async {
        final catalog = catalogOn(liveTenantHost);

        expect(
          await catalog.getSeries(
            ConnectFixtureServer.boundarySeriesId,
            locale: 'en',
          ),
          isNull,
        );
        expect(
          await catalog.getEpisode(
            ConnectFixtureServer.boundarySeriesId,
            ConnectFixtureServer.boundaryEpisodeId,
            locale: 'en',
          ),
          isNull,
        );
      });
    });

    testApp('the seed member signs in and unlocks their ticketed episode', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-sign-in', () async {
        await pumpLive(
          tester,
          initialLocation: AppRoutes.episodeViewerPath(
            ConnectFixtureServer.seedSeriesId,
            ConnectFixtureServer.paidEpisodeId,
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('episode-locked')),
          timeout: const Duration(seconds: 20),
        );

        await tapReachable(tester, find.text('Sign in'));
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
          ConnectFixtureServer.memberPassword,
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );

        // `db/seeds/dev/050_access_tickets.sql` gives this member an access
        // ticket for the episode, so the pages the development seed gave it
        // are what a granted body looks like here.
        await pumpUntilPagesDrawn(tester);
      });
    });

    testApp(
      'a reader turns on multi-factor authentication in the app and signs in with its code and a recovery code',
      (tester) async {
        await withFailureScreenshot(tester, 'live-two-step-app', () async {
          await pumpLive(tester, initialLocation: AppRoutes.account);
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('account-sign-in')),
            timeout: const Duration(seconds: 20),
          );
          await signInFromAccount(
            tester,
            email: ConnectFixtureServer.mfaAppReaderEmail,
          );

          // The API takes each step's code once, so the sign-in after the
          // setup reaches for the next step's rather than waiting for it.
          await turnOnTwoStepAndSignInWithIt(
            tester,
            email: ConnectFixtureServer.mfaAppReaderEmail,
            codeFor: (secret, use) => totpCode(secret, stepsAhead: use),
          );

          // The password alone signs the reader in nowhere now.
          await expectLater(
            signInSeedAccount(ConnectFixtureServer.mfaAppReaderEmail),
            throwsA(isA<TwoStepVerificationRequired>()),
          );
        });
      },
    );

    testApp(
      'a reader who turned on multi-factor authentication on the site is asked for its code in the app',
      (tester) async {
        await withFailureScreenshot(tester, 'live-two-step-site', () async {
          // Turned on through the public API, as the site's Settings ›
          // Security does, so the app has never seen the authenticator.
          final repository = HttpAuthRepository(
            config: const AppConfig(
              baseUrl: liveBaseUrl,
              tenantHost: liveTenantHost,
            ),
          );
          final siteSession = await repository.signIn(
            email: ConnectFixtureServer.mfaSiteReaderEmail,
            password: ConnectFixtureServer.memberPassword,
          );
          final enrollment = await repository.startMfaEnrollment(siteSession);
          await repository.confirmMfaEnrollment(
            siteSession,
            totpCode(enrollment.secret),
          );

          await pumpLive(tester, initialLocation: AppRoutes.account);
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('account-sign-in')),
            timeout: const Duration(seconds: 20),
          );
          await signInFromAccount(
            tester,
            email: ConnectFixtureServer.mfaSiteReaderEmail,
            code: totpCode(enrollment.secret, stepsAhead: 1),
          );

          await tapVisible(
            tester,
            find.byKey(const ValueKey('account-multi-factor-authentication')),
            scrollable: accountList(),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('multi-factor-authentication-remaining')),
            timeout: const Duration(seconds: 20),
          );
          expect(find.text('10 recovery codes left'), findsOneWidget);
        });
      },
    );

    testApp('the seed member opens a purchase from any device', (tester) async {
      await withFailureScreenshot(tester, 'live-purchases', () async {
        await pumpLive(tester, initialLocation: AppRoutes.accountPurchases);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('purchases-sign-in')),
          timeout: const Duration(seconds: 20),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('purchases-sign-in')),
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
          ConnectFixtureServer.memberPassword,
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );

        // The seed records the purchases on the API alone, the way one made
        // on the site reaches a device that never saw the checkout.
        final readable = find.byKey(
          const ValueKey(
            'purchase-row-${ConnectFixtureServer.memberReadablePurchaseId}',
          ),
        );
        final expired = find.byKey(
          const ValueKey(
            'purchase-row-${ConnectFixtureServer.memberExpiredPurchaseId}',
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          readable,
          timeout: const Duration(seconds: 20),
        );
        expect(
          find.descendant(
            of: readable,
            matching: find.byKey(const ValueKey('purchase-readable')),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: expired,
            matching: find.byKey(const ValueKey('purchase-expired')),
          ),
          findsOneWidget,
        );

        await tapReachable(tester, readable);
        await pumpUntilPagesDrawn(tester);
      });
    });

    testApp('the seed member finishes an episode and the API records it', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-episode-read', () async {
        final member = await signInSeedMember();
        // A finish is recorded once and kept, so one already on record would
        // pass this test whether or not the viewer sent anything.
        expect(
          await finishedEpisodeIds(member),
          isNot(contains(ConnectFixtureServer.seedEpisodeId)),
          reason:
              'the stack must start from '
              'db/seeds/scenarios/310_mobile_reader_records.sql',
        );

        await finishSeedEpisode(tester, member.session);

        // The site reads the same history, so what the API answers is what the
        // reader finds there.
        await pumpUntilSeedEpisodeRecorded(tester, member);
      });
    });

    testApp('an episode the seed member finished is in their history', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-reading-history', () async {
        final member = await signInSeedMember();
        await finishSeedEpisode(tester, member.session);
        await pumpUntilSeedEpisodeRecorded(tester, member);

        // A fresh launch, the way the reader comes back to the app later. The
        // app is taken down first: a second one pumped over it would keep the
        // first one's state, router included.
        await tester.pumpWidget(const SizedBox.shrink());
        await pumpLive(
          tester,
          initialLocation: AppRoutes.accountReadingHistory,
          session: member.session,
        );
        final row = find.byKey(
          const ValueKey(
            'reading-history-row-${ConnectFixtureServer.seedEpisodeId}',
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          row,
          timeout: const Duration(seconds: 20),
        );
        expect(
          find.descendant(
            of: row,
            matching: find.textContaining(ConnectFixtureServer.seedSeriesTitle),
          ),
          findsOne,
        );

        await tapReachable(tester, row);
        await pumpUntilPagesDrawn(tester);
      });
    });

    testApp('an episode the seed member removes leaves the API history', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-history-removal', () async {
        final member = await signInSeedMember();
        await finishSeedEpisode(tester, member.session);
        await pumpUntilSeedEpisodeRecorded(tester, member);

        await tester.pumpWidget(const SizedBox.shrink());
        await pumpLive(
          tester,
          initialLocation: AppRoutes.accountReadingHistory,
          session: member.session,
        );
        const episodeId = ConnectFixtureServer.seedEpisodeId;
        final row = find.byKey(
          const ValueKey('reading-history-row-$episodeId'),
        );
        await pumpUntilRouteSettled(
          tester,
          row,
          timeout: const Duration(seconds: 20),
        );

        await tapReachable(
          tester,
          find.byKey(const ValueKey('reading-history-actions-$episodeId')),
        );
        final remove = find.byKey(
          const ValueKey('reading-history-remove-$episodeId'),
        );
        await pumpUntilFound(tester, remove);
        await tapReachable(tester, remove);
        await pumpUntilGone(tester, row);

        expect(await finishedEpisodeIds(member), isNot(contains(episodeId)));
      });
    });

    testApp('the seed recommendations reach the library on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-library-recommended', () async {
        await pumpLive(tester, initialLocation: AppRoutes.library);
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
        // The recommendation order holds every published series, so the seed
        // tenant's is never empty.
        await pumpUntilFound(
          tester,
          find.descendant(
            of: find.byKey(const ValueKey('library-recommended-results')),
            matching: find.byType(SeriesTile),
          ),
          timeout: const Duration(seconds: 20),
        );
        expect(
          find.byKey(const ValueKey('library-recommended-error')),
          findsNothing,
        );
      });
    });

    testApp('the seed series lists related works on the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-series-related', () async {
        await pumpLive(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('series-detail-body')),
          timeout: const Duration(seconds: 20),
        );
        // The seed tenant publishes many series, and the API places every
        // other one in the row, related or not, so the row is never empty
        // here.
        final cards = find.descendant(
          of: find.byKey(const ValueKey('series-related')),
          matching: find.byType(SeriesShelfCard),
        );
        // The row stands under every episode of the series, and a scroll view
        // builds only what is near the screen, so it is read once the screen
        // has been scrolled down to it.
        await scrollSeriesTo(
          tester,
          find.byWidgetPredicate(
            (widget) =>
                widget.key == const ValueKey('series-related') ||
                widget.key == const ValueKey('series-related-loading'),
          ),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('series-related')),
          timeout: const Duration(seconds: 20),
        );
        await scrollSeriesTo(tester, cards.first);
        final first = tester.widget<SeriesShelfCard>(cards.first).series;
        expect(first.id, isNot(ConnectFixtureServer.seedSeriesId));

        await tapReachable(tester, cards.first);
        await pumpUntilRouteSettled(
          tester,
          find.descendant(
            of: find.byType(AppBar),
            matching: find.text(first.title),
          ),
          timeout: const Duration(seconds: 20),
        );
      });
    });

    testApp('the series an episode the seed member finished goes on from it', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-series-progress', () async {
        final member = await signInSeedMember();
        await finishSeedEpisode(tester, member.session);
        await pumpUntilSeedEpisodeRecorded(tester, member);

        await tester.pumpWidget(const SizedBox.shrink());
        await pumpLive(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
          session: member.session,
        );
        final action = find.byKey(const ValueKey('series-reading-action'));
        // The website sends a reader who finished the first episode on to the
        // second, and so does the app, from the same record.
        await pumpUntilRouteSettled(
          tester,
          find.descendant(of: action, matching: find.text('Continue reading')),
          timeout: const Duration(seconds: 20),
        );
        final finished = find.byKey(
          const ValueKey(
            'episode-finished-${ConnectFixtureServer.seedEpisodeId}',
          ),
        );
        await scrollSeriesTo(tester, finished);
        expect(finished, findsOne);

        // Back up to the action, above the rows.
        await tester.scrollUntilVisible(
          action,
          -200,
          scrollable: find.descendant(
            of: find.byKey(const ValueKey('series-detail-body')),
            // The screen's own list, rather than the related row that scrolls
            // across its foot.
            matching: find.byWidgetPredicate(
              (widget) =>
                  widget is Scrollable &&
                  widget.axisDirection == AxisDirection.down,
            ),
          ),
        );
        await tapReachable(tester, action);
        await pumpUntilFound(
          tester,
          find.text('Seed Episode 001-02'),
          timeout: const Duration(seconds: 20),
        );
        await pumpUntilNoPendingFrameCallbacks(tester);
      });
    });

    testApp('the rating the seed member gave a series reaches the app', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-series-own-rating', () async {
        final member = await signInSeedMember();
        final tenantId = await member.tenants.resolve();
        final ctx = ConnectCallContext(
          tenantId: tenantId,
          accessToken: member.session.accessToken,
        );
        final tenant = pb.TenantContext(tenantId: tenantId);
        final catalog = pb.CatalogServiceApi(member.client);
        final ratings = pb.RatingServiceApi(member.client);
        final episode = (await catalog.getEpisodeDetail(
          ctx,
          pb.GetEpisodeDetailRequest(
            publicId: ConnectFixtureServer.seedEpisodeId,
            surface: appClientSurface,
            tenant: tenant,
          ),
        )).episode;
        final series = (await catalog.getSeriesDetail(
          ctx,
          pb.GetSeriesDetailRequest(
            publicId: ConnectFixtureServer.seedSeriesId,
            surface: appClientSurface,
            tenant: tenant,
          ),
        )).series;
        // A reaction to the seed episode, as the website's press makes one,
        // which leaves the member a rating of the series it belongs to.
        await ratings.rateEpisode(
          ctx,
          pb.RateEpisodeRequest(
            episodeId: episode.id,
            presses: 1,
            surface: appClientSurface,
            tenant: tenant,
          ),
        );
        final rating = await ratings.getMySeriesRating(
          ctx,
          pb.GetMySeriesRatingRequest(
            seriesId: series.id,
            surface: appClientSurface,
            tenant: tenant,
          ),
        );
        final average = rating.ratingAverage;

        await pumpLive(
          tester,
          initialLocation: AppRoutes.seriesDetailPath(
            ConnectFixtureServer.seedSeriesId,
          ),
          session: member.session,
        );
        final own = find.byKey(const ValueKey('series-rating-own'));
        await pumpUntilRouteSettled(
          tester,
          own,
          timeout: const Duration(seconds: 20),
        );

        expect(
          find.descendant(
            of: own,
            matching: find.text('Your rating: ${average.toStringAsFixed(1)}'),
          ),
          findsOne,
        );
      });
    });

    testApp('the seed member finds what their follows published', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-follow-updates', () async {
        final member = await signInSeedMember();
        // The seed has the member follow Seed Series 011, its author, and the
        // author of Seed Series 070, and nothing that reaches Seed Series 001.
        final updates = await followUpdates(member);
        final seriesIds = [
          for (final update in updates) update.series.publicId,
        ];
        expect(seriesIds, contains('SeedSERSAA11'));
        expect(seriesIds, isNot(contains(ConnectFixtureServer.seedSeriesId)));

        await pumpLive(
          tester,
          initialLocation: AppRoutes.accountFollowUpdates,
          session: member.session,
        );
        final newest = updates.first;
        final episodeId = newest.episode.publicId;
        final seriesTitle = newest.series.title;
        final row = find.byKey(ValueKey('follow-updates-row-$episodeId'));
        await pumpUntilRouteSettled(
          tester,
          row,
          timeout: const Duration(seconds: 20),
        );
        expect(
          find.descendant(of: row, matching: find.textContaining(seriesTitle)),
          findsOne,
        );

        await tapReachable(
          tester,
          find.byKey(ValueKey('follow-updates-series-$episodeId')),
        );
        await pumpUntilRouteSettled(
          tester,
          find.widgetWithText(AppBar, seriesTitle),
          timeout: const Duration(seconds: 20),
        );
      });
    });

    testApp('the app and the site share the notification preferences', (
      tester,
    ) async {
      await withFailureScreenshot(
        tester,
        'live-notification-preferences',
        () async {
          final member = await signInSeedMember();
          // The seed saves no preference, which the API answers as every cell
          // on but the announcement pushes, and the run leaves them there
          // whichever way it ends.
          addTearDown(
            () => saveNotificationPreferencesAtApi(
              member,
              pb.UpdateNotificationSettingsRequest(
                followedEpisodesInboxEnabled: true,
                followedEpisodesWebPushEnabled: true,
                followedEpisodesMobilePushEnabled: true,
                followedEpisodesEmailEnabled: true,
                followedCreatorsInboxEnabled: true,
                followedCreatorsWebPushEnabled: true,
                followedCreatorsMobilePushEnabled: true,
                followedCreatorsEmailEnabled: true,
                commentsInboxEnabled: true,
                commentsEmailEnabled: true,
                announcementsInboxEnabled: true,
                announcementsWebPushEnabled: false,
                announcementsMobilePushEnabled: false,
                announcementsEmailEnabled: true,
              ),
            ),
          );
          // Turned off, or on, where the site turns it so, so the app has to
          // read the account rather than show the default.
          await saveNotificationPreferencesAtApi(
            member,
            pb.UpdateNotificationSettingsRequest(
              commentsInboxEnabled: false,
              commentsEmailEnabled: false,
              announcementsWebPushEnabled: true,
            ),
          );

          await pumpLive(
            tester,
            initialLocation: AppRoutes.account,
            session: member.session,
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('account-name')),
            timeout: const Duration(seconds: 20),
          );
          final commentsInbox = find.byKey(
            const ValueKey(('account-notification', 'comments', 'inbox')),
          );
          final commentsEmail = find.byKey(
            const ValueKey(('account-notification', 'comments', 'email')),
          );
          final episodesEmail = find.byKey(
            const ValueKey((
              'account-notification',
              'followedEpisodes',
              'email',
            )),
          );
          const creatorsMobilePushKey = ValueKey((
            'account-notification',
            'followedCreators',
            'mobilePush',
          ));
          final creatorsMobilePush = find.byKey(creatorsMobilePushKey);
          await tester.scrollUntilVisible(
            // The section is drawn as soon as the screen is, as a spinner
            // until the settings have been read.
            find.byWidgetPredicate(
              (widget) => switch (widget.key) {
                ValueKey<String>(:final value) => value.startsWith(
                  'account-notification-settings',
                ),
                final key => key == creatorsMobilePushKey,
              },
            ),
            100,
            scrollable: accountList(),
          );
          await pumpUntilFound(
            tester,
            creatorsMobilePush,
            timeout: const Duration(seconds: 20),
          );
          await tester.scrollUntilVisible(
            commentsInbox,
            100,
            scrollable: accountList(),
          );
          expect(tester.widget<SwitchListTile>(commentsInbox).value, isFalse);
          await tester.scrollUntilVisible(
            commentsEmail,
            100,
            scrollable: accountList(),
          );
          expect(tester.widget<SwitchListTile>(commentsEmail).value, isFalse);

          await tapVisible(
            tester,
            creatorsMobilePush,
            scrollable: accountList(),
          );
          await pumpUntilTrueAsync(
            tester,
            () async => !(await notificationPreferencesAtApi(
              member,
            )).followedCreatorsMobilePushEnabled,
            description: 'the API to hold the cell the app saved',
          );
          final stored = await notificationPreferencesAtApi(member);
          expect(stored.commentsInboxEnabled, isFalse);
          expect(stored.commentsEmailEnabled, isFalse);
          expect(stored.followedCreatorsInboxEnabled, isTrue);
          expect(stored.followedEpisodesMobilePushEnabled, isTrue);
          expect(stored.followedEpisodesEmailEnabled, isTrue);
          expect(
            tester.widget<SwitchListTile>(creatorsMobilePush).value,
            isFalse,
          );

          await tapVisible(tester, episodesEmail, scrollable: accountList());
          await pumpUntilTrueAsync(
            tester,
            () async => !(await notificationPreferencesAtApi(
              member,
            )).followedEpisodesEmailEnabled,
            description: 'the API to hold the email cell the app saved',
          );
          final emailed = await notificationPreferencesAtApi(member);
          expect(emailed.commentsEmailEnabled, isFalse);
          expect(emailed.followedCreatorsEmailEnabled, isTrue);
          expect(emailed.announcementsEmailEnabled, isTrue);
          expect(emailed.followedCreatorsMobilePushEnabled, isFalse);
          expect(tester.widget<SwitchListTile>(episodesEmail).value, isFalse);

          final announcementsWebPush = find.byKey(
            const ValueKey((
              'account-notification',
              'announcements',
              'webPush',
            )),
          );
          final announcementsMobilePush = find.byKey(
            const ValueKey((
              'account-notification',
              'announcements',
              'mobilePush',
            )),
          );
          await tester.scrollUntilVisible(
            announcementsMobilePush,
            100,
            scrollable: accountList(),
          );
          expect(
            tester.widget<SwitchListTile>(announcementsWebPush).value,
            isTrue,
          );
          expect(
            tester.widget<SwitchListTile>(announcementsMobilePush).value,
            isFalse,
          );
          await tapVisible(
            tester,
            announcementsMobilePush,
            scrollable: accountList(),
          );
          await pumpUntilTrueAsync(
            tester,
            () async => (await notificationPreferencesAtApi(
              member,
            )).announcementsMobilePushEnabled,
            description: 'the API to hold the announcement push the app saved',
          );
          final announced = await notificationPreferencesAtApi(member);
          expect(announced.announcementsWebPushEnabled, isTrue);
          expect(announced.followedEpisodesEmailEnabled, isFalse);
          expect(
            tester.widget<SwitchListTile>(announcementsMobilePush).value,
            isTrue,
          );
          expect(
            find.byKey(
              const ValueKey('account-notification-preferences-failure'),
            ),
            findsNothing,
          );
        },
      );
    });

    testApp('the live API takes a sign-up and holds the account back', (
      tester,
    ) async {
      // A fresh address per run, because the account the last one created is
      // still in the seeded database and every sign-up is answered the same
      // way whether or not the address is taken.
      final email =
          'live-signup-${DateTime.now().microsecondsSinceEpoch}'
          '@example.test';
      await withFailureScreenshot(tester, 'live-sign-up', () async {
        await pumpLive(tester, initialLocation: AppRoutes.signUp);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('sign-up-submit')),
          timeout: const Duration(seconds: 20),
        );

        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-name')),
          'Live Signup Reader',
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-email')),
          email,
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-password')),
          'live-signup-password',
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('sign-up-password-confirm')),
          'live-signup-password',
        );
        await tapVisible(tester, find.byKey(const ValueKey('sign-up-submit')));
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('sign-up-pending')),
          timeout: const Duration(seconds: 20),
        );

        // The link is in a mailbox this test cannot read, so what it can
        // prove is the half the API owns: the account exists and Login keeps
        // refusing it until the address is confirmed. The worker opens the
        // account a moment after the sign-up answers, so a sign-in that beats
        // it is refused as an unknown address and tried again.
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-up-pending-sign-in')),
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
          'live-signup-password',
        );
        final resend = find.byKey(
          const ValueKey('sign-in-resend-verification'),
        );
        final deadline = DateTime.now().add(const Duration(seconds: 30));
        while (resend.evaluate().isEmpty && DateTime.now().isBefore(deadline)) {
          await tapReachable(
            tester,
            find.byKey(const ValueKey('sign-in-submit')),
          );
          final attemptEnd = DateTime.now().add(const Duration(seconds: 3));
          while (resend.evaluate().isEmpty &&
              DateTime.now().isBefore(attemptEnd)) {
            await tester.pump(const Duration(milliseconds: 50));
          }
        }
        expect(resend, findsOne);
      });
    });

    testApp('the live API takes a password reset request', (tester) async {
      // An address nobody has signed up with, which the API answers exactly
      // like a registered one, so the seed member's password and mail
      // allowance are left alone.
      final email =
          'live-reset-${DateTime.now().microsecondsSinceEpoch}'
          '@example.test';
      await withFailureScreenshot(tester, 'live-password-reset', () async {
        await pumpLive(tester, initialLocation: AppRoutes.resetPassword);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('reset-password-submit')),
          timeout: const Duration(seconds: 20),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('reset-password-email')),
          email,
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('reset-password-submit')),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('reset-password-sent')),
          timeout: const Duration(seconds: 20),
        );
      });
    });

    testApp('the live API refuses a reset link it never issued', (
      tester,
    ) async {
      // The real link is in a mailbox this test cannot read, so what it can
      // prove of that half is that a stray token is answered as a dead link
      // with the way back.
      await withFailureScreenshot(tester, 'live-reset-invalid', () async {
        await pumpLive(
          tester,
          initialLocation: '${AppRoutes.confirmPassword}?token=never-issued',
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('confirm-password-submit')),
          timeout: const Duration(seconds: 20),
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('confirm-password-password')),
          'live-reset-password',
        );
        await typeText(
          tester,
          find.byKey(const ValueKey('confirm-password-password-confirm')),
          'live-reset-password',
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('confirm-password-submit')),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('confirm-password-request-again')),
          timeout: const Duration(seconds: 20),
        );
      });
    });

    testApp('the seed member reads and clears a notification from the live API', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-notifications', () async {
        final member = await signInSeedMember();
        Future<bool?> isRead() => isReadAtApi(
          member,
          rows: (ctx, tenant) async => [
            for (final row
                in (await pb.NotificationServiceApi(
                      member.client,
                    ).listNotifications(
                      ctx,
                      pb.ListNotificationsRequest(tenant: tenant),
                    ))
                    .notifications)
              (id: row.id, isRead: row.isRead),
          ],
          id: ConnectFixtureServer.memberNotificationId,
        );
        // A row already read would pass whether or not the app sent a mark.
        expect(
          await isRead(),
          isFalse,
          reason:
              'the stack must start from '
              'db/seeds/scenarios/310_mobile_reader_records.sql',
        );

        await pumpLive(tester, initialLocation: AppRoutes.notifications);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(const ValueKey('notifications-sign-in')),
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('notifications-sign-in')),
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
          ConnectFixtureServer.memberPassword,
        );
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-in-submit')),
        );

        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey(
              'notification-unread-${ConnectFixtureServer.memberNotificationId}',
            ),
          ),
          timeout: const Duration(seconds: 20),
        );
        await tapReachable(
          tester,
          find.byKey(
            const ValueKey(
              'notification-${ConnectFixtureServer.memberNotificationId}',
            ),
          ),
        );
        await pumpUntilPagesDrawn(tester);

        // The site reads the same record, so the bell it shows this member
        // has the row read as well.
        await pumpUntilReadAtApi(tester, isRead);
      });
    });

    testApp('a visitor reads the live announcements', (tester) async {
      await withFailureScreenshot(tester, 'live-announcements', () async {
        await pumpLive(tester, initialLocation: AppRoutes.announcements);
        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey(
              'announcement-row-${ConnectFixtureServer.memberAnnouncementId}',
            ),
          ),
          timeout: const Duration(seconds: 20),
        );
        expect(find.byKey(const ValueKey('announcements-error')), findsNothing);
      });
    });

    testApp('the seed member reads a live announcement and it stays read', (
      tester,
    ) async {
      await withFailureScreenshot(tester, 'live-announcement-read', () async {
        final member = await signInSeedMember();
        Future<bool?> isRead() => isReadAtApi(
          member,
          rows: (ctx, tenant) async => [
            for (final row
                in (await pb.AuthServiceApi(member.client).listAnnouncements(
                  ctx,
                  pb.ListAnnouncementsRequest(tenant: tenant),
                )).announcements)
              (id: row.id, isRead: row.isRead),
          ],
          id: ConnectFixtureServer.memberAnnouncementId,
        );
        expect(
          await isRead(),
          isFalse,
          reason:
              'the stack must start from '
              'db/seeds/scenarios/310_mobile_reader_records.sql',
        );

        await pumpLive(
          tester,
          initialLocation: AppRoutes.announcements,
          session: member.session,
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey(
              'announcement-unread-${ConnectFixtureServer.memberAnnouncementId}',
            ),
          ),
          timeout: const Duration(seconds: 20),
        );
        await tapReachable(
          tester,
          find.byKey(
            const ValueKey(
              'announcement-row-${ConnectFixtureServer.memberAnnouncementId}',
            ),
          ),
        );
        await pumpUntilRouteSettled(
          tester,
          find.byKey(
            const ValueKey(
              'announcement-${ConnectFixtureServer.memberAnnouncementId}',
            ),
          ),
        );

        await pumpUntilReadAtApi(tester, isRead);
      });
    });

    group('an announcement delivered to the seed member alone', () {
      const targetedId = ConnectFixtureServer.memberTargetedAnnouncementId;
      final targetedRow = find.byKey(
        const ValueKey('announcement-row-$targetedId'),
      );
      final publicRow = find.byKey(
        const ValueKey(
          'announcement-row-${ConnectFixtureServer.memberAnnouncementId}',
        ),
      );

      /// The first page of the announcements as [reader] reads them.
      Future<Iterable<({String id, bool isRead})>> listFor(
        ({ConnectClient client, TenantResolver tenants, AuthSession session})
        reader,
        ConnectCallContext ctx,
        pb.TenantContext tenant,
      ) async => [
        for (final row
            in (await pb.AuthServiceApi(reader.client).listAnnouncements(
              ctx,
              pb.ListAnnouncementsRequest(tenant: tenant),
            )).announcements)
          (id: row.id, isRead: row.isRead),
      ];

      testApp(
        'the seed member reads a live targeted announcement until signing out',
        (tester) async {
          await withFailureScreenshot(
            tester,
            'live-targeted-announcement',
            () async {
              final member = await signInSeedMember();
              Future<bool?> isRead() => isReadAtApi(
                member,
                rows: (ctx, tenant) => listFor(member, ctx, tenant),
                id: targetedId,
              );
              // Null would be a stack that delivered it to nobody.
              expect(
                await isRead(),
                isFalse,
                reason:
                    'the stack must start from '
                    'db/seeds/scenarios/310_mobile_reader_records.sql',
              );

              await pumpLive(
                tester,
                initialLocation: AppRoutes.announcements,
                session: member.session,
              );
              await pumpUntilRouteSettled(
                tester,
                targetedRow,
                timeout: const Duration(seconds: 20),
              );
              expect(publicRow, findsOneWidget);
              expect(
                find.byKey(const ValueKey('announcement-unread-$targetedId')),
                findsOneWidget,
              );

              await tapReachable(tester, targetedRow);
              await pumpUntilRouteSettled(
                tester,
                find.byKey(const ValueKey('announcement-$targetedId')),
              );
              expect(
                find.text(ConnectFixtureServer.memberTargetedAnnouncementTitle),
                findsOneWidget,
              );
              await pumpUntilReadAtApi(tester, isRead);

              await tapBack(tester);
              await pumpUntilRouteSettled(tester, targetedRow);
              await tapReachable(
                tester,
                find.byKey(const ValueKey('tab-account')),
              );
              await pumpUntilRouteSettled(
                tester,
                find.byKey(const ValueKey('account-name')),
              );
              await tapVisible(
                tester,
                find.byKey(const ValueKey('account-sign-out')),
                scrollable: accountList(),
              );
              await pumpUntilRouteSettled(
                tester,
                find.text('You are not signed in.'),
              );
              await tapReachable(
                tester,
                find.byKey(const ValueKey('tab-home')),
              );

              // The home tab keeps the list it was on, read again as a visitor.
              await pumpUntilRouteSettled(tester, publicRow);
              expect(targetedRow, findsNothing);
            },
          );
        },
      );

      testApp(
        'a live targeted announcement is hidden from a reader outside it',
        (tester) async {
          await withFailureScreenshot(
            tester,
            'live-targeted-announcement-outside',
            () async {
              // `db/seeds/scenarios/730_creator_pages.sql` adds this reader,
              // who does not follow Seed Series 011.
              final reader = await signInSeedAccount(
                'creator-reader@example.com',
              );
              final tenantId = await reader.tenants.resolve();
              final ctx = ConnectCallContext(
                tenantId: tenantId,
                accessToken: reader.session.accessToken,
              );
              final tenant = pb.TenantContext(tenantId: tenantId);
              expect(
                [for (final row in await listFor(reader, ctx, tenant)) row.id],
                allOf(
                  contains(ConnectFixtureServer.memberAnnouncementId),
                  isNot(contains(targetedId)),
                ),
              );

              await pumpLive(
                tester,
                initialLocation: AppRoutes.announcements,
                session: reader.session,
              );
              await pumpUntilRouteSettled(
                tester,
                publicRow,
                timeout: const Duration(seconds: 20),
              );
              expect(targetedRow, findsNothing);

              // The address the member could open is no announcement to anyone
              // else.
              await pumpLive(
                tester,
                initialLocation: AppRoutes.announcementPath(targetedId),
                session: reader.session,
              );
              await pumpUntilRouteSettled(
                tester,
                find.byKey(const ValueKey('announcement-not-found')),
                timeout: const Duration(seconds: 20),
              );
            },
          );
        },
      );
    });

    group('content views', () {
      /// The views recorder the app builds, as [accessToken] would send them.
      HttpContentViewRepository contentViews({
        String accessToken = '',
        AnonymousIdStore? anonymousIds,
        http.Client? httpClient,
      }) {
        final sender = httpClient ?? http.Client();
        addTearDown(sender.close);
        final client = ConnectClient(
          baseUrl: liveBaseUrl,
          httpClient: sender,
          accessToken: () => accessToken,
        );
        return HttpContentViewRepository(
          client: client,
          tenants: TenantResolver(client: client, tenantHost: liveTenantHost),
          anonymousIds: anonymousIds ?? MemoryAnonymousIdStore(),
        );
      }

      /// The internal ids of the seed series and its first episode, read
      /// from the live series detail as the app reads them before a view.
      Future<({String series, String episode})> seedInternalIds() async {
        final catalog = HttpCatalogRepository(
          config: const AppConfig(
            baseUrl: liveBaseUrl,
            tenantHost: liveTenantHost,
          ),
        );
        final detail = await catalog.getSeries(
          ConnectFixtureServer.seedSeriesId,
          locale: 'en',
        );
        final episode = detail!.episodes.firstWhere(
          (item) => item.id == ConnectFixtureServer.seedEpisodeId,
        );
        return (series: detail.series.internalId, episode: episode.internalId);
      }

      // The API answers a view with an empty message whether it recorded,
      // deduplicated, or dropped it, so acceptance is all these two can see.
      test('the live API accepts a series and an episode view', () async {
        final views = contentViews();
        final ids = await seedInternalIds();

        await expectLater(
          views.record(ContentViewKind.series, ids.series),
          completes,
        );
        await expectLater(
          views.record(ContentViewKind.episode, ids.episode),
          completes,
        );
      });

      test('the live API accepts a signed-in reader\'s view', () async {
        final member = await signInSeedMember();
        final ids = await seedInternalIds();

        await expectLater(
          contentViews(
            accessToken: member.session.accessToken,
          ).record(ContentViewKind.episode, ids.episode),
          completes,
        );
      });

      test('the live API refuses a view of a work it does not show', () async {
        await expectLater(
          contentViews().record(
            ContentViewKind.series,
            '018f0e6a-ffff-7000-8000-000000000000',
          ),
          throwsA(
            isA<ConnectException>().having(
              (error) => error.isNotFound,
              'isNotFound',
              isTrue,
            ),
          ),
        );
      });

      test(
        'the Secure identifier the live API mints over plain HTTP is not kept',
        // `false` would run this test even where the group is skipped.
        skip: Uri.parse(liveBaseUrl).isScheme('https')
            ? 'the live API is served over HTTPS'
            : null,
        () async {
          final anonymousIds = MemoryAnonymousIdStore();
          final httpClient = _SetCookieRecorder();
          final ids = await seedInternalIds();

          await contentViews(
            anonymousIds: anonymousIds,
            httpClient: httpClient,
          ).record(ContentViewKind.series, ids.series);

          expect(
            httpClient.setCookies,
            contains(allOf(contains('publira_aid='), contains('Secure'))),
          );
          expect(anonymousIds.anonymousId, isNull);
        },
      );
    });

    testApp('wrong credentials are rejected by the live API', (tester) async {
      await withFailureScreenshot(tester, 'live-sign-in-error', () async {
        await pumpLive(tester, initialLocation: AppRoutes.signIn);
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
          timeout: const Duration(seconds: 20),
        );
        expect(invalidCredentialsError(), findsOneWidget);
      });
    });
  });
}
