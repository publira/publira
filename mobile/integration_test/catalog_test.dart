import 'dart:io';

import 'package:fixnum/fixnum.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/announcements/dismissed_announcement_store.dart';
import 'package:publira/api/client_surface.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/connect_exception.dart';
import 'package:publira/api/episode_page_store.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/auth.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/coin.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/notification.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/page.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/subscription.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/tenant.pb.dart' as pb;
import 'package:publira/api/image_cipher.dart';
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/account_icon_picker.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/http_auth_repository.dart';
import 'package:publira/auth/session_store.dart';
import 'package:publira/auth/two_step_verification.dart';
import 'package:publira/catalog/catalog_shelf.dart';
import 'package:publira/catalog/http_catalog_repository.dart';
import 'package:publira/catalog/series_tile.dart';
import 'package:publira/config.dart';
import 'package:publira/content_views/anonymous_id_store.dart';
import 'package:publira/content_views/content_view_repository.dart';
import 'package:publira/content_views/http_content_view_repository.dart';
import 'package:publira/links/external_browser.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/file_offline_library.dart';
import 'package:publira/purchase/payment_provider_choice.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/ranking_screen.dart';

import '../test/support/catalog_steps.dart';
import '../test/support/connect_fixture_server.dart';
import '../test/support/fake_account_icon_picker.dart';
import '../test/support/fake_auth.dart';
import '../test/support/fake_links.dart';
import '../test/support/fake_purchase.dart';
import '../test/support/icon_images.dart';
import '../test/support/live_api_precondition.dart';
import '../test/support/pump_until.dart';
import '../test/support/tap.dart';
import '../test/support/tooltip.dart';
import '../test/support/window_focus_precondition.dart';
import 'support/artifacts.dart';
import 'support/test_app.dart';
import 'support/two_step.dart';
import 'support/type_text.dart';

/// Live public API, used when CI / `pnpm e2e:mobile` starts publira server.
const _liveApi = bool.fromEnvironment('PUBLIRA_LIVE_API');

/// The seed member's session, as a launch that restores one from the keychain
/// hands it over.
AuthSession memberSession() => AuthSession(
  accessToken: ConnectFixtureServer.memberAccessToken,
  userPublicId: ConnectFixtureServer.memberPublicId,
  userName: ConnectFixtureServer.memberName,
  expiresAt: DateTime.now().toUtc().add(const Duration(hours: 24)),
);

/// The account tab as only a signed-in reader sees it.
///
/// A guest gets the same tab with an outlined icon, so its key alone only
/// proves the bar is on screen.
Finder signedInAccountEntry() => find.descendant(
  of: find.byKey(const ValueKey('tab-account')),
  matching: find.byIcon(Icons.person),
);

/// The signed-in account screen's list, whose rows a finder matches only while
/// they are on screen.
Finder accountList() => find.descendant(
  of: find.byKey(const ValueKey('account-list')),
  matching: find.byType(Scrollable),
);

/// Signs [email] in from the account screen on screen, signed out, and waits
/// for the screen to show the account: with the password alone where
/// [code] is `null`, and otherwise with the password and then [code] at the
/// code step, a recovery code where [recovery] says so.
Future<void> signInFromAccount(
  WidgetTester tester, {
  required String email,
  String? code,
  bool recovery = false,
}) async {
  await tapReachable(tester, find.byKey(const ValueKey('account-sign-in')));
  await pumpUntilRouteSettled(
    tester,
    find.byKey(const ValueKey('sign-in-submit')),
  );
  if (code == null) {
    await typeText(tester, find.byKey(const ValueKey('sign-in-email')), email);
    await typeText(
      tester,
      find.byKey(const ValueKey('sign-in-password')),
      ConnectFixtureServer.memberPassword,
    );
    await tapReachable(tester, find.byKey(const ValueKey('sign-in-submit')));
  } else {
    await signInToCodeStep(
      tester,
      email: email,
      password: ConnectFixtureServer.memberPassword,
    );
    await enterTwoStepCode(tester, code, recovery: recovery);
  }
  await pumpUntilRouteSettled(
    tester,
    find.byKey(const ValueKey('account-name')),
    timeout: const Duration(seconds: 20),
  );
}

/// The sign-in form's error as it reads for a wrong email address or
/// password.
///
/// The form draws `sign-in-error` for every refusal and only words it by its
/// reason, so the key alone would also match a rate limit or a lost
/// connection.
Finder invalidCredentialsError() => find.descendant(
  of: find.byKey(const ValueKey('sign-in-error')),
  matching: find.text(
    'That email address or password is incorrect. Check them and try again.',
  ),
);

/// Signs out from the account screen on screen.
Future<void> signOutFromAccount(WidgetTester tester) async {
  await tapVisible(
    tester,
    find.byKey(const ValueKey('account-sign-out')),
    scrollable: accountList(),
  );
  await pumpUntilFound(tester, find.byKey(const ValueKey('account-sign-in')));
}

/// The reader [email], signed in on the account screen with a password
/// alone, turns two-step verification on from it, signs out, and signs in
/// with the password and the authenticator's code, and then with a recovery
/// code. [codeFor] answers the authenticator's code for the setup key and the
/// number of codes asked for before, 0 at the setup.
Future<void> turnOnTwoStepAndSignInWithIt(
  WidgetTester tester, {
  required String email,
  required String Function(String secret, int use) codeFor,
}) async {
  await tapVisible(
    tester,
    find.byKey(const ValueKey('account-two-step-verification')),
    scrollable: accountList(),
  );
  final (:secret, :recoveryCodes) = await turnOnTwoStep(
    tester,
    codeFor: (secret) => codeFor(secret, 0),
  );
  // The list keeps its scroll offset, but the rows above the one the screen
  // was opened from can still have been loading when it was tapped, and they
  // settle to another height while the two-step screen covers them. That row
  // can therefore come back outside the viewport, where a finder does not see
  // it, so this waits for the list itself, and signing out scrolls to its row.
  await tapBack(tester);
  await pumpUntilRouteSettled(tester, accountList());

  await signOutFromAccount(tester);
  await signInFromAccount(tester, email: email, code: codeFor(secret, 1));

  await signOutFromAccount(tester);
  await signInFromAccount(
    tester,
    email: email,
    code: recoveryCodes.first,
    recovery: true,
  );
}

/// Waits for the reader to come to rest on top and draw the pages it built.
///
/// [pumpUntilFound] on the page view returns on the first frame the reader
/// exists, which is while it still slides in and its pages are still being
/// fetched.
Future<void> pumpUntilPagesDrawn(
  WidgetTester tester, {
  // Longer than the waits that only cover a request: a page is fetched,
  // decrypted, and then decoded, and an emulator decodes in software.
  Duration timeout = const Duration(seconds: 30),
}) async {
  await pumpUntilRouteSettled(
    tester,
    find.byKey(const ValueKey('episode-page-view')),
    timeout: timeout,
  );
  await pumpUntilTrue(
    tester,
    () {
      final pages = tester.widgetList<RawImage>(
        find.descendant(
          of: find.byKey(const ValueKey('episode-page-view')),
          matching: find.byType(RawImage),
        ),
      );
      return pages.isNotEmpty && pages.every((page) => page.image != null);
    },
    description: 'the reader to draw the pages it built',
    timeout: timeout,
  );
}

/// Scrolls the series screen until [finder] is on it.
///
/// The screen carries the follow controls and a row per author above its
/// episodes, so an episode sits below the fold on a phone, and a lazy list
/// neither builds nor hit-tests what no viewport has reached. Reaching a row
/// therefore includes scrolling to it; one already on screen stays where it
/// is. The list is named so the drag cannot land on the catalog behind it.
Future<void> scrollSeriesTo(WidgetTester tester, Finder finder) async {
  await tester.scrollUntilVisible(
    finder,
    200,
    scrollable: find.descendant(
      of: find.byKey(const ValueKey('series-detail-body')),
      // The screen's own list, rather than the related row that scrolls
      // across its foot.
      matching: find.byWidgetPredicate(
        (widget) =>
            widget is Scrollable && widget.axisDirection == AxisDirection.down,
      ),
    ),
  );
}

/// Pumps until [finder] matches on the catalog and its route has come to rest,
/// scrolling the catalog down half a screen at a time while it does not.
///
/// The shelves above the whole catalog fill a phone's screen, and a lazy list
/// builds nothing the viewport has not neared, so a reader scrolls to the
/// first row of it and so does a test. Only what lies below is reached.
Future<void> pumpUntilCatalogShows(
  WidgetTester tester,
  Finder finder, {
  Duration timeout = const Duration(seconds: 10),
}) async {
  await pumpUntilTrue(
    tester,
    () {
      if (finder.evaluate().isNotEmpty) {
        return true;
      }
      if (catalogList().evaluate().isNotEmpty) {
        final position = tester.state<ScrollableState>(catalogList()).position;
        position.jumpTo(
          (position.pixels + position.viewportDimension / 2).clamp(
            position.minScrollExtent,
            position.maxScrollExtent,
          ),
        );
      }
      return false;
    },
    description: '$finder on the catalog',
    timeout: timeout,
  );
  await pumpUntilRouteSettled(tester, finder, timeout: timeout);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  // A tap whose offset does not land on the widget it was given is delivered
  // to whatever is drawn there, and every wait after it then times out on a
  // finder that has nothing to do with the miss. Failing at the tap is what
  // names the row that was not on screen.
  WidgetController.hitTestWarningShouldBeFatal = true;

  setUpAll(expectWindowFocus);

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
        final author = find.byKey(const ValueKey('creator-tile-SeedAUTHAAA1'));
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
        final third = find.byKey(const ValueKey('creator-tile-SeedAUTHAAA3'));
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
        await pumpUntilFound(tester, payjp);
        await tester.pumpAndSettle();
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
        for (var page = 2; page <= total; page++) {
          await tapReachable(
            tester,
            find.byKey(const ValueKey('episode-next-page')),
          );
          await pumpUntilFound(tester, find.text('$page / $total'));
          await pumpUntilNoPendingFrameCallbacks(tester);
        }
        await tapReachable(
          tester,
          find.byKey(const ValueKey('episode-next-page')),
        );
        final tip = find.byKey(const ValueKey('episode-end-tip'));
        await pumpUntilFound(tester, tip);

        await tapReachable(tester, tip);
        final amount = find.byKey(const ValueKey('tip-amount-300'));
        await pumpUntilFound(tester, amount);
        await tester.pumpAndSettle();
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
          find.byKey(const ValueKey('series-checkout-confirming')),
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
        // The re-reads the return started end while the episode is open.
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
        nextAvailableAt: DateTime.now()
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
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-up-submit')),
        );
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
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-up-submit')),
        );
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
      'a reader turns on two-step verification and signs in with its code and a recovery code',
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
        final author = find.byKey(const ValueKey('creator-tile-SeedAUTHAAA1'));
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
        final author = find.byKey(const ValueKey('creator-tile-SeedAUTHA1AA'));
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
        await tester.pumpAndSettle();
        await tester.tap(find.text('Title').last);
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
      'a reader turns on two-step verification in the app and signs in with its code and a recovery code',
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
      'a reader who turned on two-step verification on the site is asked for its code in the app',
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
            find.byKey(const ValueKey('account-two-step-verification')),
            scrollable: accountList(),
          );
          await pumpUntilRouteSettled(
            tester,
            find.byKey(const ValueKey('two-step-verification-remaining')),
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
          reason: 'the stack must start from a fresh seed',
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
        await tapReachable(
          tester,
          find.byKey(const ValueKey('sign-up-submit')),
        );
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
      }) {
        final httpClient = http.Client();
        addTearDown(httpClient.close);
        final client = ConnectClient(
          baseUrl: liveBaseUrl,
          httpClient: httpClient,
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

      test('the live API takes a series and an episode view', () async {
        final views = contentViews();
        final ids = await seedInternalIds();

        await views.record(ContentViewKind.series, ids.series);
        await views.record(ContentViewKind.episode, ids.episode);
      });

      test('the live API takes a signed-in reader\'s view', () async {
        final member = await signInSeedMember();
        final ids = await seedInternalIds();

        await contentViews(
          accessToken: member.session.accessToken,
        ).record(ContentViewKind.episode, ids.episode);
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
        'the Secure identifier the live API mints is not kept over HTTP',
        () async {
          final anonymousIds = MemoryAnonymousIdStore();
          final ids = await seedInternalIds();

          await contentViews(
            anonymousIds: anonymousIds,
          ).record(ContentViewKind.series, ids.series);

          expect(
            anonymousIds.anonymousId,
            Uri.parse(liveBaseUrl).isScheme('https') ? isNotNull : isNull,
          );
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

  group('secure session store', () {
    const store = SecureSessionStore();

    tearDown(() async {
      await store.clear();
    });

    testApp('a written session survives a new store instance', (tester) async {
      const session = AuthSession(
        accessToken: 'stored-access-token',
        userPublicId: ConnectFixtureServer.memberPublicId,
        userName: ConnectFixtureServer.memberName,
      );

      await store.write(session);
      // A second instance stands in for the next launch: nothing is carried
      // over in memory, so what comes back came from the platform keychain.
      final restored = await const SecureSessionStore().read();

      expect(restored?.accessToken, session.accessToken);
      expect(restored?.userPublicId, session.userPublicId);
      expect(restored?.userName, session.userName);

      await store.clear();
      expect(await const SecureSessionStore().read(), isNull);
    });
  });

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

/// Removes the temporary directory [libraries] wrote under, if it is still
/// there, once none of them writes any more.
///
/// The app the test pumped saves what it reads without waiting for the save,
/// so a page or an index can still be landing in the directory after the test
/// body has finished, and a recursive delete that lists the directory before
/// such a write fails on a directory that is no longer empty.
Future<void> removeOfflineRoot(
  Directory directory,
  Iterable<FileOfflineLibrary> libraries,
) async {
  await Future.wait([for (final library in libraries) library.close()]);
  if (await directory.exists()) {
    await directory.delete(recursive: true);
  }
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
