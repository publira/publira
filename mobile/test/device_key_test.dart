import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/offline/device_key.dart';

import 'support/fake_credential_storage.dart';

void main() {
  const entry = 'publira.offline.key';
  final storedKey = List<int>.generate(
    SecureDeviceKeyStore.keyLength,
    (index) => index,
  );

  test('a stored key reads back unchanged', () async {
    final storage = FakeCredentialStorage(
      entries: {entry: base64Encode(storedKey)},
    );

    expect(await SecureDeviceKeyStore(storage: storage).read(), storedKey);
    expect(storage.entries, {entry: base64Encode(storedKey)});
  });

  final unusable = <String, FakeCredentialStorage Function()>{
    'no entry': FakeCredentialStorage.new,
    'an empty entry': () => FakeCredentialStorage(entries: {entry: ''}),
    'an entry the platform cannot decrypt': () => FakeCredentialStorage(
      entries: {entry: base64Encode(storedKey)},
      readError: PlatformException(code: 'decryption failed'),
    ),
    'a key that is too short': () => FakeCredentialStorage(
      entries: {entry: base64Encode(storedKey.sublist(1))},
    ),
    'a key that is too long': () => FakeCredentialStorage(
      entries: {
        entry: base64Encode([...storedKey, 0]),
      },
    ),
    'an entry that is not base64': () =>
        FakeCredentialStorage(entries: {entry: 'not base64'}),
  };
  for (final MapEntry(key: name, value: storageOf) in unusable.entries) {
    test('$name is replaced by a new key that later launches read', () async {
      final storage = storageOf();

      final minted = await SecureDeviceKeyStore(storage: storage).read();

      expect(minted, hasLength(SecureDeviceKeyStore.keyLength));
      expect(minted, isNot(storedKey));
      expect(storage.entries, {entry: base64Encode(minted)});
      expect(await SecureDeviceKeyStore(storage: storage).read(), minted);
    });
  }
}
