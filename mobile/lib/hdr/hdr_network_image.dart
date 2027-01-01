import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:http/http.dart' as http;
import 'package:publira/pictures/encoded_image.dart';
import 'package:publira/pictures/picture_stream.dart';

/// The query field that asks image-server for the HDR rendition of an image,
/// where the image has one.
Uri hdrRenditionUrl(Uri url) => url.replace(
  queryParameters: {
    ...url.queryParametersAll,
    'hdr': ['1'],
  },
);

/// What a request with [hdrRenditionUrl] accepts. An HDR rendition is answered
/// to a request that names AVIF anywhere, and an SDR one is made in the format
/// named first, which Flutter has to decode.
const hdrRenditionAccept = 'image/webp,image/avif,image/*;q=0.8,*/*;q=0.5';

/// `NetworkImage` for an image that may have an HDR rendition, which it asks for.
///
/// A device that shows none keeps `NetworkImage`, so what it requests is not
/// touched by any of this.
@immutable
class HdrNetworkImage extends ImageProvider<HdrNetworkImage> {
  const HdrNetworkImage(
    this.url, {
    required this.headers,
    this.maxWidth,
    this.client,
  });

  final Uri url;
  final Map<String, String> headers;

  /// The width an HDR rendition is decoded to at most. An SDR one takes the
  /// width of the `ResizeImage` around this.
  final int? maxWidth;

  /// Transport only, so it stays out of [operator ==].
  final http.Client? client;

  static final _sharedClient = http.Client();

  @override
  Future<HdrNetworkImage> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture(this);

  @override
  ImageStreamCompleter loadImage(
    HdrNetworkImage key,
    ImageDecoderCallback decode,
  ) => PictureStreamCompleter(
    load: key._load,
    hdr: true,
    decode: decode,
    maxWidth: key.maxWidth,
    debugLabel: key.url.toString(),
  );

  Future<EncodedImage> _load({required bool hdr}) async {
    final response = await (client ?? _sharedClient).get(
      hdr ? hdrRenditionUrl(url) : url,
      headers: {...headers, if (hdr) 'accept': hdrRenditionAccept},
    );
    if (response.statusCode != 200 || response.bodyBytes.isEmpty) {
      throw NetworkImageLoadException(
        statusCode: response.statusCode,
        uri: url,
      );
    }
    return EncodedImage(response.bodyBytes);
  }

  @override
  bool operator ==(Object other) =>
      other is HdrNetworkImage &&
      other.url == url &&
      other.maxWidth == maxWidth &&
      mapEquals(other.headers, headers);

  @override
  int get hashCode => Object.hash(
    url,
    maxWidth,
    Object.hashAllUnordered(
      headers.entries.map((entry) => Object.hash(entry.key, entry.value)),
    ),
  );

  @override
  String toString() => 'HdrNetworkImage("$url")';
}
