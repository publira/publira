import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/session_store.dart';
import 'package:publira/config.dart';

import 'support/fake_auth.dart';
import 'support/fake_credential_storage.dart';

void main() {
  const entry = 'publira.auth.session';
  const config = AppConfig(
    baseUrl: AppConfig.defaultBaseUrl,
    tenantHost: AppConfig.defaultTenantHost,
  );

  test('a build given no session token keeps its session in the credential '
      'store', () {
    expect(sessionStoreFor(config), isA<SecureSessionStore>());
  });

  test('a build given an empty session token starts signed out without '
      'reading the credential store', () async {
    final store = sessionStoreFor(
      const AppConfig(
        baseUrl: AppConfig.defaultBaseUrl,
        tenantHost: AppConfig.defaultTenantHost,
        sessionToken: '',
      ),
    );

    expect(store, isA<MemorySessionStore>());
    expect(await store.read(), isNull);
  });

  test('a build given a session token starts signed in as the reader GetMe '
      'names', () async {
    final repository = FakeAuthRepository();
    final controller = AuthController(
      repository: repository,
      store: sessionStoreFor(
        const AppConfig(
          baseUrl: AppConfig.defaultBaseUrl,
          tenantHost: AppConfig.defaultTenantHost,
          sessionToken: 'given-token',
        ),
      ),
    );

    await controller.restore();

    expect(controller.isSignedIn, isTrue);
    expect(controller.accessToken, 'given-token');
    expect(controller.session?.userPublicId, fakeSession.userPublicId);
    expect(controller.session?.userName, fakeSession.userName);
    expect(repository.refreshCount, 1);
  });

  test('a session held in memory is gone once the reader signs out', () async {
    final store = sessionStoreFor(
      const AppConfig(
        baseUrl: AppConfig.defaultBaseUrl,
        tenantHost: AppConfig.defaultTenantHost,
        sessionToken: 'given-token',
      ),
    );
    final controller = AuthController(
      repository: FakeAuthRepository(),
      store: store,
    );
    await controller.restore();

    await controller.signOut();

    expect(await store.read(), isNull);
  });

  test('a written session reads back whole', () async {
    final storage = FakeCredentialStorage();
    final session = AuthSession(
      accessToken: 'access-token',
      userPublicId: 'reader',
      userName: 'Reader',
      userIconUrl: Uri.parse('https://images.example.com/icon'),
      userIconPresetId: 'preset',
      expiresAt: DateTime.utc(2100),
    );

    await SecureSessionStore(storage: storage).write(session);
    final restored = await SecureSessionStore(storage: storage).read();

    expect(restored?.toJson(), session.toJson());
    expect(storage.deletes, 0);
  });

  test('no entry and an empty one read as signed out', () async {
    for (final entries in [
      <String, String>{},
      {entry: ''},
    ]) {
      final storage = FakeCredentialStorage(entries: entries);

      expect(await SecureSessionStore(storage: storage).read(), isNull);
      expect(storage.deletes, 0);
    }
  });

  final unusable = <String, ({String stored, Exception? readError})>{
    'an entry the platform cannot decrypt': (
      stored: '{"accessToken":"access-token"}',
      readError: PlatformException(code: 'decryption failed'),
    ),
    'an entry that is not JSON': (stored: '{', readError: null),
    'a session without a token': (
      stored: '{"accessToken":""}',
      readError: null,
    ),
  };
  for (final MapEntry(key: name, value: (:stored, :readError))
      in unusable.entries) {
    test('$name is deleted and reads as signed out', () async {
      final storage = FakeCredentialStorage(
        entries: {entry: stored},
        readError: readError,
      );

      expect(await SecureSessionStore(storage: storage).read(), isNull);
      expect(storage.entries, isEmpty);
    });

    test('$name reads as signed out when the platform refuses to delete '
        'it', () async {
      final storage = FakeCredentialStorage(
        entries: {entry: stored},
        readError: readError,
        deleteError: PlatformException(code: 'delete refused'),
      );

      expect(await SecureSessionStore(storage: storage).read(), isNull);
      expect(storage.deletes, 1);
    });
  }
}
