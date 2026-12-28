import 'dart:convert';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:publira/hdr/hdr_images.dart';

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

/// The frame of an image the platform draws: nothing, in place of the pixels
/// Flutter would draw, with the [picture] to put over it.
class HdrImageInfo extends ImageInfo {
  HdrImageInfo({
    required super.image,
    required this.picture,
    super.scale,
    super.debugLabel,
  });

  final HdrPicture picture;

  @override
  int get sizeBytes => picture.byteCount;

  @override
  HdrImageInfo clone() => HdrImageInfo(
    image: image.clone(),
    picture: picture,
    scale: scale,
    debugLabel: debugLabel,
  );
}

/// Completes with the image it is given, or, when that is an HDR rendition, with
/// an [HdrImageInfo] of it. An SDR image is decoded and animated as Flutter's own
/// providers do it.
///
/// It lets go of the platform's picture when the image cache and every widget
/// have let go of it.
class HdrImageStreamCompleter extends MultiFrameImageStreamCompleter {
  factory HdrImageStreamCompleter({
    required Future<Uint8List> Function({required bool hdr}) load,
    required bool hdr,
    required ImageDecoderCallback decode,
    int? maxWidth,
    String? debugLabel,
    InformationCollector? informationCollector,
  }) {
    final slot = _PictureSlot();
    return HdrImageStreamCompleter._(
      slot,
      codec: _codec(slot, load, hdr, decode, maxWidth),
      scale: 1,
      debugLabel: debugLabel,
      informationCollector: informationCollector,
    );
  }

  HdrImageStreamCompleter._(
    this._slot, {
    required super.codec,
    required super.scale,
    super.debugLabel,
    super.informationCollector,
  });

  final _PictureSlot _slot;

  static Future<ui.Codec> _codec(
    _PictureSlot slot,
    Future<Uint8List> Function({required bool hdr}) load,
    bool hdr,
    ImageDecoderCallback decode,
    int? maxWidth,
  ) async {
    var image = await load(hdr: hdr);
    if (isHdrRendition(image)) {
      try {
        slot.fill(await HdrPicture.decode(image, maxWidth: maxWidth));
        image = _nothing;
      } on PlatformException {
        // The device says it shows HDR and cannot decode this image, which every
        // device can in SDR.
        image = await load(hdr: false);
      }
    }
    return decode(await ui.ImmutableBuffer.fromUint8List(image));
  }

  @override
  void setImage(ImageInfo image) {
    final picture = _slot.picture;
    super.setImage(
      picture == null
          ? image
          : HdrImageInfo(
              image: image.image,
              picture: picture,
              scale: image.scale,
              debugLabel: image.debugLabel,
            ),
    );
  }

  @override
  void onDisposed() {
    _slot.close();
    super.onDisposed();
  }
}

/// Where the picture of one stream is kept from its decoding until the stream is
/// disposed of, which a page turned past in a hurry is before it is decoded.
class _PictureSlot {
  HdrPicture? picture;
  var _closed = false;

  void fill(HdrPicture decoded) {
    if (_closed) {
      decoded.release();
      return;
    }
    picture = decoded;
  }

  void close() {
    _closed = true;
    picture?.release();
    picture = null;
  }
}

/// A transparent PNG of one pixel.
final _nothing = base64.decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=',
);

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
  ) => HdrImageStreamCompleter(
    load: key._load,
    hdr: true,
    decode: decode,
    maxWidth: key.maxWidth,
    debugLabel: key.url.toString(),
  );

  Future<Uint8List> _load({required bool hdr}) async {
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
    return response.bodyBytes;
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
