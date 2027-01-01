import 'dart:convert';

import 'package:publira/api/image_cipher.dart';

/// [layout] as image-server sends it beside an encrypted atlas. The stream is its
/// own inverse, so this is [decryptImagePuzzle] the other way around;
/// `test/image_cipher_test.dart` holds that to the contract.
String encryptImagePuzzle({
  required String layout,
  required String keyId,
  required String subject,
  required String token,
}) => _base64Url(
  decryptImagePuzzle(
    header: _base64Url(layout),
    keyId: keyId,
    subject: subject,
    token: token,
  ),
);

String _base64Url(String bytes) =>
    base64Url.encode(latin1.encode(bytes)).replaceAll('=', '');
