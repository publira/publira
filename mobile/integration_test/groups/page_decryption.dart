import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/image_cipher.dart';
import 'package:publira/crypto/aes_ctr.dart';

import '../../test/support/page_encryption.dart';

/// The AES of the device, which the pages of every other group here are
/// decrypted with.
void pageDecryption() {
  group('decrypting a page with the AES of the device', () {
    final keyId = pageEncryption['keyId']!;
    final subject = pageEncryption['subject']!;
    final token = pageEncryption['token']!;

    testWidgets('gives the body and the puzzle of the contract', (_) async {
      expect(
        await decryptAesImageBytes(
          ciphertext: _hex(pageEncryption['encryptedBody']!),
          keyId: keyId,
          subject: subject,
          token: token,
        ),
        _hex(pageEncryption['body']!),
      );
      expect(
        await decryptAesImagePuzzle(
          header: pageEncryption['encryptedPuzzle']!,
          keyId: keyId,
          subject: subject,
          token: token,
        ),
        pageEncryption['puzzle'],
      );
    });

    testWidgets('increments the counter block whole', (_) async {
      final key = Uint8List.fromList(List.generate(32, (index) => index));
      final bytes = Uint8List(100);
      for (final filled in [4, 8, 16]) {
        final counter = Uint8List(16)..fillRange(16 - filled, 16, 0xff);

        expect(
          await applyAesCtr(bytes: bytes, key: key, counter: counter),
          aesCtr(bytes: bytes, key: key, counter: counter),
          reason: 'a counter that ends in $filled bytes of 0xff',
        );
      }
    });

    testWidgets('throws what the client takes for a failed page', (_) async {
      await expectLater(
        applyAesCtr(
          bytes: Uint8List(1),
          key: Uint8List(32),
          counter: Uint8List(3),
        ),
        throwsA(isA<PlatformException>()),
      );
    });
  }, skip: !hasNativeAesCtr);
}

Uint8List _hex(String hex) => Uint8List.fromList([
  for (var at = 0; at < hex.length; at += 2)
    int.parse(hex.substring(at, at + 2), radix: 16),
]);
