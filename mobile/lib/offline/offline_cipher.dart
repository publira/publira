import 'dart:convert';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:publira/crypto/xor_key_stream.dart';

/// Domain separator prefixed to the key input, keeping a saved file's key
/// apart from the one image-server derives for the same device. The trailing
/// NUL is part of the string, not a terminator.
const _offlineDomain = 'publira:offline:xor-hmac-sha256:v1\x00';
const _authenticationDomain =
    'publira:offline:authentication:hmac-sha256:v1\x00';

/// Bytes of the nonce a sealed file carries in front of its ciphertext.
const offlineNonceLength = 16;

/// Bytes of HMAC-SHA256 authentication tag appended to every sealed file.
const offlineTagLength = 32;

final _secureRandom = Random.secure();

/// Encrypts [plaintext] for the file [label] names inside the library.
///
/// The stream is the [applyXorKeyStream] one `lib/api/image_cipher.dart`
/// speaks for delivered pages, under a domain separator of its own and a key
/// derived per file from [deviceKey], [label], and the nonce.
///
/// The result is a fresh random nonce, the ciphertext, and an authentication
/// tag over the label, nonce, and ciphertext. The tag rejects edits before
/// callers parse an index or decode a page.
///
/// [deviceKey] is the random key this install holds in the platform credential
/// store. Like the delivery stream, this protects what is written to the
/// device rather than anything the reader is not entitled to: whoever may open
/// the episode necessarily holds the key that recovers it.
Uint8List sealOfflineBytes({
  required Uint8List plaintext,
  required List<int> deviceKey,
  required String label,
  Random? random,
}) {
  final nonce = _nonce(random ?? _secureRandom);
  final ciphertext = applyXorKeyStream(
    bytes: plaintext,
    key: _fileKey(deviceKey, label, nonce),
  );
  final tag = _authenticationTag(deviceKey, label, nonce, ciphertext);
  final sealed = Uint8List(nonce.length + ciphertext.length + tag.length);
  sealed.setRange(0, nonce.length, nonce);
  sealed.setRange(nonce.length, nonce.length + ciphertext.length, ciphertext);
  sealed.setRange(nonce.length + ciphertext.length, sealed.length, tag);
  return sealed;
}

/// Reads back what [sealOfflineBytes] wrote, or `null` when its tag does not
/// verify or it is too short to carry a nonce and tag.
Uint8List? openOfflineBytes({
  required Uint8List sealed,
  required List<int> deviceKey,
  required String label,
}) {
  if (sealed.length < offlineNonceLength + offlineTagLength) {
    return null;
  }
  final nonce = Uint8List.sublistView(sealed, 0, offlineNonceLength);
  final ciphertext = Uint8List.sublistView(
    sealed,
    offlineNonceLength,
    sealed.length - offlineTagLength,
  );
  final tag = Uint8List.sublistView(sealed, sealed.length - offlineTagLength);
  if (!_constantTimeEquals(
    tag,
    _authenticationTag(deviceKey, label, nonce, ciphertext),
  )) {
    return null;
  }
  return applyXorKeyStream(
    bytes: ciphertext,
    key: _fileKey(deviceKey, label, nonce),
  );
}

/// Authenticates or opens a file on a worker isolate on native platforms.
Future<Uint8List> sealOfflineBytesInBackground({
  required Uint8List plaintext,
  required List<int> deviceKey,
  required String label,
}) => compute(_sealOfflineBytesMessage, {
  'plaintext': plaintext,
  'deviceKey': deviceKey,
  'label': label,
});

Uint8List _sealOfflineBytesMessage(Map<String, Object> message) =>
    sealOfflineBytes(
      plaintext: message['plaintext']! as Uint8List,
      deviceKey: message['deviceKey']! as List<int>,
      label: message['label']! as String,
    );

Future<Uint8List?> openOfflineBytesInBackground({
  required Uint8List sealed,
  required List<int> deviceKey,
  required String label,
}) => compute(_openOfflineBytesMessage, {
  'sealed': sealed,
  'deviceKey': deviceKey,
  'label': label,
});

Uint8List? _openOfflineBytesMessage(Map<String, Object> message) =>
    openOfflineBytes(
      sealed: message['sealed']! as Uint8List,
      deviceKey: message['deviceKey']! as List<int>,
      label: message['label']! as String,
    );

List<int> _fileKey(List<int> deviceKey, String label, Uint8List nonce) {
  if (deviceKey.isEmpty || label.isEmpty) {
    throw ArgumentError('offline encryption needs a device key and a label');
  }
  return Hmac(sha256, deviceKey).convert([
    ...utf8.encode(_offlineDomain),
    ...utf8.encode(label),
    0,
    ...nonce,
  ]).bytes;
}

List<int> _authenticationTag(
  List<int> deviceKey,
  String label,
  Uint8List nonce,
  Uint8List ciphertext,
) {
  if (deviceKey.isEmpty || label.isEmpty) {
    throw ArgumentError('offline encryption needs a device key and a label');
  }
  final key = Hmac(sha256, deviceKey).convert([
    ...utf8.encode(_authenticationDomain),
    ...utf8.encode(label),
    0,
    ...nonce,
  ]).bytes;
  return Hmac(sha256, key).convert([
    ...utf8.encode(_authenticationDomain),
    ...utf8.encode(label),
    0,
    ...nonce,
    ...ciphertext,
  ]).bytes;
}

bool _constantTimeEquals(List<int> left, List<int> right) {
  if (left.length != right.length) {
    return false;
  }
  var difference = 0;
  for (var index = 0; index < left.length; index++) {
    difference |= left[index] ^ right[index];
  }
  return difference == 0;
}

Uint8List _nonce(Random random) => Uint8List.fromList(
  List<int>.generate(offlineNonceLength, (_) => random.nextInt(256)),
);
