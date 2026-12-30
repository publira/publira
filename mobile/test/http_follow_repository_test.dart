import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/client_surface.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/follow/follow_failure.dart';
import 'package:publira/follow/http_follow_repository.dart';
import 'package:publira/models/follow.dart';

import 'support/connect_fixture_server.dart';
import 'support/rate_limit.dart';

void main() {
  const seriesId = ConnectFixtureServer.seedSeriesId;
  const creatorId = 'SeedCRTRAAA1';

  /// One `MyFollow` row as the API answers it.
  pb.MyFollow row(
    FollowTargetKind kind,
    String targetId, {
    String followedAt = '2026-09-08T10:30:00Z',
    String name = '',
    String nameLocale = '',
  }) {
    return pb.MyFollow(
      targetType: switch (kind) {
        FollowTargetKind.series =>
          pb.FollowTargetType.FOLLOW_TARGET_TYPE_SERIES,
        FollowTargetKind.creator =>
          pb.FollowTargetType.FOLLOW_TARGET_TYPE_CREATOR,
      },
      targetPublicId: targetId,
      followedAt: followedAt,
      targetName: name,
      targetNameLocale: nameLocale,
    );
  }

  late ConnectFixtureServer server;
  late String accessToken;

  /// The repository as a reader holding [accessToken] — empty for a guest.
  HttpFollowRepository repository() {
    final client = ConnectClient(
      baseUrl: server.baseUrl,
      accessToken: () => accessToken,
    );
    return HttpFollowRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );
  }

  setUp(() async {
    accessToken = '';
    server = ConnectFixtureServer();
    await server.start();
  });

  tearDown(() async {
    await server.close();
  });

  test('a reader who is signed out is not asked about a follow', () async {
    expect(
      await repository().isFollowing(
        FollowTargetKind.series,
        ConnectFixtureServer.internalIdOf(seriesId),
      ),
      isFalse,
    );
    expect(server.requestsTo('GetMyFollowStatus'), isEmpty);
  });

  test('the state names the target the way the API does', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.myFollows = [row(FollowTargetKind.series, seriesId)];

    expect(
      await repository().isFollowing(
        FollowTargetKind.series,
        ConnectFixtureServer.internalIdOf(seriesId),
      ),
      isTrue,
    );

    final call = server.requestsTo('GetMyFollowStatus').single;
    expect(
      call.decode(pb.GetMyFollowStatusRequest()).target,
      pb.FollowTarget(
        id: ConnectFixtureServer.internalIdOf(seriesId),
        type: pb.FollowTargetType.FOLLOW_TARGET_TYPE_SERIES,
      ),
    );
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test('the state stays with the reader who asked for it', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.myFollows = [row(FollowTargetKind.series, seriesId)];

    final read = repository().isFollowing(
      FollowTargetKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );
    // Another reader signs in while the tenant lookup is still in flight.
    accessToken = 'next-token';
    final following = await read;

    expect(
      server.requestsTo('GetMyFollowStatus').single.headers['authorization'],
      'Bearer ${ConnectFixtureServer.memberAccessToken}',
    );
    expect(following, isTrue);
  });

  test('every follow call names the app', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    final follows = repository();

    await follows.isFollowing(
      FollowTargetKind.series,
      ConnectFixtureServer.internalIdOf(seriesId),
    );
    await follows.follow(
      FollowTargetKind.creator,
      ConnectFixtureServer.internalIdOf(creatorId),
    );
    await follows.unfollow(
      FollowTargetKind.creator,
      ConnectFixtureServer.internalIdOf(creatorId),
    );
    await follows.listMyFollows(locale: 'en');

    final calls = server.requests.where(
      (request) => request.path.contains('/publira.v1.FollowService/'),
    );
    expect(
      {for (final call in calls) call.path.split('/').last},
      {'GetMyFollowStatus', 'Follow', 'Unfollow', 'ListMyFollows'},
    );
    for (final call in calls) {
      final surface = switch (call.path.split('/').last) {
        'GetMyFollowStatus' =>
          call.decode(pb.GetMyFollowStatusRequest()).surface,
        'Follow' => call.decode(pb.FollowRequest()).surface,
        'Unfollow' => call.decode(pb.UnfollowRequest()).surface,
        'ListMyFollows' => call.decode(pb.ListMyFollowsRequest()).surface,
        final procedure => throw StateError('unexpected $procedure'),
      };
      expect(surface, appClientSurface, reason: call.path);
    }
  });

  test('a target the reader does not follow answers false', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    expect(
      await repository().isFollowing(
        FollowTargetKind.creator,
        ConnectFixtureServer.internalIdOf(creatorId),
      ),
      isFalse,
    );
  });

  test('following a creator is answered with the state stored', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    expect(
      await repository().follow(
        FollowTargetKind.creator,
        ConnectFixtureServer.internalIdOf(creatorId),
      ),
      isTrue,
    );

    expect(
      server.requestsOf(pb.FollowRequest.new).single.target,
      pb.FollowTarget(
        id: ConnectFixtureServer.internalIdOf(creatorId),
        type: pb.FollowTargetType.FOLLOW_TARGET_TYPE_CREATOR,
      ),
    );
    final follow = (await repository().listMyFollows(
      locale: 'en',
    )).follows.single;
    expect(follow.kind, FollowTargetKind.creator);
    expect(follow.targetId, creatorId);
    expect(
      follow.targetInternalId,
      ConnectFixtureServer.internalIdOf(creatorId),
    );
  });

  test('unfollowing takes the target off the list', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.myFollows = [row(FollowTargetKind.series, seriesId)];

    expect(
      await repository().unfollow(
        FollowTargetKind.series,
        ConnectFixtureServer.internalIdOf(seriesId),
      ),
      isFalse,
    );

    expect((await repository().listMyFollows(locale: 'en')).follows, isEmpty);
  });

  test('the rows map onto what a list renders', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.myFollows = [
      row(
        FollowTargetKind.series,
        seriesId,
        name: 'Followed Series',
        nameLocale: 'ja',
      ),
      row(FollowTargetKind.creator, creatorId, name: 'Followed Author'),
    ];

    final page = await repository().listMyFollows(locale: 'zh-Hans');

    expect(page.follows.first.kind, FollowTargetKind.series);
    expect(page.follows.first.targetId, seriesId);
    expect(
      page.follows.first.followedAt,
      DateTime.utc(2026, 9, 8, 10, 30).toLocal(),
    );
    expect(page.follows.first.name, 'Followed Series');
    expect(page.follows.first.nameLocale, 'ja');
    expect(page.follows.last.kind, FollowTargetKind.creator);
    expect(page.follows.last.name, 'Followed Author');
    expect(page.follows.last.nameLocale, isEmpty);
    expect(
      server.requestsOf(pb.ListMyFollowsRequest.new).single.locale,
      'zh-Hans',
    );
    expect(page.nextToken, isEmpty);
  });

  test('a page carries the token of the page under it', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server
      ..myFollows = [
        row(FollowTargetKind.series, seriesId),
        row(FollowTargetKind.creator, creatorId),
      ]
      ..followsPageSize = 1;

    final first = await repository().listMyFollows(locale: 'en');
    expect(first.follows.single.targetId, seriesId);
    expect(first.nextToken, isNotEmpty);

    final second = await repository().listMyFollows(
      locale: 'en',
      token: first.nextToken,
    );
    expect(second.follows.single.targetId, creatorId);
    expect(second.nextToken, isEmpty);
  });

  test('a row this build cannot show is left out of the list', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.myFollows = [
      pb.MyFollow(
        targetType: pb.FollowTargetType.FOLLOW_TARGET_TYPE_EPISODE,
        targetPublicId: ConnectFixtureServer.seedEpisodeId,
        followedAt: '2026-09-08T10:30:00Z',
      ),
      row(FollowTargetKind.series, seriesId),
    ];

    final page = await repository().listMyFollows(locale: 'en');

    expect(page.follows.single.targetId, seriesId);
  });

  test('a reader who follows nothing reads as an empty page', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;

    final page = await repository().listMyFollows(locale: 'en');

    // The wire format omits an empty repeated field, so the answer carries no
    // `follows` key at all.
    expect(server.requestsTo('ListMyFollows'), hasLength(1));
    expect(page.follows, isEmpty);
    expect(page.nextToken, isEmpty);
  });

  test('the list stays with the reader who asked for it', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.myFollows = [row(FollowTargetKind.series, seriesId)];

    final read = repository().listMyFollows(locale: 'en');
    // Another reader signs in while the tenant lookup is still in flight.
    accessToken = 'next-token';
    final page = await read;

    expect(
      server.requestsTo('ListMyFollows').single.headers['authorization'],
      'Bearer ${ConnectFixtureServer.memberAccessToken}',
    );
    expect(page.follows.single.targetId, seriesId);
  });

  test('a reader who is signed out asks for no list of their own', () async {
    expect((await repository().listMyFollows(locale: 'en')).follows, isEmpty);
    expect(server.requestsTo('ListMyFollows'), isEmpty);
  });

  test('following without a session fails before the request', () async {
    await expectLater(
      repository().follow(
        FollowTargetKind.series,
        ConnectFixtureServer.internalIdOf(seriesId),
      ),
      throwsA(
        isA<FollowFailure>().having(
          (failure) => failure.kind,
          'kind',
          FollowFailureKind.sessionExpired,
        ),
      ),
    );
    expect(server.requestsTo('Follow'), isEmpty);
  });

  test('a session the API no longer takes asks for a sign-in', () async {
    accessToken = 'stale-token';

    await expectLater(
      repository().follow(
        FollowTargetKind.series,
        ConnectFixtureServer.internalIdOf(seriesId),
      ),
      throwsA(
        isA<FollowFailure>().having(
          (failure) => failure.kind,
          'kind',
          FollowFailureKind.sessionExpired,
        ),
      ),
    );
  });

  test('an API that cannot be reached is a network failure', () async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server.followStatus = HttpStatus.serviceUnavailable;

    await expectLater(
      repository().listMyFollows(locale: 'en'),
      throwsA(
        isA<FollowFailure>().having(
          (failure) => failure.kind,
          'kind',
          FollowFailureKind.network,
        ),
      ),
    );
  });

  for (final (code, status, kind) in [
    ('not_found', HttpStatus.notFound, FollowFailureKind.gone),
    ('permission_denied', HttpStatus.forbidden, FollowFailureKind.gone),
    ('internal', HttpStatus.internalServerError, FollowFailureKind.unexpected),
  ]) {
    test(
      'a follow or unfollow refused as $code fails as ${kind.name}',
      () async {
        final client = refusingClient(code, status);
        final refused = HttpFollowRepository(
          client: client,
          tenants: TenantResolver(client: client, tenantHost: 'localhost'),
        );
        final fails = throwsA(
          isA<FollowFailure>().having((failure) => failure.kind, 'kind', kind),
        );

        await expectLater(
          refused.follow(FollowTargetKind.series, seriesId),
          fails,
        );
        await expectLater(
          refused.unfollow(FollowTargetKind.series, seriesId),
          fails,
        );
      },
    );
  }

  test('a rate limit carries the wait the API named', () async {
    final client = rateLimitedClient();
    final limited = HttpFollowRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );
    final refused = failsRateLimited<FollowFailure>(
      FollowFailureKind.rateLimited,
      (failure) => failure.kind,
    );

    await expectLater(
      limited.isFollowing(FollowTargetKind.series, seriesId),
      refused,
    );
    await expectLater(
      limited.follow(FollowTargetKind.series, seriesId),
      refused,
    );
    await expectLater(limited.listMyFollows(locale: 'en'), refused);
  });
}
