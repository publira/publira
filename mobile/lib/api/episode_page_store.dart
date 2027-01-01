/// @docImport 'package:publira/api/episode_image_client.dart';
/// @docImport 'package:publira/pictures/encoded_image.dart';
library;

import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:publira/api/image_cipher.dart';

/// Body pages kept on the device, addressed by [episodePageKey].
///
/// [EpisodeImageClient] writes a page here as [EncodedImage.toStored] has it,
/// once it has turned it into decodable bytes, and reads it back when the
/// network cannot be reached. Neither call may throw: a device that cannot save
/// is a device that reads online, not one whose reader fails.
///
/// A page cannot be kept as it arrives: image-server derives its content key
/// from the JWT the request carried, and that token is gone in a day. What is
/// kept is what was decoded, under an address [episodePageAddress] strips the
/// media token from, so a free page saved under one rotation window still
/// opens under the next.
abstract class EpisodePageStore {
  /// The saved page, or `null` when this device holds none.
  Future<Uint8List?> readPage(String key);

  /// Keeps [bytes] under [key]. Empty [bytes] are not a page and are not
  /// kept.
  Future<void> writePage(String key, Uint8List bytes);
}

/// What an image URL has in its query while the tenant has its pages delivered
/// as shuffled tiles.
const imagePuzzleQueryParam = 'puzzle';

/// [url] with everything taken off it that does not say which page it is.
///
/// An image URL carries a media token in the query that is reissued while the
/// page behind it does not change: on every read for a body the reader is
/// entitled to, and once a rotation window for a free one. That token is both
/// the reason a saved page has to be named without it and a credential that
/// has no business being written to the device.
///
/// [imagePuzzleQueryParam] is dropped as well. It comes and goes with a setting
/// of the tenant, whichever way the page was delivered by then, and a saved page
/// says itself whether it is an atlas: a page saved before the change still opens
/// after it.
///
/// Any other query field the API puts on an image URL is part of which page is
/// being asked for, so it stays in the address and two pages that differ only
/// there keep their own saved copies.
Uri episodePageAddress(Uri url) {
  final addressed = <String, List<String>>{
    for (final entry in url.queryParametersAll.entries)
      if (entry.key != mediaTokenQueryParam &&
          entry.key != imagePuzzleQueryParam)
        entry.key: entry.value,
  };
  return Uri(
    scheme: url.scheme,
    host: url.host,
    port: url.hasPort ? url.port : null,
    path: url.path,
    queryParameters: addressed.isEmpty ? null : addressed,
  );
}

/// Stable name for the page [url] addresses, over [episodePageAddress] so a
/// page saved under one media token is found again under the next.
String episodePageKey(Uri url) =>
    sha256.convert(utf8.encode(episodePageAddress(url).toString())).toString();
