import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/credential_storage.dart';
import 'package:publira/config.dart';

/// Where the app keeps the signed-in reader's session between launches.
abstract class SessionStore {
  /// The stored session, or `null` when there is none to restore.
  Future<AuthSession?> read();

  Future<void> write(AuthSession session);

  Future<void> clear();
}

/// Where a build given [config] keeps its session: the credential store, or
/// memory holding [AppConfig.sessionToken] when the build was given one.
SessionStore sessionStoreFor(AppConfig config) {
  final token = config.sessionToken;
  if (token == null) {
    return const SecureSessionStore();
  }
  return MemorySessionStore(
    // GetMe names the reader when the session is restored.
    session: token.isEmpty
        ? null
        : AuthSession(accessToken: token, userPublicId: '', userName: ''),
  );
}

/// [SessionStore] backed by the OS keychain / Keystore, through
/// `flutter_secure_storage`.
///
/// A session carries a bearer token, so it goes to the platform's own
/// credential store rather than to `shared_preferences`, which keeps what it
/// holds in plain text. `web-storefront` holds its own session in the
/// `@publira/web-session` JWE cookie; the app has no cookie jar, which is why
/// the token lives in the platform credential store instead.
class SecureSessionStore implements SessionStore {
  const SecureSessionStore({this.storage = credentialStorage});

  static const _key = 'publira.auth.session';

  final FlutterSecureStorage storage;

  @override
  Future<AuthSession?> read() async {
    String? raw;
    try {
      raw = await storage.read(key: _key);
    } on PlatformException {
      // A keystore entry the platform can no longer decrypt — after a device
      // restore, say — is unrecoverable, so drop it and read as signed out.
      await _forget();
      return null;
    }
    if (raw == null || raw.isEmpty) {
      return null;
    }
    AuthSession? session;
    try {
      session = AuthSession.fromJson(jsonDecode(raw));
    } on FormatException {
      session = null;
    }
    if (session == null) {
      await _forget();
    }
    return session;
  }

  /// [clear] for an entry [read] cannot use, which reads as signed out
  /// whether or not the platform lets it go: the launch that is reading has
  /// no one to report a second refusal to, and the next one reads the entry
  /// the same way again.
  Future<void> _forget() async {
    try {
      await clear();
    } on PlatformException {
      // Read as signed out all the same.
    }
  }

  @override
  Future<void> write(AuthSession session) =>
      storage.write(key: _key, value: jsonEncode(session.toJson()));

  @override
  Future<void> clear() => storage.delete(key: _key);
}

/// [SessionStore] that holds the session in memory only, for a build given
/// its session through `AppConfig.sessionToken`.
///
/// Nothing reaches the credential store, so the session the device kept is
/// neither read nor replaced, and every launch starts from the given token.
class MemorySessionStore implements SessionStore {
  MemorySessionStore({this._session});

  AuthSession? _session;

  @override
  Future<AuthSession?> read() async => _session;

  @override
  Future<void> write(AuthSession session) async => _session = session;

  @override
  Future<void> clear() async => _session = null;
}
