import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/image_cipher.dart';

import 'support/jwt_fixture.dart';
import 'support/page_encryption.dart';

/// Material of the known-answer vector below. It was produced by
/// `imageCipher` in `server/internal/imageserver`, so this file checks the two
/// implementations against each other rather than against themselves.
const _token = 'header.payload.signature';
const _subject = 'USRPUBLIC0001';
const _keyId = 'cache-key-0001';
const _plaintextHex =
    '7075626c69726120656e6372797074656420696d61676520746573742076656374'
    '6f7220000102feff20616e642061207461696c2070617374206f6e6520626c6f636b';
const _ciphertextHex =
    '282fcdcc595d1057c39ea73aae975637e2a6b2a026d1ee78c122c952fe3312167'
    '77f7d7c45c0b464e07018de6752464c70354c5551a1f829162d459031f0197730a63a';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('decryptImageBytes reverses the stream image-server produced', () {
    expect(
      decryptImageBytes(
        ciphertext: hexBytes(_ciphertextHex),
        keyId: _keyId,
        subject: _subject,
        token: _token,
      ),
      hexBytes(_plaintextHex),
    );
  });

  test('decryptImageBytes covers a body longer than one 32-byte block', () {
    // The vector runs 67 bytes, so a stream that stopped after its first block
    // would leave the tail unchanged.
    expect(hexBytes(_ciphertextHex).length, greaterThan(32));
    expect(
      decryptImageBytes(
        ciphertext: hexBytes(_ciphertextHex),
        keyId: _keyId,
        subject: _subject,
        token: _token,
      ).sublist(32),
      hexBytes(_plaintextHex).sublist(32),
    );
  });

  test('decryptImageBytes derives a different key per credential', () {
    for (final wrong in [
      decryptImageBytes(
        ciphertext: hexBytes(_ciphertextHex),
        keyId: _keyId,
        subject: _subject,
        token: 'header.payload.other',
      ),
      decryptImageBytes(
        ciphertext: hexBytes(_ciphertextHex),
        keyId: _keyId,
        subject: 'USRPUBLIC0002',
        token: _token,
      ),
      decryptImageBytes(
        ciphertext: hexBytes(_ciphertextHex),
        keyId: 'cache-key-0002',
        subject: _subject,
        token: _token,
      ),
    ]) {
      expect(wrong, isNot(hexBytes(_plaintextHex)));
    }
  });

  test('decryptImageBytes rejects incomplete key material', () {
    expect(
      () => decryptImageBytes(
        ciphertext: hexBytes(_ciphertextHex),
        keyId: '',
        subject: _subject,
        token: _token,
      ),
      throwsArgumentError,
    );
  });

  group('decryptImagePuzzle', () {
    final contract =
        jsonDecode(
              File(
                '../crates/image-codec/fixtures/puzzle/contract.json',
              ).readAsStringSync(),
            )
            as Map<String, dynamic>;
    final encrypted = contract['encrypted'] as List;

    for (final fixture in encrypted) {
      test('reads the layout of ${fixture['name']}', () {
        final token = fixture['token'] as String;
        final layout = (contract['layouts'] as List).singleWhere(
          (layout) => layout['name'] == fixture['layout'],
        );

        expect(subjectFromJwt(token), fixture['subject']);
        expect(
          decryptImagePuzzle(
            header: fixture['header'] as String,
            keyId: fixture['keyId'] as String,
            subject: fixture['subject'] as String,
            token: token,
          ),
          layout['header'],
        );
      });
    }

    test('refuses a header that is not base64url', () {
      expect(
        () => decryptImagePuzzle(
          header: 'v1;w=150;h=97',
          keyId: _keyId,
          subject: _subject,
          token: _token,
        ),
        throwsFormatException,
      );
    });
  });

  group('a page encrypted with $aesImageEncryption', () {
    final fixture =
        jsonDecode(
              File(
                '../server/internal/imageserver/testdata/page-encryption.json',
              ).readAsStringSync(),
            )
            as Map<String, dynamic>;
    final keyId = fixture['keyId'] as String;
    final subject = fixture['subject'] as String;
    final token = fixture['token'] as String;

    test('is the one a test on a device reads', () {
      expect(pageEncryption, fixture);
      expect(fixture['algorithm'], aesImageEncryption);
      expect(subjectFromJwt(token), subject);
    });

    test('decrypts to its body', () async {
      standInForNativeAesCtr();

      expect(
        await decryptAesImageBytes(
          ciphertext: hexBytes(fixture['encryptedBody'] as String),
          keyId: keyId,
          subject: subject,
          token: token,
        ),
        hexBytes(fixture['body'] as String),
      );
    });

    test('decrypts to its puzzle', () async {
      standInForNativeAesCtr();

      expect(
        await decryptAesImagePuzzle(
          header: fixture['encryptedPuzzle'] as String,
          keyId: keyId,
          subject: subject,
          token: token,
        ),
        fixture['puzzle'],
      );
    });

    test('is what the tests encrypt theirs as', () {
      expect(
        encryptAesPage(
          bytes: hexBytes(fixture['body'] as String),
          keyId: keyId,
          subject: subject,
          token: token,
        ),
        hexBytes(fixture['encryptedBody'] as String),
      );
      expect(
        encryptAesPuzzle(
          layout: fixture['puzzle'] as String,
          keyId: keyId,
          subject: subject,
          token: token,
        ),
        fixture['encryptedPuzzle'],
      );
    });

    test('refuses a puzzle that is not base64url', () async {
      await expectLater(
        decryptAesImagePuzzle(
          header: fixture['puzzle'] as String,
          keyId: keyId,
          subject: subject,
          token: token,
        ),
        throwsFormatException,
      );
    });
  });

  test('aesPageUrl keeps the query of the page', () {
    final url = aesPageUrl(
      Uri.parse('http://images.test/PAGE?w=800&t=a.b-c_d'),
    );

    expect(url.queryParameters, {'w': '800', 't': 'a.b-c_d', 'aes': '1'});
  });

  test('subjectFromJwt reads the sub claim without verifying the token', () {
    expect(subjectFromJwt(jwtWithSubject('USRPUBLIC0001')), 'USRPUBLIC0001');
  });

  test('subjectFromJwt returns null for a token it cannot read', () {
    expect(subjectFromJwt(''), isNull);
    expect(subjectFromJwt('not-a-jwt'), isNull);
    expect(subjectFromJwt('header.@@@.signature'), isNull);
    expect(subjectFromJwt(jwtWithSubject('')), isNull);
  });
}

Uint8List hexBytes(String hex) {
  final bytes = Uint8List(hex.length ~/ 2);
  for (var i = 0; i < bytes.length; i++) {
    bytes[i] = int.parse(hex.substring(i * 2, i * 2 + 2), radix: 16);
  }
  return bytes;
}
