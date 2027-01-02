import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:publira/crypto/aes_ctr.dart';
import 'package:publira/crypto/xor_key_stream.dart';

/// What image-server encrypts a page with unless it is asked for
/// [aesImageEncryption], as it names it in `X-Publira-Image-Encryption`.
const xorImageEncryption = 'xor-hmac-sha256-v1';

/// What it encrypts a page with that is asked for with [aesPageUrl], which a
/// server of an earlier release answers with [xorImageEncryption] all the same.
const aesImageEncryption = 'aes-256-ctr-v1';

/// Response headers image-server sets on an encrypted rendition. The body then
/// arrives as `application/octet-stream`, so these carry everything needed to
/// turn it back into an image.
const imageEncryptionHeader = 'x-publira-image-encryption';
const imageContentTypeHeader = 'x-publira-image-content-type';
const imageKeyIdHeader = 'x-publira-image-key-id';

/// Query parameter holding the AudienceMedia token
/// (`server/internal/auth`.`MediaTokenQueryParam`). On a body the reader is
/// entitled to it is issued for that reader; on a free one it is issued for
/// the episode and a 24-hour rotation window, so every reader of that episode
/// inside one window is handed the same token and the page still decodes
/// without a session. That token stops decoding after at most two days.
const mediaTokenQueryParam = 't';

/// The query field that asks image-server for [aesImageEncryption].
///
/// It goes on a URL as the request is sent, and never on the one a page is
/// saved under (`episodePageAddress`), which keeps every field it does not know.
Uri aesPageUrl(Uri url) => url.replace(
  queryParameters: {
    ...url.queryParametersAll,
    'aes': ['1'],
  },
);

/// Domain separator the server prefixes to the key input. The trailing NUL is
/// part of the string, not a terminator.
const _encryptionDomain = 'publira:image:xor-hmac-sha256:v1\x00';

/// The same for the layout of an atlas, whose text is easy to guess: under the
/// key of the image it would give away the stream over the start of the image.
const _puzzleEncryptionDomain = 'publira:image-puzzle:xor-hmac-sha256:v1\x00';

/// The same for [aesImageEncryption], which derives a key and a counter for each.
const _aesKeyDomain = 'publira:image:aes-256-ctr:v1\x00';
const _aesCounterDomain = 'publira:image-counter:aes-256-ctr:v1\x00';
const _aesPuzzleKeyDomain = 'publira:image-puzzle:aes-256-ctr:v1\x00';
const _aesPuzzleCounterDomain =
    'publira:image-puzzle-counter:aes-256-ctr:v1\x00';

/// Reverses image-server's [xorImageEncryption] stream.
///
/// The content key is derived from a JWT the reader already holds — the
/// credential the request was authorized with, or, for a free body, the media
/// token on its image URL — so the server never sends a key. This is
/// delivery-layer obfuscation rather than DRM: whoever may read the page
/// necessarily holds the material that recovers its pixels.
///
/// [keyId] is the server's cache key for the rendition, taken from
/// `X-Publira-Image-Key-Id`; [subject] is the `sub` claim of [token].
Uint8List decryptImageBytes({
  required Uint8List ciphertext,
  required String keyId,
  required String subject,
  required String token,
}) => applyXorKeyStream(
  bytes: ciphertext,
  key: _deriveKey(
    _encryptionDomain,
    keyId: keyId,
    subject: subject,
    token: token,
  ),
);

/// Reverses the encryption of `X-Publira-Image-Puzzle`, whose value [header] is
/// on an atlas encrypted with [xorImageEncryption], with the material
/// [decryptImageBytes] takes for the atlas itself.
///
/// Throws a [FormatException] for a [header] that is not base64url. With the
/// wrong material the result is text that is no layout.
String decryptImagePuzzle({
  required String header,
  required String keyId,
  required String subject,
  required String token,
}) => String.fromCharCodes(
  applyXorKeyStream(
    bytes: _puzzleCiphertext(header),
    key: _deriveKey(
      _puzzleEncryptionDomain,
      keyId: keyId,
      subject: subject,
      token: token,
    ),
  ),
);

/// [decryptImageBytes] for a page encrypted with [aesImageEncryption].
///
/// Throws what [applyAesCtr] throws where the platform does not decrypt it.
Future<Uint8List> decryptAesImageBytes({
  required Uint8List ciphertext,
  required String keyId,
  required String subject,
  required String token,
}) => _applyImageAes(
  _aesKeyDomain,
  _aesCounterDomain,
  bytes: ciphertext,
  keyId: keyId,
  subject: subject,
  token: token,
);

/// [decryptImagePuzzle] for an atlas encrypted with [aesImageEncryption].
///
/// Throws what [applyAesCtr] throws where the platform does not decrypt it.
Future<String> decryptAesImagePuzzle({
  required String header,
  required String keyId,
  required String subject,
  required String token,
}) async => String.fromCharCodes(
  await _applyImageAes(
    _aesPuzzleKeyDomain,
    _aesPuzzleCounterDomain,
    bytes: _puzzleCiphertext(header),
    keyId: keyId,
    subject: subject,
    token: token,
  ),
);

Future<Uint8List> _applyImageAes(
  String keyDomain,
  String counterDomain, {
  required Uint8List bytes,
  required String keyId,
  required String subject,
  required String token,
}) {
  Uint8List derive(String domain) => Uint8List.fromList(
    _deriveKey(domain, keyId: keyId, subject: subject, token: token),
  );
  return applyAesCtr(
    bytes: bytes,
    key: derive(keyDomain),
    // A block of AES, which is the first half of what is derived.
    counter: derive(counterDomain).sublist(0, 16),
  );
}

Uint8List _puzzleCiphertext(String header) =>
    _decodeBase64Url(header) ??
    (throw FormatException(
      'an encrypted puzzle that is not base64url',
      header,
    ));

List<int> _deriveKey(
  String domain, {
  required String keyId,
  required String subject,
  required String token,
}) {
  if (keyId.isEmpty || subject.isEmpty || token.isEmpty) {
    throw ArgumentError('image decryption needs a token, a subject, and a key');
  }
  return Hmac(sha256, utf8.encode(token)).convert([
    ...utf8.encode(domain),
    ...utf8.encode(subject),
    0,
    ...utf8.encode(keyId),
  ]).bytes;
}

/// Runs [decryptImageBytes] away from the UI isolate on native platforms.
Future<Uint8List> decryptImageBytesInBackground({
  required Uint8List ciphertext,
  required String keyId,
  required String subject,
  required String token,
}) => compute(_decryptImageBytesMessage, {
  'ciphertext': ciphertext,
  'keyId': keyId,
  'subject': subject,
  'token': token,
});

Uint8List _decryptImageBytesMessage(Map<String, Object> message) =>
    decryptImageBytes(
      ciphertext: message['ciphertext']! as Uint8List,
      keyId: message['keyId']! as String,
      subject: message['subject']! as String,
      token: message['token']! as String,
    );

/// Reads the `sub` claim out of [token] without verifying its signature.
///
/// Only image-server verifies the token; the app already holds it and needs
/// nothing from it but the subject the server derived the key from. Returns
/// `null` for anything that is not a JWT carrying a non-empty `sub`.
String? subjectFromJwt(String token) {
  final parts = token.split('.');
  if (parts.length < 2) {
    return null;
  }
  final payload = _decodeBase64Url(parts[1]);
  if (payload == null) {
    return null;
  }
  try {
    final Object? claims = jsonDecode(utf8.decode(payload));
    if (claims is Map) {
      final Object? subject = claims['sub'];
      if (subject is String && subject.isNotEmpty) {
        return subject;
      }
    }
  } on FormatException {
    return null;
  }
  return null;
}

Uint8List? _decodeBase64Url(String value) {
  final padding = (4 - value.length % 4) % 4;
  try {
    return base64Url.decode(value.padRight(value.length + padding, '='));
  } on FormatException {
    return null;
  }
}
