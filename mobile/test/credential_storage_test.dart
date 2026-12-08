import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/login_device_store.dart';
import 'package:publira/auth/session_store.dart';
import 'package:publira/auth/credential_storage.dart';
import 'package:publira/offline/device_key.dart';
import 'package:publira/push/push_device_store.dart';

void main() {
  test('every secret the app keeps goes to the one credential store', () {
    expect(const SecureSessionStore().storage, same(credentialStorage));
    expect(const SecureLoginDeviceStore().storage, same(credentialStorage));
    expect(const SecureDeviceKeyStore().storage, same(credentialStorage));
    expect(const SecurePushDeviceStore().storage, same(credentialStorage));
  });

  test('an iOS keychain entry stays on the device that wrote it', () {
    expect(
      credentialStorage.iOptions.accessibility,
      KeychainAccessibility.unlocked_this_device,
    );
  });
}
