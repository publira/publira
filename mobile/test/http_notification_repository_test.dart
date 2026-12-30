import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/client_surface.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/gen/publira/v1/notification.pb.dart' as pb;
import 'package:publira/api/tenant_resolver.dart';
import 'package:publira/models/inbox_notification.dart';
import 'package:publira/notifications/http_notification_repository.dart';
import 'package:publira/notifications/notification_failure.dart';

import 'support/connect_fixture_server.dart';
import 'support/rate_limit.dart';

void main() {
  /// One `NotificationItem` as the API answers it.
  pb.NotificationItem row(
    String id, {
    String type = 'episode_published',
    String payload = '{"series_id":"SeedSERSAAA1","episode_id":"SeedEPSDAAA1"}',
    bool isRead = false,
    String createdAt = '2026-09-08T10:30:00Z',
  }) {
    return pb.NotificationItem(
      id: id,
      notificationType: type,
      payload: payload,
      // The wire format omits a false.
      isRead: isRead ? true : null,
      createdAt: createdAt,
    );
  }

  late ConnectFixtureServer server;
  late String accessToken;

  HttpNotificationRepository repository() {
    final client = ConnectClient(
      baseUrl: server.baseUrl,
      accessToken: () => accessToken,
    );
    return HttpNotificationRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );
  }

  setUp(() async {
    accessToken = ConnectFixtureServer.memberAccessToken;
    server = ConnectFixtureServer();
    await server.start();
  });

  tearDown(() async {
    await server.close();
  });

  test('the rows map onto what the inbox renders', () async {
    server.notifications = [
      row('n-1'),
      row('n-2', type: 'comment_hidden', isRead: true, payload: '{}'),
    ];

    final page = await repository().list();

    final first = page.notifications.first;
    expect(first.id, 'n-1');
    expect(first.kind, InboxNotificationKind.episodePublished);
    expect(first.payload.seriesId, ConnectFixtureServer.seedSeriesId);
    expect(first.payload.episodeId, ConnectFixtureServer.seedEpisodeId);
    expect(first.isRead, isFalse);
    expect(first.createdAt, DateTime.utc(2026, 9, 8, 10, 30).toLocal());
    expect(page.notifications.last.kind, InboxNotificationKind.commentHidden);
    expect(page.notifications.last.isRead, isTrue);
    expect(page.nextToken, isEmpty);

    final call = server.requestsTo('ListNotifications').single;
    expect(
      call.decode(pb.ListNotificationsRequest()).limit,
      HttpNotificationRepository.pageSize,
    );
    expect(call.headers['authorization'], 'Bearer $accessToken');
  });

  test('a page carries the token of the page under it', () async {
    server
      ..notifications = [row('n-1'), row('n-2')]
      ..notificationsPageSize = 1;

    final first = await repository().list();
    expect(first.notifications.single.id, 'n-1');
    expect(first.nextToken, isNotEmpty);

    final second = await repository().list(token: first.nextToken);
    expect(second.notifications.single.id, 'n-2');
    expect(second.nextToken, isEmpty);
    expect(server.requestsOf(pb.ListNotificationsRequest.new).last.token, '1');
  });

  test('a row naming no id is left out of the list', () async {
    server.notifications = [row(''), row('n-2')];

    final page = await repository().list();

    expect(page.notifications.single.id, 'n-2');
  });

  test('a row with an unreadable time is listed without one', () async {
    server.notifications = [row('n-1', createdAt: 'not-a-date'), row('n-2')];

    final page = await repository().list();

    expect(page.notifications.map((item) => item.id), ['n-1', 'n-2']);
    expect(page.notifications.first.createdAt, isNull);
    expect(page.notifications.last.createdAt, isNotNull);
  });

  test('an empty inbox reads as an empty page and a zero count', () async {
    expect((await repository().list()).notifications, isEmpty);
    expect(await repository().countUnread(), 0);
  });

  test('the count is the unread rows the API holds', () async {
    server.notifications = [row('n-1'), row('n-2', isRead: true), row('n-3')];

    expect(await repository().countUnread(), 2);
  });

  test('a read mark names the notification and lowers the count', () async {
    server.notifications = [row('n-1'), row('n-2')];

    await repository().markRead('n-1');

    expect(
      server
          .requestsOf(pb.MarkNotificationAsReadRequest.new)
          .single
          .notificationId,
      'n-1',
    );
    expect(await repository().countUnread(), 1);
  });

  test('marking everything read leaves nothing unread', () async {
    server.notifications = [row('n-1'), row('n-2')];

    await repository().markAllRead();

    expect(server.requestsTo('MarkAllNotificationsAsRead'), hasLength(1));
    expect(await repository().countUnread(), 0);
  });

  test('every inbox call names the app', () async {
    server.notifications = [row('n-1')];

    await repository().list();
    await repository().countUnread();
    await repository().markAllRead();

    final surfaces = {
      'ListNotifications': server
          .requestsOf(pb.ListNotificationsRequest.new)
          .first
          .surface,
      'CountUnreadNotifications': server
          .requestsOf(pb.CountUnreadNotificationsRequest.new)
          .first
          .surface,
      'MarkAllNotificationsAsRead': server
          .requestsOf(pb.MarkAllNotificationsAsReadRequest.new)
          .first
          .surface,
    };
    for (final MapEntry(key: procedure, value: surface) in surfaces.entries) {
      expect(surface, appClientSurface, reason: procedure);
    }
  });

  test('the list stays with the reader who asked for it', () async {
    server.notifications = [row('n-1')];

    final read = repository().list();
    // Another reader signs in while the tenant lookup is still in flight.
    accessToken = 'next-token';
    final page = await read;

    expect(
      server.requestsTo('ListNotifications').single.headers['authorization'],
      'Bearer ${ConnectFixtureServer.memberAccessToken}',
    );
    expect(page.notifications.single.id, 'n-1');
  });

  test('a reader who is signed out asks for nothing', () async {
    accessToken = '';

    expect((await repository().list()).notifications, isEmpty);
    expect(await repository().countUnread(), 0);
    expect(server.requestsTo('ListNotifications'), isEmpty);
    expect(server.requestsTo('CountUnreadNotifications'), isEmpty);
  });

  test('a read mark without a session fails before the request', () async {
    accessToken = '';

    await expectLater(
      repository().markRead('n-1'),
      throwsA(
        isA<NotificationFailure>().having(
          (failure) => failure.kind,
          'kind',
          NotificationFailureKind.sessionExpired,
        ),
      ),
    );
    expect(server.requestsTo('MarkNotificationAsRead'), isEmpty);
  });

  test(
    'marking everything read without a session fails before the request',
    () async {
      accessToken = '';

      await expectLater(
        repository().markAllRead(),
        throwsA(
          isA<NotificationFailure>().having(
            (failure) => failure.kind,
            'kind',
            NotificationFailureKind.sessionExpired,
          ),
        ),
      );
      expect(server.requestsTo('MarkAllNotificationsAsRead'), isEmpty);
    },
  );

  test(
    'a read mark the API answers not_found is an unexpected failure',
    () async {
      server.notifications = [row('n-1')];

      await expectLater(
        repository().markRead('n-2'),
        throwsA(
          isA<NotificationFailure>().having(
            (failure) => failure.kind,
            'kind',
            NotificationFailureKind.unexpected,
          ),
        ),
      );
      expect(server.requestsTo('MarkNotificationAsRead'), hasLength(1));
    },
  );

  test('a session the API no longer takes asks for a sign-in', () async {
    accessToken = 'stale-token';

    await expectLater(
      repository().list(),
      throwsA(
        isA<NotificationFailure>().having(
          (failure) => failure.kind,
          'kind',
          NotificationFailureKind.sessionExpired,
        ),
      ),
    );
  });

  test('an API that cannot be reached is a network failure', () async {
    server.notificationStatus = HttpStatus.serviceUnavailable;

    await expectLater(
      repository().countUnread(),
      throwsA(
        isA<NotificationFailure>().having(
          (failure) => failure.kind,
          'kind',
          NotificationFailureKind.network,
        ),
      ),
    );
  });

  test('a rate limit carries the wait the API named', () async {
    final client = rateLimitedClient();
    final limited = HttpNotificationRepository(
      client: client,
      tenants: TenantResolver(client: client, tenantHost: 'localhost'),
    );
    final refused = failsRateLimited<NotificationFailure>(
      NotificationFailureKind.rateLimited,
      (failure) => failure.kind,
    );

    await expectLater(limited.list(), refused);
    await expectLater(limited.markRead('n-1'), refused);
  });
}
