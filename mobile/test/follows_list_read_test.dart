import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/catalog/http_catalog_repository.dart';
import 'package:publira/config.dart';
import 'package:publira/follow/http_follow_repository.dart';
import 'package:publira/router.dart';

import 'support/connect_fixture_server.dart';
import 'support/fake_auth.dart';
import 'support/real_http.dart';

void main() {
  const session = AuthSession(
    accessToken: ConnectFixtureServer.memberAccessToken,
    userPublicId: 'SeedMMBRAAA1',
    userName: 'Sample Member',
  );

  late ConnectFixtureServer server;

  setUp(() async {
    server = ConnectFixtureServer(
      details: ConnectFixtureServer.populatedDetails(),
      myFollows: [
        pb.MyFollow(
          targetType: pb.FollowTargetType.FOLLOW_TARGET_TYPE_SERIES,
          targetPublicId: ConnectFixtureServer.seedSeriesId,
          targetName: 'Followed Series',
          targetNameLocale: 'en',
        ),
        pb.MyFollow(
          targetType: pb.FollowTargetType.FOLLOW_TARGET_TYPE_CREATOR,
          targetPublicId: 'SeedCRTRAAA1',
          targetName: 'Followed Author',
        ),
      ],
    );
    await server.start();
  });

  tearDown(() async {
    await server.close();
  });

  testWidgets('the follows list names its rows without reading the detail of '
      'any of them', (tester) async {
    final requests = CountingClient();
    // An idle connection holds a timer, which a widget test may not leave
    // pending.
    addTearDown(requests.close);
    final client = ConnectClient(
      baseUrl: server.baseUrl,
      accessToken: () => session.accessToken,
      httpClient: requests,
    );
    final tenants = TenantResolver(client: client, tenantHost: 'localhost');
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(initialLocation: AppRoutes.library),
        catalog: HttpCatalogRepository(
          config: AppConfig(baseUrl: server.baseUrl, tenantHost: 'localhost'),
          client: client,
          tenants: tenants,
        ),
        auth: fakeAuthController(session: session),
        follows: HttpFollowRepository(client: client, tenants: tenants),
      ),
    );
    final tab = find.byKey(const ValueKey('library-tab-follows'));
    await pumpUntilAnswered(tester, requests, shown: tab);

    await tester.tap(tab);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    await pumpUntilAnswered(
      tester,
      requests,
      shown: find.text('Followed Series'),
    );

    expect(find.text('Followed Author'), findsOne);
    expect(server.requestsOf(pb.ListMyFollowsRequest.new).single.locale, 'en');
    expect(server.requestsTo('GetSeriesDetail'), isEmpty);
    expect(server.requestsTo('GetPublishedCreatorDetail'), isEmpty);
  });
}
