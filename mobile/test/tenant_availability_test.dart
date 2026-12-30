import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/announcements/announcement_board.dart';
import 'package:publira/api/connect_client.dart';
import 'package:publira/api/connect_exception.dart';
import 'package:publira/api/error_details.dart';
import 'package:publira/api/gen/publira/v1/catalog.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/domain.pb.dart' as pb;
import 'package:publira/app.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/legal_page_agreements.dart';
import 'package:publira/notifications/notification_inbox.dart';
import 'package:publira/router.dart';
import 'package:publira/tenant/tenant_availability.dart';

import 'support/connect_fixture_server.dart';
import 'support/fake_announcement_repository.dart';
import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_notification_repository.dart';
import 'support/fake_offline_library.dart';
import 'support/proto_response.dart';
import 'support/pump_until.dart';

const _tenantId = '018f0e6a-1000-7000-8000-000000000001';

http.Response _suspendedResponse() => http.Response(
  jsonEncode({
    'code': 'failed_precondition',
    'message': 'tenant is suspended',
    'details': [ConnectFixtureServer.errorInfoDetail(tenantSuspendedReason)],
  }),
  400,
);

void main() {
  group('ConnectClient', () {
    test('reports a suspended tenant, and a served one again', () async {
      var suspended = true;
      final availability = TenantAvailability(check: () async {});
      final client = ConnectClient(
        baseUrl: 'https://example.test',
        availability: availability,
        httpClient: MockClient((_) async {
          return suspended
              ? _suspendedResponse()
              : protoResponse(
                  pb.GetTenantByDomainResponse(tenantId: _tenantId),
                );
        }),
      );

      await expectLater(
        pb.CatalogServiceApi(
          client,
        ).listPublishedSeries(null, pb.ListPublishedSeriesRequest()),
        throwsA(
          isA<ConnectException>().having(
            (error) => error.isTenantSuspended,
            'isTenantSuspended',
            isTrue,
          ),
        ),
      );
      expect(availability.suspended, isTrue);

      suspended = false;
      await pb.DomainServiceApi(
        client,
      ).getTenantByDomain(null, pb.GetTenantByDomainRequest());
      expect(availability.suspended, isFalse);
    });

    test('a failure of any other kind says nothing about the tenant', () async {
      final availability = TenantAvailability(check: () async {});
      final client = ConnectClient(
        baseUrl: 'https://example.test',
        availability: availability,
        httpClient: MockClient((_) async {
          return http.Response(
            jsonEncode({
              'code': 'failed_precondition',
              'message': 'invitation canceled',
              'details': [
                ConnectFixtureServer.errorInfoDetail('INVITATION_CANCELED'),
              ],
            }),
            400,
          );
        }),
      );

      await expectLater(
        pb.CatalogServiceApi(
          client,
        ).listPublishedSeries(null, pb.ListPublishedSeriesRequest()),
        throwsA(isA<ConnectException>()),
      );
      expect(availability.suspended, isFalse);
    });
  });

  group('TenantAvailability', () {
    test(
      'a recheck the API cannot answer leaves the tenant suspended',
      () async {
        final availability = TenantAvailability(
          check: () async => throw const ConnectException(
            code: 'unavailable',
            message: 'offline',
          ),
        )..reportSuspended();

        await availability.recheck();

        expect(availability.suspended, isTrue);
        expect(availability.checking, isFalse);
      },
    );
  });

  group('the app', () {
    Future<void> pumpApp(
      WidgetTester tester,
      TenantAvailability availability, {
      AuthController? auth,
      AnnouncementBoard? announcements,
      LegalPageAgreements? legalPageAgreements,
      NotificationInbox? notifications,
    }) async {
      await tester.pumpWidget(
        PubliraApp(
          router: createAppRouter(),
          catalog: FakeCatalogRepository(series: fixtureSeries),
          auth: auth ?? fakeAuthController(),
          announcements: announcements,
          legalPageAgreements: legalPageAgreements,
          notifications: notifications,
          offline: InMemoryOfflineLibrary(),
          tenantAvailability: availability,
        ),
      );
    }

    testWidgets('says it is unavailable in place of every screen while the '
        'tenant is suspended', (tester) async {
      final availability = TenantAvailability(check: () async {});
      await pumpApp(tester, availability);
      await pumpUntilFound(tester, find.byType(AppBar));
      expect(find.byKey(const ValueKey('tenant-unavailable')), findsNothing);

      availability.reportSuspended();
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('tenant-unavailable')),
      );

      expect(find.byKey(const ValueKey('tenant-unavailable')), findsOneWidget);
      expect(find.text('This app is unavailable right now'), findsOneWidget);
      expect(find.byType(AppBar), findsNothing);
    });

    testWidgets('asks again on retry, and opens the app once the tenant is '
        'served', (tester) async {
      final answered = Completer<void>();
      late final TenantAvailability availability;
      availability = TenantAvailability(
        check: () async {
          await answered.future;
          availability.reportServed();
        },
      )..reportSuspended();
      await pumpApp(tester, availability);
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('tenant-unavailable')),
      );

      await tester.tap(find.byKey(const ValueKey('tenant-unavailable-retry')));
      await tester.pump();
      expect(
        tester
            .widget<FilledButton>(
              find.byKey(const ValueKey('tenant-unavailable-retry')),
            )
            .onPressed,
        isNull,
      );

      answered.complete();
      await pumpUntilGone(
        tester,
        find.byKey(const ValueKey('tenant-unavailable')),
      );

      expect(find.byKey(const ValueKey('tenant-unavailable')), findsNothing);
      expect(find.byType(AppBar), findsWidgets);
    });

    testWidgets('only checks the tenant again when the reader returns to the '
        'app while it is suspended', (tester) async {
      var served = false;
      var checks = 0;
      late final TenantAvailability availability;
      availability = TenantAvailability(
        check: () async {
          checks++;
          if (served) {
            availability.reportServed();
          }
        },
      );
      final repository = FakeAuthRepository();
      final auth = fakeAuthController(
        session: fakeSession,
        repository: repository,
      );
      final announcements = FakeAnnouncementRepository();
      final notifications = FakeNotificationRepository();
      ({int pinned, int owedPages, int unread}) reads() => (
        pinned: announcements.pinnedReads,
        owedPages: repository.owedLegalPagesLocales.length,
        unread: notifications.countReads,
      );
      await pumpApp(
        tester,
        availability,
        auth: auth,
        announcements: AnnouncementBoard(repository: announcements),
        legalPageAgreements: LegalPageAgreements(auth: auth),
        notifications: NotificationInbox(repository: notifications),
      );
      const readAtLaunch = (pinned: 1, owedPages: 1, unread: 1);
      await pumpUntilTrue(
        tester,
        () => reads() == readAtLaunch,
        description: 'the reads of the launch',
      );
      availability.reportSuspended();
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('tenant-unavailable')),
      );
      expect(checks, 0);

      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();

      expect(checks, 1);
      expect(reads(), readAtLaunch);
      expect(find.byKey(const ValueKey('tenant-unavailable')), findsOneWidget);

      served = true;
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await pumpUntilGone(
        tester,
        find.byKey(const ValueKey('tenant-unavailable')),
      );

      expect(checks, 2);
      expect(find.byType(AppBar), findsWidgets);
    });
  });
}
