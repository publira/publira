import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// The platform credential store every secret the app keeps is written to:
/// the session, the sign-in device, the key the offline pages are sealed
/// under, and the push registration. One value, so the stores cannot drift
/// apart in how they keep what they hold.
///
/// Each of those names this install, so on iOS an entry is readable only on
/// the device that wrote it (`unlocked_this_device`) and an encrypted backup
/// restored onto another device does not carry it there. The access window
/// stays the plugin's default, while the device is unlocked, because nothing
/// reads these entries in the background. An entry an earlier release wrote
/// under the default class is still read, and takes this one the next time it
/// is written.
///
/// On Android the Keystore key that opens the entries never leaves the
/// device, and the manifest keeps the file holding their ciphertext out of
/// backups and device transfers.
const credentialStorage = FlutterSecureStorage(
  iOptions: IOSOptions(
    accessibility: KeychainAccessibility.unlocked_this_device,
  ),
);
