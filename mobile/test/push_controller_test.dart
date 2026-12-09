import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/push/push_controller.dart';
import 'package:publira/push/push_message.dart';
import 'package:publira/push/push_messaging.dart';
import 'package:publira/push/push_repository.dart';

import 'support/fake_push.dart';

const _deviceToken = PushToken.installationId('device-token');
const _registrationToken = PushToken(
  value: 'registration-token',
  type: PushTokenType.registrationToken,
);
const _endingSession = AuthSession(
  accessToken: 'ending-access-token',
  userPublicId: 'SeedMMBRAAA1',
  userName: 'Sample Member',
);

void main() {
  late FakePushMessaging messaging;
  late FakePushRepository repository;
  late InMemoryPushDeviceStore store;

  PushController controllerFor({
    PushToken? stored,
    List<PushToken> stranded = const [],
  }) {
    store = InMemoryPushDeviceStore(token: stored, stranded: stranded);
    final controller = PushController(
      messaging: messaging,
      repository: repository,
      store: store,
      platform: PushPlatform.android,
    );
    addTearDown(controller.dispose);
    return controller;
  }

  setUp(() {
    messaging = FakePushMessaging();
    repository = FakePushRepository();
    addTearDown(messaging.close);
  });

  test(
    'turning notifications on asks the device and registers the token',
    () async {
      final controller = controllerFor();
      await controller.start();

      await controller.setEnabled(true);

      expect(messaging.authorizationRequests, 1);
      expect(controller.enabled, isTrue);
      expect(controller.failure, isNull);
      expect(repository.registered, [_deviceToken]);
      expect(repository.lastPlatform, PushPlatform.android);
      expect(store.token, _deviceToken);
    },
  );

  test('a denied prompt leaves the switch off and says so', () async {
    messaging.authorization = PushAuthorization.denied;
    final controller = controllerFor();
    await controller.start();

    await controller.setEnabled(true);

    expect(controller.enabled, isFalse);
    expect(controller.failure, PushFailure.denied);
    expect(repository.registered, isEmpty);
    expect(store.token, isNull);
  });

  test('an unreachable API leaves the switch off and says so', () async {
    repository.failure = Exception('unavailable');
    final controller = controllerFor();
    await controller.start();

    await controller.setEnabled(true);

    expect(controller.enabled, isFalse);
    expect(controller.failure, PushFailure.unavailable);
    expect(store.token, isNull);
  });

  test(
    'a credential store that refuses the write takes the registration back',
    () async {
      // The server would keep sending to a device whose switch comes back off on
      // the next launch, so the registration is rolled back rather than left.
      final controller = PushController(
        messaging: messaging,
        repository: repository,
        store: InMemoryPushDeviceStore(
          writeError: Exception('keystore refused'),
        ),
        platform: PushPlatform.android,
      );
      addTearDown(controller.dispose);
      await controller.start();

      await controller.setEnabled(true);

      expect(controller.enabled, isFalse);
      expect(controller.failure, PushFailure.unavailable);
      expect(repository.registered, [_deviceToken]);
      expect(repository.unregistered, ['device-token']);
      expect(messaging.deletedTokens, 1);
    },
  );

  test(
    'a credential store this launch cannot read leaves the switch off',
    () async {
      final controller = PushController(
        messaging: messaging,
        repository: repository,
        store: InMemoryPushDeviceStore(
          token: _deviceToken,
          readError: Exception('keystore refused'),
        ),
        platform: PushPlatform.android,
      );
      addTearDown(controller.dispose);

      await controller.start();

      expect(controller.enabled, isFalse);
    },
  );

  test('turning notifications off unregisters and stops the token', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();

    await controller.setEnabled(false);

    expect(controller.enabled, isFalse);
    expect(repository.unregistered, ['device-token']);
    expect(messaging.deletedTokens, 1);
    expect(store.token, isNull);
  });

  test('an unregister the API never took still stops the token', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();
    repository.failure = Exception('unavailable');

    await controller.setEnabled(false);

    expect(controller.enabled, isFalse);
    expect(messaging.deletedTokens, 1);
    expect(store.token, isNull);
  });

  test('a session that ends takes the device off the delivery list with '
      'that session', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();

    await controller.handleSessionEnd(_endingSession, accountDeleted: false);

    expect(repository.unregistered, ['device-token']);
    expect(repository.unregisteredWith, ['ending-access-token']);
    expect(controller.enabled, isFalse);
    expect(messaging.deletedTokens, 1);
    expect(store.stranded, isEmpty);
  });

  test('a session that ends with notifications off asks the API for '
      'nothing', () async {
    final controller = controllerFor();
    await controller.start();

    await controller.handleSessionEnd(_endingSession, accountDeleted: false);

    expect(repository.unregistered, isEmpty);
    expect(messaging.deletedTokens, 0);
  });

  test('a deleted account asks the API for nothing and stops the '
      'token', () async {
    // The account's registrations went with it, and its session can no
    // longer take anything back.
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();

    await controller.handleSessionEnd(_endingSession, accountDeleted: true);

    expect(repository.unregistered, isEmpty);
    expect(controller.enabled, isFalse);
    expect(messaging.deletedTokens, 1);
    expect(store.token, isNull);
    expect(store.stranded, isEmpty);
  });

  test('a registration a session ended without taking back is taken back '
      'by the next reader who signs in', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();
    repository.unregisterFailure = Exception('unauthenticated');
    messaging.deleteTokenError = Exception('offline');

    await controller.handleSessionEnd(_endingSession, accountDeleted: false);

    expect(controller.enabled, isFalse);
    expect(store.token, isNull);
    expect(store.stranded, [_deviceToken]);

    repository.unregisterFailure = null;
    await controller.handleSignedIn();

    // The server takes a value back only for the reader holding it, so it is
    // moved to the one signed in now and then unregistered.
    expect(repository.registered, [_deviceToken]);
    expect(repository.unregistered, ['device-token']);
    expect(repository.unregisteredWith, [null]);
    expect(controller.enabled, isFalse);
    expect(store.stranded, isEmpty);
  });

  test('a sign-in while the session end is still out waits for it', () async {
    // The session is dropped without waiting for the unregister, so a reader
    // quick to sign in would have the token about to be stopped registered
    // under them.
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();
    final gate = repository.unregisterGate = Completer<void>();

    final ending = controller.handleSessionEnd(
      _endingSession,
      accountDeleted: false,
    );
    final signingIn = controller.handleSignedIn();
    await pumpEventQueue();
    gate.complete();
    await Future.wait([ending, signingIn]);

    expect(repository.registered, isEmpty);
    expect(repository.unregistered, ['device-token']);
    expect(controller.enabled, isFalse);
  });

  test('turning notifications on while the session end is still stopping '
      'the token waits for it', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();
    messaging.tokenAfterDelete = 'next-token';
    final gate = messaging.deleteTokenGate = Completer<void>();

    final ending = controller.handleSessionEnd(
      _endingSession,
      accountDeleted: false,
    );
    await pumpEventQueue();
    expect(controller.enabled, isFalse);
    final enabling = controller.setEnabled(true);
    await pumpEventQueue();
    gate.complete();
    await Future.wait([ending, enabling]);

    // The token the session end stopped is not the one registered.
    expect(repository.registered, [
      const PushToken.installationId('next-token'),
    ]);
    expect(controller.enabled, isTrue);
    expect(store.token, const PushToken.installationId('next-token'));
  });

  test('a session that ends while turning notifications on is still '
      'registering takes the registration back with that session', () async {
    final controller = controllerFor();
    await controller.start();
    final gate = repository.registerGate = Completer<void>();

    final enabling = controller.setEnabled(true);
    await pumpEventQueue();
    await controller.handleSessionEnd(_endingSession, accountDeleted: false);
    gate.complete();
    await enabling;

    expect(repository.registered, [_deviceToken]);
    expect(repository.unregistered, ['device-token']);
    expect(repository.unregisteredWith, ['ending-access-token']);
    expect(controller.enabled, isFalse);
    expect(controller.failure, isNull);
    expect(messaging.deletedTokens, 1);
    expect(store.token, isNull);
    expect(store.stranded, isEmpty);
  });

  test('a session that ends while turning notifications on writes the token '
      'down leaves nothing to restore at the next launch', () async {
    final controller = controllerFor();
    await controller.start();
    final gate = store.writeGate = Completer<void>();

    final enabling = controller.setEnabled(true);
    await pumpEventQueue();
    await controller.handleSessionEnd(_endingSession, accountDeleted: false);
    gate.complete();
    await enabling;

    expect(repository.unregistered, ['device-token']);
    expect(repository.unregisteredWith, ['ending-access-token']);
    expect(controller.enabled, isFalse);
    expect(store.token, isNull);
  });

  test('an account deleted while turning notifications on is still '
      'registering asks the API for nothing more', () async {
    final controller = controllerFor();
    await controller.start();
    final gate = repository.registerGate = Completer<void>();

    final enabling = controller.setEnabled(true);
    await pumpEventQueue();
    await controller.handleSessionEnd(_endingSession, accountDeleted: true);
    gate.complete();
    await enabling;

    expect(repository.unregistered, isEmpty);
    expect(controller.enabled, isFalse);
    expect(messaging.deletedTokens, 1);
    expect(store.token, isNull);
    expect(store.stranded, isEmpty);
  });

  test('a registration left behind is taken back after a relaunch', () async {
    final controller = controllerFor(stranded: [_registrationToken]);
    await controller.start();

    await controller.handleSignedIn();

    expect(repository.registered, [_registrationToken]);
    expect(repository.unregistered, ['registration-token']);
    expect(store.stranded, isEmpty);
  });

  test('a registration the next sign-in cannot take back is kept for the one '
      'after it', () async {
    final controller = controllerFor(stranded: [_deviceToken]);
    await controller.start();
    repository.failure = Exception('unavailable');

    await controller.handleSignedIn();

    expect(store.stranded, [_deviceToken]);

    repository.failure = null;
    await controller.handleSignedIn();

    expect(repository.unregistered, ['device-token']);
    expect(store.stranded, isEmpty);
  });

  test('turning notifications on under a value left behind keeps it '
      'registered', () async {
    // FCM could not delete the token, so the install is addressed by the same
    // value again, and the reader who turned the switch on now holds it.
    final controller = controllerFor(stranded: [_deviceToken]);
    await controller.start();

    await controller.setEnabled(true);
    await controller.handleSignedIn();

    expect(controller.enabled, isTrue);
    expect(repository.unregistered, isEmpty);
    expect(store.stranded, isEmpty);
  });

  test('turning notifications off while the API and the device both fail '
      'leaves the registration for the next sign-in', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();
    repository.unregisterFailure = Exception('unavailable');
    messaging.deleteTokenError = Exception('offline');

    await controller.setEnabled(false);

    expect(controller.enabled, isFalse);
    expect(store.stranded, [_deviceToken]);
  });

  test('an installation ID the device stopped is not left behind though the '
      'API did not take it off', () async {
    // The row dies at its next send, and taking it back would count against
    // the devices the server holds for whoever signs in next.
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();
    repository.unregisterFailure = Exception('unauthenticated');

    await controller.handleSessionEnd(_endingSession, accountDeleted: false);

    expect(messaging.deletedTokens, 1);
    expect(store.stranded, isEmpty);
  });

  test('a registration token the API did not take off is left behind though '
      'the device stopped', () async {
    final controller = controllerFor(stored: _registrationToken);
    await controller.start();
    repository.unregisterFailure = Exception('unauthenticated');

    await controller.handleSessionEnd(_endingSession, accountDeleted: false);

    expect(messaging.deletedTokens, 1);
    expect(store.stranded, [_registrationToken]);
  });

  test('a session end tells the switch it went off', () async {
    // The session is dropped without waiting for this, so the account screen
    // a reader quick to sign in again opens may already be showing the switch.
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();
    var notified = 0;
    controller.addListener(() => notified++);

    await controller.handleSessionEnd(_endingSession, accountDeleted: false);

    expect(controller.enabled, isFalse);
    expect(notified, greaterThan(0));
  });

  test('signing in registers the device the reader left on', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();

    await controller.handleSignedIn();

    expect(repository.registered, [_deviceToken]);
  });

  test('a sign-in reported before the stored token is read still registers '
      'it', () async {
    final controller = controllerFor(stored: _deviceToken);

    final signingIn = controller.handleSignedIn();
    await controller.start();
    await signingIn;

    expect(repository.registered, [_deviceToken]);
  });

  test('a refreshed token replaces the registered one', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();

    messaging.tokenRefreshController.add('next-token');
    await pumpEventQueue();

    expect(repository.registered, [
      const PushToken.installationId('next-token'),
    ]);
    expect(repository.unregistered, ['device-token']);
    expect(store.token, const PushToken.installationId('next-token'));
    expect(controller.enabled, isTrue);
  });

  test(
    'signing in moves a stored token to the one the device answers now',
    () async {
      messaging.currentToken = 'installation-id';
      final controller = controllerFor(stored: _registrationToken);
      await controller.start();

      await controller.handleSignedIn();

      expect(
        repository.registered.last,
        const PushToken.installationId('installation-id'),
      );
      expect(repository.unregistered, ['registration-token']);
      expect(store.token, const PushToken.installationId('installation-id'));
      expect(controller.enabled, isTrue);
    },
  );

  test('a sign-in the device cannot answer registers a stored registration '
      'token as one', () async {
    // Marking it as an installation ID would send it through a target FCM
    // does not deliver a registration token on.
    messaging.currentToken = null;
    final controller = controllerFor(stored: _registrationToken);
    await controller.start();

    await controller.handleSignedIn();

    expect(repository.registered, [_registrationToken]);
    expect(repository.unregistered, isEmpty);
    expect(store.token, _registrationToken);
    expect(controller.enabled, isTrue);
  });

  test('a refreshed token replaces a stored registration token with an '
      'installation ID', () async {
    final controller = controllerFor(stored: _registrationToken);
    await controller.start();

    messaging.tokenRefreshController.add('installation-id');
    await pumpEventQueue();

    expect(repository.registered, [
      const PushToken.installationId('installation-id'),
    ]);
    expect(repository.unregistered, ['registration-token']);
    expect(store.token, const PushToken.installationId('installation-id'));
  });

  test(
    'a launch asks the API for nothing before the session is back',
    () async {
      messaging.currentToken = 'installation-id';
      final controller = controllerFor(stored: _registrationToken);
      await controller.start();
      await pumpEventQueue();

      expect(repository.registered, isEmpty);
      expect(repository.unregistered, isEmpty);
      expect(store.token, _registrationToken);
    },
  );

  test(
    'turning notifications off while a sign-in registers keeps them off',
    () async {
      messaging.currentToken = 'installation-id';
      final controller = controllerFor(stored: _registrationToken);
      await controller.start();
      final gate = repository.registerGate = Completer<void>();

      final signingIn = controller.handleSignedIn();
      await pumpEventQueue();
      final disabling = controller.setEnabled(false);
      await pumpEventQueue();
      gate.complete();
      await Future.wait([signingIn, disabling]);

      expect(controller.enabled, isFalse);
      expect(store.token, isNull);
      expect(
        repository.unregistered,
        containsAll(['registration-token', 'installation-id']),
      );
    },
  );

  test('a refreshed token is ignored while notifications are off', () async {
    final controller = controllerFor();
    await controller.start();

    messaging.tokenRefreshController.add('next-token');
    await pumpEventQueue();

    expect(repository.registered, isEmpty);
    expect(controller.enabled, isFalse);
  });

  test('a tapped notification reports the episode it names', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();

    messaging.openedController.add(
      const PushMessage(
        title: 'Seed Series',
        body: 'Episode Three',
        data: {'route': '/series/SERIES01/episodes/EPISODE01'},
      ),
    );
    await pumpEventQueue();

    expect(
      controller.acknowledgePendingRoute(),
      '/series/SERIES01/episodes/EPISODE01',
    );
    expect(controller.acknowledgePendingRoute(), isNull);
  });

  test('a tapped notification naming no route still reports the tap', () async {
    final controller = controllerFor(stored: _deviceToken);
    await controller.start();

    messaging.openedController.add(const PushMessage(title: 'Seed Series'));
    await pumpEventQueue();

    expect(controller.acknowledgePendingRoute(), '');
  });

  test('the tap that launched a terminated app is reported once', () async {
    messaging.launchMessage = const PushMessage(
      title: 'Seed Series',
      data: {'route': '/series/SERIES01/episodes/EPISODE01'},
    );
    final controller = controllerFor(stored: _deviceToken);

    await controller.start();

    expect(
      controller.acknowledgePendingRoute(),
      '/series/SERIES01/episodes/EPISODE01',
    );
  });

  test('a launching tap the device cannot read still restores the switch '
      'and the taps after it', () async {
    messaging.initialMessageError = Exception('getInitialMessage failed');
    final controller = controllerFor(stored: _deviceToken);

    await controller.start();

    expect(controller.enabled, isTrue);
    expect(controller.pendingRoute, isNull);

    messaging.openedController.add(
      const PushMessage(
        title: 'Seed Series',
        data: {'route': '/series/SERIES01/episodes/EPISODE01'},
      ),
    );
    await pumpEventQueue();

    expect(
      controller.acknowledgePendingRoute(),
      '/series/SERIES01/episodes/EPISODE01',
    );
  });

  test(
    'a message that arrives in the foreground is handed to the app',
    () async {
      final controller = controllerFor(stored: _deviceToken);
      await controller.start();

      messaging.foregroundController.add(
        const PushMessage(title: 'Seed Series', body: 'Episode Three'),
      );
      await pumpEventQueue();

      expect(controller.acknowledgeForegroundMessage()?.body, 'Episode Three');
      expect(controller.acknowledgeForegroundMessage(), isNull);
    },
  );

  test('a build with no messaging service offers no switch', () async {
    final controller = PushController(
      messaging: null,
      repository: repository,
      store: InMemoryPushDeviceStore(),
      platform: PushPlatform.android,
    );
    addTearDown(controller.dispose);

    await controller.start();
    await controller.setEnabled(true);

    expect(controller.supported, isFalse);
    expect(controller.enabled, isFalse);
    expect(repository.registered, isEmpty);
  });
}
