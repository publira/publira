import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/client_surface.dart';
import 'package:publira/api/connect_exception.dart';
import 'package:publira/api/gen/publira/types/v1/types.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/content_views/anonymous_id_store.dart';
import 'package:publira/content_views/content_view_repository.dart';
import 'package:publira/content_views/http_content_view_repository.dart';

import 'support/connect_fixture_server.dart';

void main() {
  const seriesId = ConnectFixtureServer.seedSeriesId;
  const episodeId = 'SeedEPSDAAA1';

  late ConnectFixtureServer server;
  late String accessToken;
  late MemoryAnonymousIdStore anonymousIds;
  final now = DateTime.utc(2026, 9, 23, 12);

  /// The repository as a reader holding [accessToken] — empty for a guest.
  HttpContentViewRepository repository() {
    final client = ConnectClient(
      baseUrl: server.baseUrl,
      accessToken: () => accessToken,
    );
    return HttpContentViewRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
      anonymousIds: anonymousIds,
      now: () => now,
    );
  }

  /// The repository as a guest of an API served over HTTPS, which the plain
  /// HTTP fixture answers for.
  HttpContentViewRepository secureRepository() {
    final inner = http.Client();
    addTearDown(inner.close);
    final client = ConnectClient(
      baseUrl: Uri.parse(server.baseUrl).replace(scheme: 'https').toString(),
      httpClient: MockClient((request) async {
        final forwarded =
            http.Request(request.method, request.url.replace(scheme: 'http'))
              ..headers.addAll(request.headers)
              ..bodyBytes = request.bodyBytes;
        return http.Response.fromStream(await inner.send(forwarded));
      }),
    );
    return HttpContentViewRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
      anonymousIds: anonymousIds,
      now: () => now,
    );
  }

  setUp(() async {
    accessToken = '';
    anonymousIds = MemoryAnonymousIdStore();
    server = ConnectFixtureServer();
    await server.start();
  });

  tearDown(() async {
    await server.close();
  });

  test('a series view names the series, the tenant, and the app', () async {
    await repository().record(
      ContentViewKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    final call = server.requestsTo('RecordContentView').single;
    expect(
      call.decode(pb.RecordContentViewRequest()),
      pb.RecordContentViewRequest(
        tenant: pb.TenantContext(tenantId: server.tenantId),
        target: pb.ContentViewTarget(
          type: pb.ContentViewTargetType.CONTENT_VIEW_TARGET_TYPE_SERIES,
          id: ConnectFixtureServer.internalIdOf(seriesId),
        ),
        surface: appClientSurface,
      ),
    );
    expect(call.headers['x-publira-tenant-id'], server.tenantId);
  });

  test('an episode view names the episode', () async {
    await repository().record(
      ContentViewKind.episode,
      ConnectFixtureServer.internalIdOf(episodeId),
    );

    expect(
      server.requestsOf(pb.RecordContentViewRequest.new).single.target,
      pb.ContentViewTarget(
        type: pb.ContentViewTargetType.CONTENT_VIEW_TARGET_TYPE_EPISODE,
        id: ConnectFixtureServer.internalIdOf(episodeId),
      ),
    );
  });

  test('a signed-in reader is attributed by the session', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    await repository().record(
      ContentViewKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    final request = server.requestsTo('RecordContentView').single;
    expect(request.headers['authorization'], 'Bearer $accessToken');
    expect(request.headers[HttpHeaders.cookieHeader], isNull);
  });

  /// The cookie the API mints, without the Secure attribute a plain HTTP
  /// fixture could not hand over.
  const plainCookie =
      'publira_aid=${ConnectFixtureServer.mintedAnonymousId}; Path=/; '
      'Max-Age=15552000; HttpOnly; SameSite=Lax';

  test('a signed-out reader keeps the identifier the API hands over', () async {
    server.mintedAnonymousIdCookie = plainCookie;

    await repository().record(
      ContentViewKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );
    await repository().record(
      ContentViewKind.episode,
      ConnectFixtureServer.internalIdOf(episodeId),
    );

    expect(
      anonymousIds.anonymousId?.value,
      ConnectFixtureServer.mintedAnonymousId,
    );
    expect(
      anonymousIds.anonymousId?.expiresAt,
      now.add(const Duration(days: 180)),
    );
    final [first, second] = server.requestsTo('RecordContentView').toList();
    expect(first.headers[HttpHeaders.cookieHeader], isNull);
    expect(
      second.headers[HttpHeaders.cookieHeader],
      'publira_aid=${ConnectFixtureServer.mintedAnonymousId}',
    );
  });

  test(
    'a view sent while the first is minted carries its identifier',
    () async {
      server.mintedAnonymousIdCookie = plainCookie;
      final views = repository();

      await Future.wait([
        views.record(
          ContentViewKind.series,
          ConnectFixtureServer.internalIdOf(seriesId),
        ),
        views.record(
          ContentViewKind.episode,
          ConnectFixtureServer.internalIdOf(episodeId),
        ),
      ]);

      final [first, second] = server.requestsTo('RecordContentView').toList();
      expect(first.headers[HttpHeaders.cookieHeader], isNull);
      expect(
        second.headers[HttpHeaders.cookieHeader],
        'publira_aid=${ConnectFixtureServer.mintedAnonymousId}',
      );
    },
  );

  test('a view after a failed one is still sent', () async {
    server.contentViewStatus = HttpStatus.serviceUnavailable;
    final views = repository();
    await expectLater(
      views.record(
        ContentViewKind.series,
        ConnectFixtureServer.internalIdOf(seriesId),
      ),
      throwsA(isA<ConnectException>()),
    );
    server.contentViewStatus = HttpStatus.ok;
    await views.record(
      ContentViewKind.episode,
      ConnectFixtureServer.internalIdOf(episodeId),
    );

    expect(server.requestsTo('RecordContentView'), hasLength(2));
  });

  test('an identifier past its expiry is not sent', () async {
    anonymousIds.anonymousId = AnonymousId(
      value: 'expired-id',
      expiresAt: now.subtract(const Duration(seconds: 1)),
    );

    await repository().record(
      ContentViewKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    final request = server.requestsTo('RecordContentView').single;
    expect(request.headers[HttpHeaders.cookieHeader], isNull);
  });

  test('the identifier is found among the other cookies of a header', () async {
    // The shape `package:http` hands several `Set-Cookie` values over in.
    server.mintedAnonymousIdCookie = [
      'session=abc; Path=/; Expires=Thu, 22 Oct 2026 07:28:00 GMT',
      plainCookie,
      'theme=dark; Path=/; Max-Age=60',
    ].join(',');

    await repository().record(
      ContentViewKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    expect(
      anonymousIds.anonymousId?.value,
      ConnectFixtureServer.mintedAnonymousId,
    );
    expect(
      anonymousIds.anonymousId?.expiresAt,
      now.add(const Duration(days: 180)),
    );
  });

  test('an identifier without Max-Age is kept until its Expires', () async {
    server.mintedAnonymousIdCookie =
        'publira_aid=${ConnectFixtureServer.mintedAnonymousId}; Path=/; '
        'Expires=Wed, 21 Oct 2026 07:28:00 GMT; HttpOnly; SameSite=Lax';

    await repository().record(
      ContentViewKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    expect(
      anonymousIds.anonymousId?.value,
      ConnectFixtureServer.mintedAnonymousId,
    );
    expect(
      anonymousIds.anonymousId?.expiresAt,
      DateTime.utc(2026, 10, 21, 7, 28),
    );
  });

  test('a cookie without an expiry is not kept', () async {
    server.mintedAnonymousIdCookie =
        'publira_aid=${ConnectFixtureServer.mintedAnonymousId}; Path=/';

    await repository().record(
      ContentViewKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    expect(anonymousIds.anonymousId, isNull);
  });

  test('a Secure identifier is not kept over plain HTTP', () async {
    await repository().record(
      ContentViewKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );

    expect(anonymousIds.anonymousId, isNull);
  });

  test('a Secure identifier is kept and sent back over HTTPS', () async {
    final views = secureRepository();

    await views.record(
      ContentViewKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );
    await views.record(
      ContentViewKind.episode,
      ConnectFixtureServer.internalIdOf(episodeId),
    );

    expect(
      anonymousIds.anonymousId?.value,
      ConnectFixtureServer.mintedAnonymousId,
    );
    expect(
      server
          .requestsTo('RecordContentView')
          .last
          .headers[HttpHeaders.cookieHeader],
      'publira_aid=${ConnectFixtureServer.mintedAnonymousId}',
    );
  });

  test('a view the API could not take reaches the caller', () async {
    server.contentViewStatus = HttpStatus.serviceUnavailable;

    await expectLater(
      repository().record(
        ContentViewKind.series,
        ConnectFixtureServer.internalIdOf(seriesId),
      ),
      throwsA(isA<ConnectException>()),
    );
  });

  group('the anonymous identifier file', () {
    late Directory root;

    setUp(() async {
      root = await Directory.systemTemp.createTemp('anonymous-id');
    });

    tearDown(() async {
      await root.delete(recursive: true);
    });

    test('reads nothing before the API has handed one over', () async {
      final store = FileAnonymousIdStore(root: () async => root);

      expect(await store.read(), isNull);
    });

    test('keeps the identifier and its expiry across instances', () async {
      final expiresAt = DateTime.utc(2027, 3, 22, 12);
      await FileAnonymousIdStore(
        root: () async => root,
      ).write(AnonymousId(value: 'aid-1', expiresAt: expiresAt));

      final read = await FileAnonymousIdStore(root: () async => root).read();

      expect(read?.value, 'aid-1');
      expect(read?.expiresAt, expiresAt);
    });

    test('reads nothing from a file it cannot parse', () async {
      await File('${root.path}/anonymous-id.json').writeAsString('aid-1');

      expect(await FileAnonymousIdStore(root: () async => root).read(), isNull);
    });
  });
}
