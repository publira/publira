import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/announcements/announcement_board.dart';
import 'package:publira/announcements/dismissed_announcement_store.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/models/announcement.dart';
import 'package:publira/push/push_controller.dart';
import 'package:publira/push/push_message.dart';
import 'package:publira/push/push_messaging.dart';
import 'package:publira/push/push_repository.dart';
import 'package:publira/router.dart';

import 'support/fake_announcement_repository.dart';
import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_links.dart';
import 'support/fake_push.dart';
import 'support/pump_until.dart';
import 'support/tap.dart';

void main() {
  final seriesId = fixtureSeries.first.id;
  final episodeId = '$seriesId-ep-1';

  late GoRouter router;
  late FakeCatalogRepository catalog;
  late FakePushMessaging messaging;
  late FakePushRepository repository;
  late InMemoryPushDeviceStore store;

  setUp(() {
    router = createAppRouter();
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
      episodes: fixtureEpisodes(),
    );
    messaging = FakePushMessaging();
    repository = FakePushRepository();
    store = InMemoryPushDeviceStore();
    addTearDown(messaging.close);
  });

  PushController pushController() {
    final controller = PushController(
      messaging: messaging,
      repository: repository,
      store: store,
      platform: PushPlatform.android,
    );
    addTearDown(controller.dispose);
    return controller;
  }

  Future<PushController> pumpApp(
    WidgetTester tester, {
    String initialLocation = AppRoutes.catalog,
    bool signedIn = true,
    FakeAuthRepository? auth,
    AnnouncementBoard? announcements,
  }) async {
    final push = pushController();
    router = createAppRouter(initialLocation: initialLocation);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(
          session: signedIn ? fakeSession : null,
          repository: auth,
        ),
        announcements: announcements,
        push: push,
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    return push;
  }

  testWidgets('a restored session re-registers the device it was left on', (
    tester,
  ) async {
    // Restoring the session is what reports the sign-in that re-registers the
    // device, and both restores start at launch. A session that came back
    // first would report it while the controller still held no token, and the
    // device would stay registered to whoever signed in last.
    store.token = const PushToken.installationId('device-token');
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(),
        catalog: catalog,
        auth: fakeAuthController(storedSession: fakeSession),
        push: pushController(),
      ),
    );
    await pumpUntilTrue(
      tester,
      () => repository.registered.isNotEmpty,
      description: 'the device to be registered',
    );

    expect(repository.registered, [
      const PushToken.installationId('device-token'),
    ]);
  });

  testWidgets('a notification service that cannot say which tap launched the '
      'app still restores the session and listens for links', (tester) async {
    messaging.initialMessageError = Exception('getInitialMessage failed');
    store.token = const PushToken.installationId('device-token');
    final incoming = FakeIncomingLinks();
    addTearDown(incoming.close);
    final auth = fakeAuthController(storedSession: fakeSession);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: auth,
        site: const PublicSite(host: 'localhost'),
        incomingLinks: incoming,
        push: pushController(),
      ),
    );
    await pumpUntilTrue(
      tester,
      () => repository.registered.isNotEmpty,
      description: 'the device to be registered',
    );

    expect(auth.isSignedIn, isTrue);
    expect(repository.registered, [
      const PushToken.installationId('device-token'),
    ]);

    incoming.deliver(Uri.parse('https://localhost/series/$seriesId'));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('series-detail-body')),
    );
  });

  testWidgets('the tap that launched the app opens once the session is back', (
    tester,
  ) async {
    final route = AppRoutes.episodeViewerPath(seriesId, episodeId);
    messaging.launchMessage = PushMessage(
      title: 'Seed Series',
      data: {'route': route},
    );
    final authRepository = FakeAuthRepository()
      ..refreshGate = Completer<void>();
    final auth = fakeAuthController(
      storedSession: fakeSession,
      repository: authRepository,
    );
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: auth,
        push: pushController(),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(router.state.uri.path, AppRoutes.catalog);

    authRepository.refreshGate!.complete();
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    expect(router.state.uri.path, route);
  });

  /// Scrolls the account screen until its notification switch, which sits
  /// below the rows above it, is on screen.
  ///
  /// The scroll that brings the row fully into view is a jump the next frame
  /// lays out, so the frame is pumped before anything taps where it stands.
  Future<void> showSwitch(WidgetTester tester) async {
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('account-notifications')),
      100,
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('account-list')),
        matching: find.byType(Scrollable),
      ),
    );
    await tester.pump();
  }

  testWidgets('the account screen offers the notification switch', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: AppRoutes.account);
    await showSwitch(tester);

    final switchTile = find.byKey(const ValueKey('account-notifications'));
    expect(switchTile, findsOneWidget);
    expect(tester.widget<SwitchListTile>(switchTile).value, isFalse);
    expect(
      find.text('Receive push notifications on this device'),
      findsOneWidget,
    );
  });

  testWidgets('the switch stays when the notification settings cannot be '
      'read', (tester) async {
    store.token = const PushToken.installationId('device-token');
    await pumpApp(
      tester,
      initialLocation: AppRoutes.account,
      auth: FakeAuthRepository()
        ..notificationSettingsFailure = const AuthFailure(
          AuthFailureKind.network,
        ),
    );
    await showSwitch(tester);
    expect(
      find.byKey(const ValueKey('account-notification-settings-error')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const ValueKey('account-notifications')));
    await pumpUntilTrue(
      tester,
      () => repository.unregistered.isNotEmpty,
      description: 'the device to be unregistered',
    );

    expect(repository.unregistered, ['device-token']);
  });

  testWidgets('turning the switch on registers the device', (tester) async {
    await pumpApp(tester, initialLocation: AppRoutes.account);
    await showSwitch(tester);

    await tester.tap(find.byKey(const ValueKey('account-notifications')));
    await pumpUntilTrue(
      tester,
      () => repository.registered.isNotEmpty,
      description: 'the device to be registered',
    );

    expect(repository.registered, [
      const PushToken.installationId('device-token'),
    ]);
    expect(
      tester
          .widget<SwitchListTile>(
            find.byKey(const ValueKey('account-notifications')),
          )
          .value,
      isTrue,
    );
  });

  testWidgets('a denied prompt settles the switch back to off', (tester) async {
    messaging.authorization = PushAuthorization.denied;
    await pumpApp(tester, initialLocation: AppRoutes.account);
    await showSwitch(tester);

    await tester.tap(find.byKey(const ValueKey('account-notifications')));
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('account-notifications-failure')),
    );

    expect(repository.registered, isEmpty);
    expect(
      find.byKey(const ValueKey('account-notifications-failure')),
      findsOneWidget,
    );
    expect(
      find.text(
        'Notifications are turned off for this app. '
        'Turn them on in your device settings.',
      ),
      findsOneWidget,
    );
  });

  testWidgets('signing out unregisters before the session goes away', (
    tester,
  ) async {
    store.token = const PushToken.installationId('device-token');
    await pumpApp(tester, initialLocation: AppRoutes.account);

    await tapVisible(
      tester,
      find.byKey(const ValueKey('account-sign-out')),
      scrollable: find.descendant(
        of: find.byKey(const ValueKey('account-list')),
        matching: find.byType(Scrollable),
      ),
    );
    await pumpUntilFound(tester, find.byKey(const ValueKey('account-sign-in')));

    expect(repository.unregistered, ['device-token']);
    expect(repository.unregisteredWith, [fakeSession.accessToken]);
    expect(find.byKey(const ValueKey('account-sign-in')), findsOneWidget);
  });

  testWidgets('a session the API refuses unregisters with that session', (
    tester,
  ) async {
    store.token = const PushToken.installationId('device-token');
    final auth = fakeAuthController(session: fakeSession);
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(),
        catalog: catalog,
        auth: auth,
        push: pushController(),
      ),
    );
    await tester.pump();

    auth.reportRefusedToken(fakeSession.accessToken);
    await pumpUntilTrue(
      tester,
      () => repository.unregistered.isNotEmpty,
      description: 'the device to be unregistered',
    );

    expect(auth.isSignedIn, isFalse);
    expect(repository.unregistered, ['device-token']);
    expect(repository.unregisteredWith, [fakeSession.accessToken]);
  });

  testWidgets('a session that reaches its expiry unregisters with that '
      'session', (tester) async {
    store.token = const PushToken.installationId('device-token');
    final session = AuthSession(
      accessToken: 'expiring-access-token',
      userPublicId: fakeSession.userPublicId,
      userName: fakeSession.userName,
      expiresAt: DateTime.now().add(const Duration(minutes: 5)),
    );
    final auth = fakeAuthController(session: session);
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(),
        catalog: catalog,
        auth: auth,
        push: pushController(),
      ),
    );
    await tester.pump();

    await tester.pump(const Duration(minutes: 6));
    await pumpUntilTrue(
      tester,
      () => repository.unregistered.isNotEmpty,
      description: 'the device to be unregistered',
    );

    expect(auth.isSignedIn, isFalse);
    expect(repository.unregisteredWith, ['expiring-access-token']);
  });

  testWidgets('a password reset that drops the session unregisters with that '
      'session', (tester) async {
    store.token = const PushToken.installationId('device-token');
    final authRepository = FakeAuthRepository()..resetTokens = {'reset-token'};
    final auth = fakeAuthController(
      session: fakeSession,
      repository: authRepository,
    );
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(),
        catalog: catalog,
        auth: auth,
        push: pushController(),
      ),
    );
    await tester.pump();

    await auth.confirmPasswordReset(
      token: 'reset-token',
      newPassword: 'new-password',
    );
    await pumpUntilTrue(
      tester,
      () => repository.unregistered.isNotEmpty,
      description: 'the device to be unregistered',
    );

    expect(auth.isSignedIn, isFalse);
    expect(repository.unregistered, ['device-token']);
    expect(repository.unregisteredWith, [fakeSession.accessToken]);
  });

  testWidgets('a registration a refused session could not take back is taken '
      'back by the next reader who signs in', (tester) async {
    store.token = const PushToken.installationId('device-token');
    final auth = fakeAuthController(session: fakeSession);
    await tester.pumpWidget(
      PubliraApp(
        router: createAppRouter(),
        catalog: catalog,
        auth: auth,
        push: pushController(),
      ),
    );
    await tester.pump();
    repository.unregisterFailure = Exception('unauthenticated');
    messaging.deleteTokenError = Exception('offline');

    auth.reportRefusedToken(fakeSession.accessToken);
    await pumpUntilTrue(
      tester,
      () => store.stranded.isNotEmpty,
      description: 'the registration to be left stranded',
    );

    expect(store.stranded, [const PushToken.installationId('device-token')]);

    repository.unregisterFailure = null;
    await auth.signIn(email: 'member@example.com', password: 'memberpass');
    await pumpUntilTrue(
      tester,
      () => repository.registered.isNotEmpty,
      description: 'the device to be registered',
    );

    expect(repository.registered, [
      const PushToken.installationId('device-token'),
    ]);
    expect(repository.unregistered, ['device-token']);
    expect(store.stranded, isEmpty);
  });

  testWidgets('a build with no messaging service shows no switch', (
    tester,
  ) async {
    // Tall enough to build the whole account screen, whose list would otherwise
    // leave a switch below the fold unbuilt.
    tester.view
      ..physicalSize = const Size(1000, 4000)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(session: fakeSession),
        push: PushController(
          messaging: null,
          repository: repository,
          store: store,
          platform: PushPlatform.android,
        ),
      ),
    );
    router.go(AppRoutes.account);
    await pumpUntilFound(tester, find.byKey(const ValueKey('account-list')));

    expect(find.byKey(const ValueKey('account-notifications')), findsNothing);
  });

  testWidgets('tapping a notification opens the episode it names', (
    tester,
  ) async {
    final push = await pumpApp(tester);

    messaging.openedController.add(
      PushMessage(
        title: 'Seed Series',
        body: 'Episode Three',
        data: {'route': AppRoutes.episodeViewerPath(seriesId, episodeId)},
      ),
    );
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('episode-page-view')),
    );

    expect(
      router.state.uri.path,
      AppRoutes.episodeViewerPath(seriesId, episodeId),
    );
    expect(push.pendingRoute, isNull);
  });

  testWidgets('tapping an announcement notification opens the announcement', (
    tester,
  ) async {
    final push = await pumpApp(
      tester,
      announcements: AnnouncementBoard(
        repository: FakeAnnouncementRepository(
          announcements: [
            Announcement(
              id: 'a-1',
              title: 'Store closed for maintenance',
              body: 'Purchases pause for an hour.',
              linkUrl: '',
              isRead: false,
              createdAt: DateTime.utc(2026, 9, 20, 9),
            ),
          ],
        ),
        dismissed: MemoryDismissedAnnouncementStore(),
      ),
    );

    messaging.openedController.add(
      PushMessage(
        title: 'Store closed for maintenance',
        data: {'route': AppRoutes.announcementPath('a-1')},
      ),
    );
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('announcement-a-1')),
    );

    expect(router.state.uri.path, AppRoutes.announcementPath('a-1'));
    expect(find.text('Purchases pause for an hour.'), findsOneWidget);
    expect(push.pendingRoute, isNull);
  });

  testWidgets('a notification naming no route opens the catalog', (
    tester,
  ) async {
    await pumpApp(tester, initialLocation: AppRoutes.account);

    messaging.openedController.add(const PushMessage(title: 'Seed Series'));
    await pumpUntilFound(tester, find.text(fixtureSeries.first.title));
  });

  testWidgets('a message that arrives in the foreground is drawn by the app', (
    tester,
  ) async {
    await pumpApp(tester);

    messaging.foregroundController.add(
      PushMessage(
        title: 'Seed Series',
        body: 'Episode Three',
        data: {'route': AppRoutes.episodeViewerPath(seriesId, episodeId)},
      ),
    );
    await pumpUntilFound(
      tester,
      find.byKey(const ValueKey('push-foreground-message')),
    );

    expect(find.text('Episode Three'), findsOneWidget);
    expect(find.text('Open'), findsOneWidget);
  });
}
