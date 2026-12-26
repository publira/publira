import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/account_icon.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_session.dart';

import 'support/fake_auth.dart';
import 'support/icon_images.dart';

void main() {
  late FakeAuthRepository repository;
  late InMemorySessionStore store;

  AuthController controllerFor({AuthSession? stored}) {
    store = InMemorySessionStore(session: stored);
    return AuthController(repository: repository, store: store);
  }

  setUp(() {
    repository = FakeAuthRepository();
  });

  test('signIn keeps the issued session and its access token', () async {
    final controller = controllerFor();

    await controller.signIn(
      email: 'member@example.com',
      password: 'memberpass',
    );

    expect(controller.isSignedIn, isTrue);
    expect(controller.accessToken, fakeSession.accessToken);
    expect(controller.session?.userName, fakeSession.userName);
    expect(store.session?.accessToken, fakeSession.accessToken);
    expect(repository.lastEmail, 'member@example.com');
    expect(repository.lastPassword, 'memberpass');
  });

  test('a rejected sign-in leaves the reader signed out', () async {
    repository.signInFailure = const AuthFailure(
      AuthFailureKind.invalidCredentials,
    );
    final controller = controllerFor();

    await expectLater(
      controller.signIn(email: 'member@example.com', password: 'wrong'),
      throwsA(
        isA<AuthFailure>().having(
          (failure) => failure.kind,
          'kind',
          AuthFailureKind.invalidCredentials,
        ),
      ),
    );
    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
  });

  test('signOut drops the stored session', () async {
    final controller = controllerFor();
    await controller.signIn(
      email: 'member@example.com',
      password: 'memberpass',
    );

    await controller.signOut();

    expect(controller.isSignedIn, isFalse);
    expect(controller.accessToken, isEmpty);
    expect(store.session, isNull);
    expect(repository.signedOut, [fakeSession.accessToken]);
  });

  test('signOut does not wait for the API to hear of it', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();
    repository.signOutGate = Completer<void>();

    await controller.signOut();

    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
    expect(repository.signedOut, [fakeSession.accessToken]);
  });

  test('signOut goes through when the API is unreachable', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();
    repository.signOutFailure = const AuthFailure(AuthFailureKind.network);

    await controller.signOut();
    await pumpEventQueue();

    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
  });

  test('signOut signs the reader out though the store refuses', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();
    store.clearError = PlatformException(code: 'keystore refused');

    await controller.signOut();

    expect(controller.isSignedIn, isFalse);
    expect(controller.accessToken, isEmpty);
  });

  test('signIn keeps the session though the store refuses it', () async {
    final controller = controllerFor();
    store.writeError = PlatformException(code: 'Storage error');

    await controller.signIn(
      email: 'member@example.com',
      password: 'memberpass',
    );

    expect(controller.isSignedIn, isTrue);
    expect(controller.accessToken, fakeSession.accessToken);
  });

  test('signOut with nobody signed in tells the API nothing', () async {
    final controller = controllerFor();

    await controller.signOut();

    expect(repository.signedOut, isEmpty);
  });

  test('restore brings back a stored session the API still accepts', () async {
    final controller = controllerFor(stored: fakeSession);

    await controller.restore();

    expect(controller.isSignedIn, isTrue);
    expect(controller.accessToken, fakeSession.accessToken);
    expect(repository.refreshCount, 1);
    expect(controller.expired, isFalse);
  });

  test('restore drops a session the API no longer accepts', () async {
    repository.refreshFailure = const AuthFailure(
      AuthFailureKind.sessionExpired,
    );
    final controller = controllerFor(stored: fakeSession);

    await controller.restore();

    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
    expect(controller.acknowledgeExpiry(), isTrue);
    expect(controller.acknowledgeExpiry(), isFalse);
    expect(repository.signedOut, isEmpty);
  });

  test('restore keeps a stored session when the API is unreachable', () async {
    repository.refreshFailure = const AuthFailure(AuthFailureKind.network);
    final controller = controllerFor(stored: fakeSession);

    await controller.restore();

    expect(controller.isSignedIn, isTrue);
    expect(store.session?.accessToken, fakeSession.accessToken);
    expect(controller.expired, isFalse);
  });

  test('a sign-out during restore is not undone by the check', () async {
    repository.refreshGate = Completer<void>();
    final controller = controllerFor(stored: fakeSession);
    final restoring = controller.restore();
    await pumpEventQueue();
    expect(controller.isSignedIn, isTrue);

    // The reader signs out while `GetMe` is still in flight, so its answer is
    // older than what they have just said.
    await controller.signOut();
    repository.refreshGate!.complete();
    await restoring;

    expect(controller.isSignedIn, isFalse);
    expect(controller.accessToken, isEmpty);
    expect(store.session, isNull);
  });

  test(
    'a check answered while the sign-out is being stored writes nothing',
    () async {
      repository.refreshGate = Completer<void>();
      final controller = controllerFor(stored: fakeSession);
      final restoring = controller.restore();
      await pumpEventQueue();
      final clearing = store.clearGate = Completer<void>();

      // `GetMe` answers while the credential store is still deleting the
      // session, so the sign-out is already said and the answer is older.
      final signingOut = controller.signOut();
      repository.refreshGate!.complete();
      await restoring;
      clearing.complete();
      await signingOut;

      expect(controller.isSignedIn, isFalse);
      expect(store.session, isNull);
    },
  );

  test('a store that refuses a refreshed session keeps the reader', () async {
    final controller = controllerFor(stored: fakeSession);
    store.writeError = PlatformException(code: 'Storage error');

    await controller.restore();

    expect(controller.isSignedIn, isTrue);
    expect(controller.accessToken, fakeSession.accessToken);
  });

  test('a sign-in during restore survives a rejected stored token', () async {
    repository
      ..refreshGate = Completer<void>()
      ..refreshFailure = const AuthFailure(AuthFailureKind.sessionExpired);
    final controller = controllerFor(stored: fakeSession);
    final restoring = controller.restore();
    await pumpEventQueue();

    await controller.signIn(
      email: 'member@example.com',
      password: 'memberpass',
    );
    repository.refreshGate!.complete();
    await restoring;

    expect(controller.isSignedIn, isTrue);
    expect(controller.accessToken, fakeSession.accessToken);
    expect(store.session?.accessToken, fakeSession.accessToken);
    expect(controller.expired, isFalse);
  });

  test('readReaderAge reports what the account holds', () async {
    repository.birthDate = '1990-04-02';
    final controller = controllerFor();
    await controller.signIn(
      email: 'member@example.com',
      password: 'memberpass',
    );

    final age = await controller.readReaderAge();

    expect(age.birthDate, '1990-04-02');
    expect(age.hasBirthDate, isTrue);
  });

  final accountReads = <String, Future<Object?> Function(AuthController)>{
    'readLinkedIdentities': (controller) => controller.readLinkedIdentities(),
    'readPasskeys': (controller) => controller.readPasskeys(),
    'readMfaStatus': (controller) => controller.readMfaStatus(),
    'readOwedLegalPages': (controller) =>
        controller.readOwedLegalPages(locale: 'en'),
    'readReaderAge': (controller) => controller.readReaderAge(),
    'readEmail': (controller) => controller.readEmail(),
    'readNotificationSettings': (controller) =>
        controller.readNotificationSettings(),
    'readDataExport': (controller) => controller.readDataExport(),
  };
  for (final MapEntry(key: name, value: read) in accountReads.entries) {
    test('$name refuses a signed-out reader without reporting an expired '
        'session', () async {
      final controller = controllerFor();

      await expectLater(
        read(controller),
        throwsA(
          isA<AuthFailure>().having(
            (failure) => failure.kind,
            'kind',
            AuthFailureKind.sessionExpired,
          ),
        ),
      );
      expect(controller.expired, isFalse);
    });
  }

  test('readReaderAge signs out a reader the API no longer knows', () async {
    repository.birthDateFailure = const AuthFailure(
      AuthFailureKind.sessionExpired,
    );
    final controller = controllerFor();
    await controller.signIn(
      email: 'member@example.com',
      password: 'memberpass',
    );

    await expectLater(controller.readReaderAge(), throwsA(isA<AuthFailure>()));
    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
    expect(controller.acknowledgeExpiry(), isTrue);
  });

  test(
    'readReaderAge keeps a reader whose account could not be read',
    () async {
      repository.birthDateFailure = const AuthFailure(AuthFailureKind.network);
      final controller = controllerFor();
      await controller.signIn(
        email: 'member@example.com',
        password: 'memberpass',
      );

      await expectLater(
        controller.readReaderAge(),
        throwsA(isA<AuthFailure>()),
      );
      expect(controller.isSignedIn, isTrue);
    },
  );

  test('recordBirthDate writes the date to the signed-in account', () async {
    final controller = controllerFor();
    await controller.signIn(
      email: 'member@example.com',
      password: 'memberpass',
    );

    final stored = await controller.recordBirthDate(DateTime.utc(2001, 2, 3));

    expect(stored, '2001-02-03');
    expect(repository.birthDate, '2001-02-03');
  });

  test('recordBirthDate refuses a signed-out reader', () async {
    final controller = controllerFor();

    await expectLater(
      controller.recordBirthDate(DateTime.utc(2001, 2, 3)),
      throwsA(
        isA<AuthFailure>().having(
          (failure) => failure.kind,
          'kind',
          AuthFailureKind.sessionExpired,
        ),
      ),
    );
    expect(repository.birthDate, isEmpty);
  });

  test('restore drops a token that has already expired', () async {
    final controller = controllerFor(
      stored: AuthSession(
        accessToken: fakeSession.accessToken,
        userPublicId: fakeSession.userPublicId,
        userName: fakeSession.userName,
        expiresAt: DateTime.now().toUtc().subtract(const Duration(minutes: 1)),
      ),
    );

    await controller.restore();

    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
    expect(repository.refreshCount, 0);
    expect(controller.acknowledgeExpiry(), isTrue);
  });

  AuthSession expiringAt(DateTime expiresAt) => AuthSession(
    accessToken: fakeSession.accessToken,
    userPublicId: fakeSession.userPublicId,
    userName: fakeSession.userName,
    expiresAt: expiresAt,
  );

  test('a token the API refused signs the reader out', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();
    var notified = 0;
    controller.addListener(() => notified++);

    controller.reportRefusedToken(fakeSession.accessToken);
    await pumpEventQueue();

    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
    expect(controller.acknowledgeExpiry(), isTrue);

    // The other requests sent with the same token are refused as well, and
    // end nothing more.
    controller.reportRefusedToken(fakeSession.accessToken);
    await pumpEventQueue();
    expect(notified, 1);
  });

  test('a refusal of a token since replaced is ignored', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();

    controller.reportRefusedToken('replaced-access-token');
    await pumpEventQueue();

    expect(controller.isSignedIn, isTrue);
    expect(store.session?.accessToken, fakeSession.accessToken);
    expect(controller.acknowledgeExpiry(), isFalse);
  });

  testWidgets('a session whose expiry passes while the app runs is dropped', (
    tester,
  ) async {
    final session = expiringAt(DateTime.now().add(const Duration(hours: 1)));
    store = InMemorySessionStore(session: session);
    final controller = AuthController(
      repository: repository,
      store: store,
      session: session,
    );
    addTearDown(controller.dispose);

    await tester.pump(const Duration(minutes: 59));
    expect(controller.isSignedIn, isTrue);

    await tester.pump(const Duration(minutes: 2));
    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
    expect(controller.acknowledgeExpiry(), isTrue);
  });

  testWidgets('the expiry of a session since replaced ends nothing', (
    tester,
  ) async {
    final session = expiringAt(DateTime.now().add(const Duration(hours: 1)));
    final controller = AuthController(
      repository: repository,
      store: InMemorySessionStore(session: session),
      session: session,
    );
    addTearDown(controller.dispose);

    await controller.signOut();
    await controller.signIn(
      email: 'member@example.com',
      password: 'memberpass',
    );
    await tester.pump(const Duration(hours: 2));

    expect(controller.isSignedIn, isTrue);
    expect(controller.acknowledgeExpiry(), isFalse);
  });

  test('a session found past its expiry on resuming is dropped', () async {
    var now = DateTime.utc(2030);
    final session = expiringAt(DateTime.utc(2030, 1, 1, 1));
    store = InMemorySessionStore(session: session);
    final controller = AuthController(
      repository: repository,
      store: store,
      session: session,
      now: () => now,
    );
    addTearDown(controller.dispose);

    now = DateTime.utc(2030, 1, 1, 0, 30);
    controller.expireIfPast();
    expect(controller.isSignedIn, isTrue);

    now = DateTime.utc(2030, 1, 1, 1);
    controller.expireIfPast();
    await pumpEventQueue();

    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
    expect(controller.acknowledgeExpiry(), isTrue);
  });

  test('a rename that lands during a password change keeps both', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();
    final gate = repository.changePasswordGate = Completer<void>();

    final changing = controller.changePassword(
      currentPassword: 'current-password',
      newPassword: 'replaced-password',
    );
    await controller.updateName('Renamed Reader');
    gate.complete();
    await changing;

    expect(controller.accessToken, FakeAuthRepository.changedAccessToken);
    expect(controller.session?.userName, 'Renamed Reader');
    expect(store.session?.accessToken, FakeAuthRepository.changedAccessToken);
    expect(store.session?.userName, 'Renamed Reader');
  });

  test('an icon upload that lands after a rename keeps both', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();
    final gate = repository.iconGate = Completer<void>();

    final uploading = controller.uploadIcon(
      AccountIconUpload(bytes: pngIcon(), contentType: 'image/png'),
    );
    await controller.updateName('Renamed Reader');
    gate.complete();
    await uploading;

    expect(controller.session?.userName, 'Renamed Reader');
    expect(
      controller.session?.userIconUrl,
      FakeAuthRepository.uploadedIconUrl(1),
    );
    expect(store.session?.userName, 'Renamed Reader');
    expect(store.session?.userIconUrl, FakeAuthRepository.uploadedIconUrl(1));
  });

  test('a rename that lands after an icon upload keeps both', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();
    final gate = repository.renameGate = Completer<void>();

    final renaming = controller.updateName('Renamed Reader');
    await controller.uploadIcon(
      AccountIconUpload(bytes: pngIcon(), contentType: 'image/png'),
    );
    gate.complete();
    await renaming;

    expect(controller.session?.userName, 'Renamed Reader');
    expect(
      controller.session?.userIconUrl,
      FakeAuthRepository.uploadedIconUrl(1),
    );
    expect(store.session?.userIconUrl, FakeAuthRepository.uploadedIconUrl(1));
  });

  test('a password change answered after a sign-out is dropped', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();
    final gate = repository.changePasswordGate = Completer<void>();

    final changing = controller.changePassword(
      currentPassword: 'current-password',
      newPassword: 'replaced-password',
    );
    await controller.signOut();
    gate.complete();
    await changing;

    expect(controller.isSignedIn, isFalse);
    expect(store.session, isNull);
  });

  test('a deleted account is signed out though the store refuses', () async {
    final controller = controllerFor(stored: fakeSession);
    await controller.restore();
    store.clearError = Exception('keystore refused');

    await controller.deleteAccount(password: 'current-password');

    expect(repository.deleted, isTrue);
    expect(controller.isSignedIn, isFalse);
    expect(controller.accessToken, isEmpty);
  });

  group('session end handlers', () {
    /// Records what each handler run was told, and whether the session was
    /// still in hand when it started.
    ({
      List<(String, bool)> calls,
      List<bool> heldWhileRunning,
      SessionEndHandler handler,
    })
    recorder(AuthController controller, {Completer<void>? gate}) {
      final calls = <(String, bool)>[];
      final held = <bool>[];
      Future<void> handler(
        AuthSession session, {
        required bool accountDeleted,
      }) async {
        calls.add((session.accessToken, accountDeleted));
        held.add(controller.accessToken == session.accessToken);
        await gate?.future;
      }

      controller.addSessionEndHandler(handler);
      return (calls: calls, heldWhileRunning: held, handler: handler);
    }

    test(
      'a sign-out starts them with the session before dropping it',
      () async {
        final controller = controllerFor(stored: fakeSession);
        await controller.restore();
        final end = recorder(controller);

        await controller.signOut();

        expect(end.calls, [(fakeSession.accessToken, false)]);
        expect(end.heldWhileRunning, [isTrue]);
        expect(controller.isSignedIn, isFalse);
        expect(store.session, isNull);
      },
    );

    test('a refused token starts them once with the session being dropped, '
        'without waiting for them', () async {
      final controller = controllerFor(stored: fakeSession);
      await controller.restore();
      final gate = Completer<void>();
      final end = recorder(controller, gate: gate);
      addTearDown(gate.complete);

      controller.reportRefusedToken(fakeSession.accessToken);
      // The other requests out with the same token are refused as well, and
      // end nothing more.
      controller.reportRefusedToken(fakeSession.accessToken);

      expect(end.calls, [(fakeSession.accessToken, false)]);
      expect(end.heldWhileRunning, [isTrue]);
      expect(controller.isSignedIn, isFalse);
      expect(controller.acknowledgeExpiry(), isTrue);
    });

    test(
      'a password reset that drops the session starts them with it',
      () async {
        repository.resetTokens = {'reset-token'};
        final controller = controllerFor(stored: fakeSession);
        await controller.restore();
        final end = recorder(controller);

        await controller.confirmPasswordReset(
          token: 'reset-token',
          newPassword: 'new-password',
        );

        expect(end.calls, [(fakeSession.accessToken, false)]);
        expect(end.heldWhileRunning, [isTrue]);
        expect(controller.isSignedIn, isFalse);
      },
    );

    test(
      'a deleted account starts them after the deletion, saying so',
      () async {
        final controller = controllerFor(stored: fakeSession);
        await controller.restore();
        final end = recorder(controller);

        await controller.deleteAccount(password: 'current-password');

        expect(repository.deleted, isTrue);
        expect(end.calls, [(fakeSession.accessToken, true)]);
        expect(controller.isSignedIn, isFalse);
      },
    );

    test('a handler that throws does not keep the session', () async {
      final controller = controllerFor(stored: fakeSession);
      await controller.restore();
      controller.addSessionEndHandler(
        (session, {required accountDeleted}) async =>
            throw Exception('unavailable'),
      );

      await controller.signOut();

      expect(controller.isSignedIn, isFalse);
      expect(store.session, isNull);
    });

    test('a removed handler is not run', () async {
      final controller = controllerFor(stored: fakeSession);
      await controller.restore();
      final end = recorder(controller);
      controller.removeSessionEndHandler(end.handler);

      await controller.signOut();

      expect(end.calls, isEmpty);
    });
  });
}
