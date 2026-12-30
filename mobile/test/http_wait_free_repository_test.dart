import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/client_surface.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/wait_free/http_wait_free_repository.dart';
import 'package:publira/wait_free/wait_free_failure.dart';

import 'support/connect_fixture_server.dart';
import 'support/rate_limit.dart';

void main() {
  const paidEpisodeId = ConnectFixtureServer.paidEpisodeId;
  final seriesInternalId = ConnectFixtureServer.internalIdOf(
    ConnectFixtureServer.seedSeriesId,
  );
  final episodeInternalId = ConnectFixtureServer.internalIdOf(paidEpisodeId);

  /// What the server reads as the current time.
  final now = DateTime.utc(2026, 11, 28, 12);

  late ConnectFixtureServer server;
  late String accessToken;

  HttpWaitFreeRepository repository() {
    final client = ConnectClient(
      baseUrl: server.baseUrl,
      accessToken: () => accessToken,
    );
    return HttpWaitFreeRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );
  }

  Matcher failsWith(WaitFreeFailureKind kind) => throwsA(
    isA<WaitFreeFailure>().having((failure) => failure.kind, 'kind', kind),
  );

  setUp(() async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server = ConnectFixtureServer(
      details: ConnectFixtureServer.populatedDetails(),
      episodes: ConnectFixtureServer.populatedEpisodes(),
    )..clock = () => now;
    await server.start();
  });

  tearDown(() async {
    await server.close();
  });

  test('a ticket the API names no next instant for is ready now', () async {
    final state = await repository().ticketState(seriesInternalId);

    expect(state.nextAvailableAt, isNull);
    expect(state.openTickets, isEmpty);
    expect(state.isReadyAt(now), isTrue);
    final call = server.requestsTo('GetMyTicketState').single;
    final request = call.decode(pb.GetMyTicketStateRequest());
    expect(request.seriesId, seriesInternalId);
    expect(request.surface, appClientSurface);
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test('a ticket spent opens its episode until it expires', () async {
    final ticket = await repository().useTicket(episodeInternalId);

    expect(ticket.episodeId, episodeInternalId);
    expect(
      ticket.expiresAt.isAtSameMomentAs(now.add(const Duration(hours: 72))),
      isTrue,
    );
    expect(server.ticketsUsed, [paidEpisodeId]);
    expect(
      server.requestsOf(pb.UseTicketRequest.new).single.surface,
      appClientSurface,
    );

    final state = await repository().ticketState(seriesInternalId);
    expect(state.isReadyAt(now), isFalse);
    expect(state.isReadyAt(now.add(const Duration(hours: 23))), isTrue);
    expect(state.expiryOf(episodeInternalId), ticket.expiresAt);
    expect(state.expiryOf('internal-another'), isNull);
  });

  test('an open ticket nothing could be timed against is dropped', () async {
    final expiresAt = now.add(const Duration(hours: 1)).toIso8601String();
    server.ticketState = pb.GetMyTicketStateResponse(
      openTickets: [
        pb.WaitFreeTicket(expiresAt: expiresAt),
        pb.WaitFreeTicket(episodeId: ' ', expiresAt: expiresAt),
        pb.WaitFreeTicket(episodeId: 'no-expiry'),
        pb.WaitFreeTicket(episodeId: 'unreadable-expiry', expiresAt: 'soon'),
        pb.WaitFreeTicket(episodeId: episodeInternalId, expiresAt: expiresAt),
      ],
    );

    final state = await repository().ticketState(seriesInternalId);

    expect(state.openTickets.map((ticket) => ticket.episodeId), [
      episodeInternalId,
    ]);
  });

  test('a spent ticket nothing could be timed against is unexpected', () async {
    final expiresAt = now.add(const Duration(hours: 72)).toIso8601String();
    for (final (name, response) in [
      ('no ticket', pb.UseTicketResponse()),
      (
        'no episode',
        pb.UseTicketResponse(ticket: pb.WaitFreeTicket(expiresAt: expiresAt)),
      ),
      (
        'no expiry',
        pb.UseTicketResponse(
          ticket: pb.WaitFreeTicket(episodeId: episodeInternalId),
        ),
      ),
    ]) {
      server.useTicketResponse = response;
      await expectLater(
        repository().useTicket(episodeInternalId),
        failsWith(WaitFreeFailureKind.unexpected),
        reason: name,
      );
    }
  });

  test('an episode the reader can already open is refused as open', () async {
    await repository().useTicket(episodeInternalId);

    await expectLater(
      repository().useTicket(episodeInternalId),
      failsWith(WaitFreeFailureKind.alreadyOpen),
    );
  });

  test('each refusal of the rule is told apart by its reason', () async {
    const reasons = {
      'WAIT_FREE_NOT_OFFERED': WaitFreeFailureKind.notOffered,
      'WAIT_FREE_NOT_RECHARGED': WaitFreeFailureKind.notRecharged,
      'WAIT_FREE_EPISODE_EXCLUDED': WaitFreeFailureKind.excluded,
      'WAIT_FREE_EPISODE_FREE': WaitFreeFailureKind.episodeFree,
      'SOMETHING_NEW': WaitFreeFailureKind.unexpected,
    };
    for (final MapEntry(key: reason, value: kind) in reasons.entries) {
      server.waitFreeRefusal = reason;
      await expectLater(
        repository().useTicket(episodeInternalId),
        failsWith(kind),
        reason: reason,
      );
    }
    expect(server.ticketsUsed, isEmpty);
  });

  test('the ticket state stays with the reader who asked for it', () async {
    final read = repository().ticketState(seriesInternalId);
    // Another reader signs in while the tenant lookup is still in flight.
    accessToken = 'next-token';
    await read;

    expect(
      server.requestsTo('GetMyTicketState').single.headers['authorization'],
      'Bearer ${ConnectFixtureServer.memberAccessToken}',
    );
  });

  test('a guest is answered without a request', () async {
    accessToken = '';

    await expectLater(
      repository().ticketState(seriesInternalId),
      failsWith(WaitFreeFailureKind.sessionExpired),
    );
    await expectLater(
      repository().useTicket(episodeInternalId),
      failsWith(WaitFreeFailureKind.sessionExpired),
    );
    expect(server.requestsTo('GetMyTicketState'), isEmpty);
    expect(server.requestsTo('UseTicket'), isEmpty);
  });

  test('a session the API no longer takes has to sign in again', () async {
    accessToken = 'stale-token';

    await expectLater(
      repository().ticketState(seriesInternalId),
      failsWith(WaitFreeFailureKind.sessionExpired),
    );
  });

  test('a rate limit carries the wait the API named', () async {
    final client = rateLimitedClient();
    final limited = HttpWaitFreeRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );

    await expectLater(
      limited.useTicket('episode'),
      failsRateLimited<WaitFreeFailure>(
        WaitFreeFailureKind.rateLimited,
        (failure) => failure.kind,
      ),
    );
  });
}
