import 'dart:io';

import 'package:fixnum/fixnum.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/io_client.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/coin.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/catalog/http_catalog_repository.dart';
import 'package:publira/coins/coin_repository.dart';
import 'package:publira/coins/http_coin_repository.dart';
import 'package:publira/config.dart';
import 'package:publira/purchase/http_purchase_repository.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/router.dart';

import 'support/connect_fixture_server.dart';
import 'support/fake_auth.dart';
import 'support/fake_in_app_purchase.dart';
import 'support/fake_purchase.dart';

/// The binding answers every request with a 400 unless a client is created
/// under overrides of its own.
class _RealHttp extends HttpOverrides {}

void main() {
  const session = AuthSession(
    accessToken: ConnectFixtureServer.memberAccessToken,
    userPublicId: 'SeedMMBRAAA1',
    userName: 'Sample Member',
  );
  const seriesId = ConnectFixtureServer.seedSeriesId;
  const paidEpisodeId = ConnectFixtureServer.paidEpisodeId;
  const packId = '0190a0a0-0000-7000-8000-000000000001';

  late ConnectFixtureServer server;

  setUp(() async {
    server =
        ConnectFixtureServer(
            details: ConnectFixtureServer.populatedDetails(),
            episodes: ConnectFixtureServer.populatedEpisodes(),
          )
          ..appPurchaseRoute = pb.AppPurchaseRoute.APP_PURCHASE_ROUTE_STORE
          ..acceptsAppStorePayments = true
          ..coinBalance = pb.CoinBalance(coins: Int64(10), coinName: 'Points')
          ..coinSettings = pb.CoinSettings(
            coinName: 'Points',
            coinUnitAmount: 10,
            currency: 'JPY',
            selling: true,
            packs: [
              pb.CoinPack(
                id: packId,
                publicId: 'PACK0001',
                coins: 100,
                price: 1000,
                currency: 'JPY',
              ),
            ],
          );
    server.episodes[paidEpisodeId]!.episode
      ..coinPrice = 50
      ..coinName = 'Points';
    await server.start();
  });

  tearDown(() async {
    await server.close();
  });

  /// Opens [location] in an app whose catalog, purchases, and coins all read
  /// the fixture server, until [shown] is on screen.
  Future<void> open(
    WidgetTester tester,
    String location, {
    required Finder shown,
  }) async {
    tester.view
      ..physicalSize = const Size(400, 2400)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final http = HttpOverrides.runWithHttpOverrides(
      HttpClient.new,
      _RealHttp(),
    );
    // An idle connection holds a timer, which a widget test may not leave
    // pending.
    addTearDown(() => http.close(force: true));
    final client = ConnectClient(
      baseUrl: server.baseUrl,
      accessToken: () => session.accessToken,
      httpClient: IOClient(http),
    );
    final tenants = TenantResolver(client: client, tenantHost: 'localhost');
    final purchases = HttpPurchaseRepository(
      client: client,
      tenants: tenants,
      store: InAppPurchaseStore.appStore,
    );
    final platform = FakeInAppPurchasePlatform(
      products: {'episode_500', coinPackProductId(packId)},
    );
    addTearDown(platform.close);
    final purchaser = StorePurchaser(
      platform: platform,
      store: InAppPurchaseStore.appStore,
      repository: purchases,
      readerId: () => session.userPublicId,
    );
    addTearDown(purchaser.dispose);
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(initialLocation: location),
        catalog: HttpCatalogRepository(
          config: AppConfig(baseUrl: server.baseUrl, tenantHost: 'localhost'),
          client: client,
          tenants: tenants,
        ),
        auth: fakeAuthController(session: session),
        purchases: purchases,
        checkoutLauncher: FakeCheckoutLauncher(),
        storePurchaser: purchaser,
        coins: HttpCoinRepository(client: client, tenants: tenants),
      ),
    );
    // The requests are real asynchronous work, which only runs inside
    // [WidgetTester.runAsync]; the pump hands their answers to the screen.
    final end = DateTime.now().add(const Duration(seconds: 10));
    while (shown.evaluate().isEmpty && DateTime.now().isBefore(end)) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 20));
    }
    expect(shown, findsOne);
  }

  testWidgets('the episode viewer reads the tenant once for its purchase '
      'settings, the coins of its gate included', (tester) async {
    await open(
      tester,
      AppRoutes.episodeViewerPath(seriesId, paidEpisodeId),
      shown: find.byKey(const ValueKey('episode-coins-pack')),
    );

    expect(server.requestsTo('GetTenant'), hasLength(1));
  });

  testWidgets('the series detail reads the tenant once for its purchase '
      'settings', (tester) async {
    await open(
      tester,
      AppRoutes.seriesDetailPath(seriesId),
      shown: find.byKey(const ValueKey('episode-buy-$paidEpisodeId')),
    );

    expect(server.requestsTo('GetTenant'), hasLength(1));
  });
}
