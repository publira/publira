/// @docImport 'package:publira/crypto/aes_ctr.dart';
library;

import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pointycastle/export.dart' as pointycastle;

/// A page encrypted with `aes-256-ctr-v1`, as
/// `server/internal/imageserver/testdata/page-encryption.json` has it. A test on
/// a device reads it from here, since the repository is not on the device;
/// `test/image_cipher_test.dart` holds it to the file.
const pageEncryption = {
  'algorithm': 'aes-256-ctr-v1',
  'token':
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJyZWFkZXItMSJ9'
      '.c2lnbmF0dXJl',
  'subject': 'reader-1',
  'keyId': 'rendition-1',
  'body':
      '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
      '2021222324252627',
  'encryptedBody':
      '42826bbf7b2c0babe2ddcbf8d132ef5438a19bb8660e2c2b3cfa39e364c13d8a'
      'd3bc951e75660460',
  'puzzle': 'v1;w=10;h=12;tile=16;bleed=8;columns=1;slots=0',
  'encryptedPuzzle':
      'GwcUG2KIebMJmbRQlrvgJSoGfsZNALT-d2r8YUnk9DltTxPZISv6WhIy4x33lg',
};

/// AES-256 in CTR mode in Dart, which shares nothing with what [applyAesCtr]
/// runs.
Uint8List aesCtr({
  required Uint8List bytes,
  required Uint8List key,
  required Uint8List counter,
}) {
  final cipher = pointycastle.CTRStreamCipher(pointycastle.AESEngine())
    ..init(
      true,
      pointycastle.ParametersWithIV(pointycastle.KeyParameter(key), counter),
    );
  return cipher.process(bytes);
}

/// [bytes] as image-server answers them to a request with `aes=1`.
Uint8List encryptAesPage({
  required Uint8List bytes,
  required String keyId,
  required String subject,
  required String token,
}) => _encrypt('image', bytes, keyId: keyId, subject: subject, token: token);

/// [layout] as image-server sends it beside an atlas of [encryptAesPage].
String encryptAesPuzzle({
  required String layout,
  required String keyId,
  required String subject,
  required String token,
}) => base64Url
    .encode(
      _encrypt(
        'image-puzzle',
        ascii.encode(layout),
        keyId: keyId,
        subject: subject,
        token: token,
      ),
    )
    .replaceAll('=', '');

Uint8List _encrypt(
  String part,
  Uint8List bytes, {
  required String keyId,
  required String subject,
  required String token,
}) {
  Uint8List derive(String domain) => Uint8List.fromList(
    Hmac(sha256, utf8.encode(token))
        .convert(utf8.encode('$domain:aes-256-ctr:v1\x00$subject\x00$keyId'))
        .bytes,
  );
  return aesCtr(
    bytes: bytes,
    key: derive('publira:$part'),
    counter: derive('publira:$part-counter').sublist(0, 16),
  );
}

const _channel = MethodChannel('dev.publira.app/aes_ctr');

/// Answers [applyAesCtr] for the rest of the test, where no platform is there to,
/// with [answer] or else with [aesCtr].
void standInForNativeAesCtr({Uint8List? Function(MethodCall call)? answer}) {
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        ..setMockMethodCallHandler(
          _channel,
          (call) async => answer != null
              ? answer(call)
              : aesCtr(
                  bytes: call.arguments['bytes'] as Uint8List,
                  key: call.arguments['key'] as Uint8List,
                  counter: call.arguments['counter'] as Uint8List,
                ),
        );
  addTearDown(() => messenger.setMockMethodCallHandler(_channel, null));
}
