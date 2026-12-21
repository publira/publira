import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/v1/tenant.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/tenant/app_support.dart';
import 'package:publira/tenant/http_app_support_repository.dart';

import 'support/connect_fixture_server.dart';

void main() {
  late ConnectFixtureServer server;

  setUp(() async {
    server = ConnectFixtureServer();
    await server.start();
  });

  tearDown(() async {
    await server.close();
  });

  HttpAppSupportRepository repository(InAppPurchaseStore? store) {
    final client = ConnectClient(baseUrl: server.baseUrl);
    return HttpAppSupportRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
      store: store,
      applicationId: () async => 'com.example.reader',
    );
  }

  test('reads the releases the install serves', () async {
    server.appSupport = pb.GetTenantAppSupportResponse(
      installRelease: '0.10.0',
      oldestAppRelease: '0.9.2',
    );

    final releases = await repository(null).servedReleases();

    expect(releases.installRelease, '0.10.0');
    expect(releases.oldestAppRelease, '0.9.2');
  });

  test('an install older than the call leaves the app served', () async {
    final support = AppSupport(
      release: '0.11.0',
      repository: repository(InAppPurchaseStore.googlePlay),
    );

    await support.check();

    expect(support.served, isTrue);
  });

  test('opens the listing the tenant saved for the device\'s store', () async {
    server
      ..appStoreUrl = 'https://apps.apple.com/app/example-reader/id123'
      ..googlePlayUrl =
          'https://play.google.com/store/apps/details?id=com.example.saved';

    expect(
      await repository(InAppPurchaseStore.appStore).storeListing(),
      Uri.parse('https://apps.apple.com/app/example-reader/id123'),
    );
    expect(
      await repository(InAppPurchaseStore.googlePlay).storeListing(),
      Uri.parse(
        'https://play.google.com/store/apps/details?id=com.example.saved',
      ),
    );
    expect(await repository(null).storeListing(), isNull);
  });

  test('opens Google Play by the app\'s ID where the tenant saved no '
      'listing', () async {
    expect(
      await repository(InAppPurchaseStore.googlePlay).storeListing(),
      Uri.parse(
        'https://play.google.com/store/apps/details?id=com.example.reader',
      ),
    );
    expect(
      await repository(InAppPurchaseStore.appStore).storeListing(),
      isNull,
    );
  });
}
