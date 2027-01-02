import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

const _channel = MethodChannel('dev.publira.app/aes_ctr');

/// Whether the app is built for a platform whose own AES [applyAesCtr] runs.
bool get hasNativeAesCtr =>
    !kIsWeb &&
    (defaultTargetPlatform == TargetPlatform.android ||
        defaultTargetPlatform == TargetPlatform.iOS);

/// Encrypts [bytes] with AES-256 in CTR mode, or decrypts bytes encrypted with
/// it, which is the same call.
///
/// [key] is 32 bytes. [counter] is the initial counter block of 16 bytes, which
/// is incremented whole as one big-endian number. The app's own `android/` and
/// `ios/` sources hand both to the AES of the platform, off its main thread.
///
/// Throws a [PlatformException] when the platform refuses, and a
/// [MissingPluginException] where [hasNativeAesCtr] is false.
Future<Uint8List> applyAesCtr({
  required Uint8List bytes,
  required Uint8List key,
  required Uint8List counter,
}) async => (await _channel.invokeMethod<Uint8List>('apply', {
  'bytes': bytes,
  'key': key,
  'counter': counter,
}))!;
