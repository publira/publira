import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_links.dart';
import 'support/pump_until.dart';

void main() {
  final seriesId = fixtureSeries.first.id;
  final episodeId = '$seriesId-ep-1';

  late GoRouter router;
  late FakeCatalogRepository catalog;
  late FakeIncomingLinks incoming;
  late FakeShareSheet share;

  setUp(() {
    router = createAppRouter();
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(),
    );
    incoming = FakeIncomingLinks();
    share = FakeShareSheet();
    addTearDown(incoming.close);
  });

  Future<void> pumpApp(
    WidgetTester tester, {
    String initialLocation = AppRoutes.catalog,
    ValueNotifier<String?>? tenantDefaultLocale,
  }) async {
    router = createAppRouter(initialLocation: initialLocation);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(),
        site: const PublicSite(host: 'localhost'),
        incomingLinks: incoming,
        share: share,
        tenantDefaultLocale: tenantDefaultLocale,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  testWidgets('a series link opens the series', (tester) async {
    incoming.initialUri = Uri.parse('https://localhost/series/$seriesId');
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(find.text(fixtureSeries.first.title), findsWidgets);
    expect(
      router.routerDelegate.currentConfiguration.uri.path,
      '/series/$seriesId',
    );
  });

  testWidgets('a link that launches the app opens once the session is back', (
    tester,
  ) async {
    incoming.initialUri = Uri.parse('https://localhost/series/$seriesId');
    final authRepository = FakeAuthRepository()
      ..refreshGate = Completer<void>();
    final auth = fakeAuthController(
      storedSession: fakeSession,
      repository: authRepository,
    );
    router = createAppRouter();
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: auth,
        site: const PublicSite(host: 'localhost'),
        incomingLinks: incoming,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(router.state.uri.path, AppRoutes.catalog);

    authRepository.refreshGate!.complete();
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(auth.isSignedIn, isTrue);
    expect(router.state.uri.path, AppRoutes.seriesDetailPath(seriesId));
  });

  testWidgets('an episode link opens the viewer on top of its series', (
    tester,
  ) async {
    incoming.initialUri = Uri.parse(
      'https://localhost/series/$seriesId/episodes/$episodeId',
    );
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    expect(find.text('${fixtureSeries.first.title} #1'), findsOneWidget);
  });

  testWidgets('a locale-prefixed series link opens the same series', (
    tester,
  ) async {
    incoming.initialUri = Uri.parse('https://localhost/en/series/$seriesId');
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(find.text(fixtureSeries.first.title), findsWidgets);
  });

  testWidgets('a link that arrives while the app is open replaces the stack', (
    tester,
  ) async {
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text(fixtureSeries.first.title));

    incoming.deliver(Uri.parse('https://localhost/series/$seriesId'));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(find.text('Episodes', skipOffstage: false), findsOneWidget);
  });

  testWidgets('a link to another series shows that series', (tester) async {
    final other = fixtureSeries[1];
    incoming.initialUri = Uri.parse('https://localhost/series/$seriesId');
    await pumpApp(tester);
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    final body = find.byKey(const ValueKey('series-detail-body'));
    incoming.deliver(Uri.parse('https://localhost/series/${other.id}'));
    await pumpUntilFound(
      tester,
      find.descendant(of: body, matching: find.text(other.title)),
    );

    expect(router.state.uri.path, AppRoutes.seriesDetailPath(other.id));
    expect(
      find.descendant(of: body, matching: find.text(fixtureSeries.first.title)),
      findsNothing,
    );
  });

  testWidgets('a link to another episode shows that episode', (tester) async {
    final otherEpisodeId = '$seriesId-ep-2';
    incoming.initialUri = Uri.parse(
      'https://localhost/series/$seriesId/episodes/$episodeId',
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text('${fixtureSeries.first.title} #1'));

    incoming.deliver(
      Uri.parse('https://localhost/series/$seriesId/episodes/$otherEpisodeId'),
    );
    await pumpUntilFound(tester, find.text('${fixtureSeries.first.title} #2'));

    expect(find.text('${fixtureSeries.first.title} #1'), findsNothing);

    await tester.tap(find.byKey(const ValueKey('episode-share')));
    await tester.pump();

    expect(
      share.url,
      Uri.parse('https://localhost/series/$seriesId/episodes/$otherEpisodeId'),
    );
    expect(share.title, '${fixtureSeries.first.title} #2');
  });

  testWidgets('a link that arrives on another tab opens on the home tab and '
      'leaves that tab as it was', (tester) async {
    await pumpApp(tester, initialLocation: AppRoutes.search);
    await pumpUntilFound(tester, find.byKey(const ValueKey('search-field')));

    incoming.deliver(Uri.parse('https://localhost/series/$seriesId'));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(router.state.uri.path, AppRoutes.seriesDetailPath(seriesId));

    await tester.tap(find.byKey(const ValueKey('tab-search')));
    await pumpUntilFound(tester, find.byKey(const ValueKey('search-field')));

    expect(router.state.uri.path, AppRoutes.search);
  });

  testWidgets('a runtime link still opens after the initial lookup fails', (
    tester,
  ) async {
    incoming.initialError = Exception('platform lookup failed');
    await pumpApp(tester);

    incoming.deliver(Uri.parse('https://localhost/series/$seriesId'));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(find.text(fixtureSeries.first.title), findsWidgets);
  });

  testWidgets('a launch route opens the screen it names', (tester) async {
    tester.platformDispatcher.defaultRouteNameTestValue = '/series/$seriesId';
    addTearDown(tester.platformDispatcher.clearDefaultRouteNameTestValue);
    router = createAppRouter();
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(),
        site: const PublicSite(host: 'localhost'),
        incomingLinks: incoming,
      ),
    );
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(
      router.routerDelegate.currentConfiguration.uri.path,
      '/series/$seriesId',
    );
  });

  test('a release build opens a launch route only on a path the app opens '
      'from outside', () {
    expect(
      launchLocation('/series/SERIES01', anyInAppPath: false),
      '/series/SERIES01',
    );
    expect(
      launchLocation(AppRoutes.accountDelete, anyInAppPath: false),
      AppRoutes.catalog,
    );
    expect(
      launchLocation(AppRoutes.accountDelete, anyInAppPath: true),
      AppRoutes.accountDelete,
    );
    expect(
      launchLocation('//evil.example/series/S', anyInAppPath: true),
      AppRoutes.catalog,
    );
  });

  testWidgets('a launch route that is a tenant URL opens the catalog', (
    tester,
  ) async {
    tester.platformDispatcher.defaultRouteNameTestValue =
        'https://localhost/series/$seriesId';
    addTearDown(tester.platformDispatcher.clearDefaultRouteNameTestValue);
    router = createAppRouter();
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(),
        site: const PublicSite(host: 'localhost'),
        incomingLinks: incoming,
      ),
    );
    await pumpUntilFound(tester, find.text(fixtureSeries.first.title));

    expect(router.routerDelegate.currentConfiguration.uri.path, '/');
  });

  testWidgets('a checkout return lands on the catalog', (tester) async {
    incoming.initialUri = Uri.parse(
      'https://localhost/checkout/return?episode=$episodeId&status=success',
    );
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text(fixtureSeries.first.title));

    expect(find.byKey(const ValueKey('series-detail-body')), findsNothing);
    expect(router.routerDelegate.currentConfiguration.uri.path, '/');
  });

  testWidgets('a host this build is not pinned to is ignored', (tester) async {
    incoming.initialUri = Uri.parse('https://other.example/series/$seriesId');
    await pumpApp(tester);
    await pumpUntilFound(tester, find.text(fixtureSeries.first.title));

    expect(find.byKey(const ValueKey('series-detail-body')), findsNothing);
    expect(router.routerDelegate.currentConfiguration.uri.path, '/');
  });

  testWidgets('sharing a series hands over the canonical site URL', (
    tester,
  ) async {
    await pumpApp(
      tester,
      initialLocation: AppRoutes.seriesDetailPath(seriesId),
    );
    await pumpUntilFound(tester, find.byKey(const ValueKey('series-share')));

    await tester.tap(find.byKey(const ValueKey('series-share')));
    await tester.pump();

    expect(share.calls, 1);
    expect(share.title, fixtureSeries.first.title);
    expect(share.url, Uri.parse('https://localhost/series/$seriesId'));
    expect(
      share.text,
      'Seed Series 001 by Seed Author 001, Seed Author 002, and Seed Author 003',
    );
  });

  testWidgets('sharing an episode names the series and points at the episode', (
    tester,
  ) async {
    await pumpApp(
      tester,
      initialLocation: AppRoutes.episodeViewerPath(seriesId, episodeId),
    );
    await pumpUntilFound(tester, find.byKey(const ValueKey('episode-share')));

    await tester.tap(find.byKey(const ValueKey('episode-share')));
    await tester.pump();

    expect(share.calls, 1);
    expect(share.title, '${fixtureSeries.first.title} #1');
    expect(
      share.url,
      Uri.parse('https://localhost/series/$seriesId/episodes/$episodeId'),
    );
    expect(share.text, startsWith('Seed Series 001'));
  });

  testWidgets('a non-default locale prefixes the shared URL', (tester) async {
    final tenantDefaultLocale = ValueNotifier<String?>('ja');
    addTearDown(tenantDefaultLocale.dispose);
    await pumpApp(
      tester,
      initialLocation: AppRoutes.seriesDetailPath(seriesId),
      tenantDefaultLocale: tenantDefaultLocale,
    );
    await pumpUntilFound(tester, find.byKey(const ValueKey('series-share')));

    await tester.tap(find.byKey(const ValueKey('series-share')));
    await tester.pump();

    expect(share.url, Uri.parse('https://localhost/en/series/$seriesId'));
  });

  testWidgets('the share action is absent when this run has no share sheet', (
    tester,
  ) async {
    router = createAppRouter(
      initialLocation: AppRoutes.seriesDetailPath(seriesId),
    );
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(),
        site: const PublicSite(host: 'localhost'),
      ),
    );
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );

    expect(find.byKey(const ValueKey('series-share')), findsNothing);
  });
}
