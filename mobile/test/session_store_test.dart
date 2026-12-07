import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/session_store.dart';
import 'package:publira/config.dart';

import 'support/fake_auth.dart';

void main() {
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

  test('an entry the platform can neither read nor delete reads as signed '
      'out', () async {
    final storage = _RefusingStorage(
      readError: PlatformException(code: 'decryption failed'),
    );

    expect(await SecureSessionStore(storage: storage).read(), isNull);
    expect(storage.deletes, 1);
  });

  test('an unreadable entry the platform cannot delete reads as signed '
      'out', () async {
    final storage = _RefusingStorage(stored: 'not json');

    expect(await SecureSessionStore(storage: storage).read(), isNull);
    expect(storage.deletes, 1);
  });
}

/// [FlutterSecureStorage] whose deletes the platform refuses.
class _RefusingStorage extends Fake implements FlutterSecureStorage {
  _RefusingStorage({this.stored, this.readError});

  final String? stored;
  final Object? readError;
  var deletes = 0;

  @override
  Future<String?> read({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    final error = readError;
    if (error != null) {
      throw error;
    }
    return stored;
  }

  @override
  Future<void> delete({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    deletes++;
    throw PlatformException(code: 'delete refused');
  }
}
