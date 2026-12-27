/// @docImport 'package:publira/config.dart';
library;

import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:publira/auth/credential_storage.dart';
import 'package:publira/push/push_repository.dart';

/// Where the app remembers the value this device is registered on the server
/// under, and what kind of value it is.
///
/// The stored token is the switch: a token here means this device is
/// registered and the account screen shows notifications as on, and clearing
/// it is what turning them off means. Keeping the token rather than a boolean
/// also gives sign-out the value it has to unregister, which the messaging
/// service can no longer be asked for once it has been replaced, and keeping
/// its type lets a sign-in register it again as what it is when the device
/// cannot answer with the one it holds now.
///
/// Beside it the store keeps the registrations this install stopped claiming
/// without the server having heard of them, so the next reader to sign in on
/// the device can take them back.
abstract class PushDeviceStore {
  Future<PushToken?> read();

  Future<void> write(PushToken token);

  Future<void> clear();

  /// The registrations the server may still hold under a reader who is no
  /// longer signed in here, empty when none was left behind.
  Future<List<PushToken>> readStranded();

  /// Replaces the registrations remembered as left behind with [tokens],
  /// forgetting them all for an empty list.
  Future<void> writeStranded(List<PushToken> tokens);
}

/// [PushDeviceStore] backed by the OS keychain / Keystore, which is where the
/// app's other device-scoped secret — the session — already lives.
///
/// The token and its type are written together as one entry, so a write that
/// fails halfway cannot pair a value with the wrong type. Releases before the
/// move to installation IDs stored a bare registration token under a key of
/// its own, which is read as one while nothing has been written over it.
///
/// The registration is kept with no tenant host, as [AppConfig.tenantHost]
/// explains.
class SecurePushDeviceStore implements PushDeviceStore {
  const SecurePushDeviceStore({this.storage = credentialStorage});

  static const _key = 'publira.push.device';
  static const _registrationTokenKey = 'publira.push.device_token';
  static const _strandedKey = 'publira.push.stranded';

  final FlutterSecureStorage storage;

  @override
  Future<PushToken?> read() async {
    String? raw;
    String? registrationToken;
    try {
      raw = await storage.read(key: _key);
      if (raw == null) {
        registrationToken = await storage.read(key: _registrationTokenKey);
      }
    } on PlatformException {
      // An entry the platform can no longer decrypt is unrecoverable. Reading
      // as "not registered" leaves the switch off, which the reader can turn
      // back on; the row the server still holds dies at the next send, because
      // this install's token was replaced along with the keystore.
      await clear();
      return null;
    }
    if (raw != null) {
      final token = _decode(raw);
      if (token == null) {
        // Nothing this release wrote, so nothing it can register again.
        await clear();
      }
      return token;
    }
    if (registrationToken == null || registrationToken.isEmpty) {
      return null;
    }
    return PushToken(
      value: registrationToken,
      type: PushTokenType.registrationToken,
    );
  }

  @override
  Future<void> write(PushToken token) async {
    await storage.write(key: _key, value: _encode(token));
    try {
      await storage.delete(key: _registrationTokenKey);
    } on PlatformException {
      // The entry written above is read first, so the one left behind is
      // never read again.
    }
  }

  @override
  Future<void> clear() async {
    await storage.delete(key: _key);
    await storage.delete(key: _registrationTokenKey);
  }

  @override
  Future<List<PushToken>> readStranded() async {
    String? raw;
    try {
      raw = await storage.read(key: _strandedKey);
    } on PlatformException {
      // As for the token above: what cannot be decrypted names an install
      // whose keystore, and with it its token, was replaced.
      await storage.delete(key: _strandedKey);
      return const [];
    }
    if (raw == null) {
      return const [];
    }
    Object? decoded;
    try {
      decoded = jsonDecode(raw);
    } on FormatException {
      decoded = null;
    }
    if (decoded is! List<Object?>) {
      await storage.delete(key: _strandedKey);
      return const [];
    }
    return [for (final entry in decoded) ?_fromJson(entry)];
  }

  @override
  Future<void> writeStranded(List<PushToken> tokens) async {
    if (tokens.isEmpty) {
      await storage.delete(key: _strandedKey);
      return;
    }
    await storage.write(
      key: _strandedKey,
      value: jsonEncode([for (final token in tokens) _toJson(token)]),
    );
  }

  static String _encode(PushToken token) => jsonEncode(_toJson(token));

  static Map<String, String> _toJson(PushToken token) => {
    'token': token.value,
    'type': token.type.name,
  };

  static PushToken? _decode(String raw) {
    Object? decoded;
    try {
      decoded = jsonDecode(raw);
    } on FormatException {
      return null;
    }
    return _fromJson(decoded);
  }

  static PushToken? _fromJson(Object? decoded) {
    if (decoded case {
      'token': final String value,
      'type': final String name,
    } when value.isNotEmpty) {
      final type = PushTokenType.values.asNameMap()[name];
      return type == null ? null : PushToken(value: value, type: type);
    }
    return null;
  }
}
