import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/http_catalog_repository.dart';
import 'package:publira/config.dart';
import 'package:publira/purchase/http_purchase_repository.dart';
import 'package:publira/purchase/purchase_failure.dart';

import 'support/connect_fixture_server.dart';
import 'support/fake_auth.dart';

/// A session the fixture API no longer accepts.
const _revokedSession = AuthSession(
  accessToken: 'revoked-access-token',
  userPublicId: 'SeedMMBRAAA1',
  userName: 'Sample Member',
);

/// Holds every request until [open] is called, so a test can change the
/// session while one is out.
class _GatedClient extends http.BaseClient {
  final _inner = http.Client();
  final _gate = Completer<void>();

  void open() => _gate.complete();

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    await _gate.future;
    return _inner.send(request);
  }

  @override
  void close() => _inner.close();
}

void main() {
  late ConnectFixtureServer server;
  late InMemorySessionStore store;
  late AuthController auth;

  /// The API client the app wires: it reads the token from [auth] and tells
  /// [auth] of every refusal of one.
  ConnectClient clientFor({http.Client? httpClient}) => ConnectClient(
    baseUrl: server.baseUrl,
    httpClient: httpClient,
    accessToken: () => auth.accessToken,
    onAccessTokenRefused: auth.reportRefusedToken,
  );

  TenantResolver tenants() => TenantResolver(
    client: ConnectClient(baseUrl: server.baseUrl),
    tenantHost: 'localhost',
  );

  setUp(() async {
    server = ConnectFixtureServer(
      series: ConnectFixtureServer.populatedSeries(),
      details: ConnectFixtureServer.populatedDetails(),
    );
    await server.start();
    store = InMemorySessionStore(session: _revokedSession);
    auth = AuthController(
      repository: FakeAuthRepository(),
      store: store,
      session: _revokedSession,
    );
  });

  tearDown(() async {
    auth.dispose();
    await server.close();
  });

  test(
    'a purchase request refused for the token in hand signs the reader out',
    () async {
      final purchases = HttpPurchaseRepository(
        client: clientFor(),
        tenants: tenants(),
      );

      await expectLater(
        purchases.listMyPurchases(locale: 'en'),
        throwsA(
          isA<PurchaseFailure>().having(
            (failure) => failure.kind,
            'kind',
            PurchaseFailureKind.sessionExpired,
          ),
        ),
      );

      expect(auth.isSignedIn, isFalse);
      expect(auth.expired, isTrue);
      expect(store.session, isNull);
    },
  );

  test(
    'a catalog request refused for the token in hand signs the reader out',
    () async {
      final catalog = HttpCatalogRepository(
        config: AppConfig(baseUrl: server.baseUrl, tenantHost: 'localhost'),
        client: clientFor(),
        tenants: tenants(),
      );

      await expectLater(
        catalog.getMySeriesRating(
          ConnectFixtureServer.internalIdOf(ConnectFixtureServer.seedSeriesId),
        ),
        throwsA(
          isA<CatalogFailure>().having(
            (failure) => failure.kind,
            'kind',
            CatalogFailureKind.sessionExpired,
          ),
        ),
      );

      expect(auth.isSignedIn, isFalse);
      expect(auth.expired, isTrue);
    },
  );

  test(
    'a refusal of a token since replaced leaves the new session alone',
    () async {
      final gated = _GatedClient();
      addTearDown(gated.close);
      final purchases = HttpPurchaseRepository(
        client: clientFor(httpClient: gated),
        tenants: tenants(),
      );

      // Sent with the revoked token, and answered only after the reader has
      // signed in again.
      final refused = expectLater(
        purchases.listMyPurchases(locale: 'en'),
        throwsA(isA<PurchaseFailure>()),
      );
      await auth.signIn(email: 'member@example.com', password: 'memberpass');
      gated.open();
      await refused;

      expect(auth.isSignedIn, isTrue);
      expect(auth.accessToken, fakeSession.accessToken);
      expect(auth.expired, isFalse);
      expect(store.session?.accessToken, fakeSession.accessToken);
    },
  );
}
