import 'dart:convert';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:flutter/services.dart';
import 'package:publira/hdr/hdr_images.dart';
import 'package:publira/pictures/encoded_image.dart';
import 'package:publira/pictures/image_puzzle.dart';

/// The frame of an image that `Image` cannot draw: nothing, in place of its
/// pixels, for `PictureOverlay` to draw the image over.
sealed class PictureInfo extends ImageInfo {
  PictureInfo({required super.image, super.scale, super.debugLabel});
}

/// An image in HDR, which the platform draws from its [picture]. When that is of
/// an atlas, [puzzle] says how.
class HdrImageInfo extends PictureInfo {
  HdrImageInfo({
    required super.image,
    required this.picture,
    this.puzzle,
    super.scale,
    super.debugLabel,
  });

  final HdrPicture picture;
  final ImagePuzzle? puzzle;

  @override
  int get sizeBytes => picture.byteCount;

  @override
  HdrImageInfo clone() => HdrImageInfo(
    image: image.clone(),
    picture: picture,
    puzzle: puzzle,
    scale: scale,
    debugLabel: debugLabel,
  );
}

/// An image in SDR that is drawn from the tiles of its [atlas].
///
/// The image is never composed into one of its own: what is decoded, cached, and
/// handed to the painter stays shuffled.
class PuzzleImageInfo extends PictureInfo {
  PuzzleImageInfo({
    required super.image,
    required this.atlas,
    required this.puzzle,
    super.scale,
    super.debugLabel,
  });

  /// Released with this, as [image] is.
  final ui.Image atlas;
  final ImagePuzzle puzzle;

  @override
  int get sizeBytes => atlas.width * atlas.height * 4;

  @override
  PuzzleImageInfo clone() => PuzzleImageInfo(
    image: image.clone(),
    atlas: atlas.clone(),
    puzzle: puzzle,
    scale: scale,
    debugLabel: debugLabel,
  );

  @override
  void dispose() {
    atlas.dispose();
    super.dispose();
  }
}

/// Completes with the image it is given, or with a [PictureInfo] of one that is
/// an HDR rendition or an atlas. Any other image is decoded and animated as
/// Flutter's own providers do it.
///
/// It lets go of the platform's picture when the image cache and every widget
/// have let go of it.
class PictureStreamCompleter extends MultiFrameImageStreamCompleter {
  factory PictureStreamCompleter({
    required Future<EncodedImage> Function({required bool hdr}) load,
    required bool hdr,
    required ImageDecoderCallback decode,
    int? maxWidth,
    String? debugLabel,
    InformationCollector? informationCollector,
  }) {
    final slot = _PictureSlot();
    return PictureStreamCompleter._(
      slot,
      codec: _codec(slot, load, hdr, decode, maxWidth),
      scale: 1,
      debugLabel: debugLabel,
      informationCollector: informationCollector,
    );
  }

  PictureStreamCompleter._(
    this._slot, {
    required super.codec,
    required super.scale,
    super.debugLabel,
    super.informationCollector,
  });

  final _PictureSlot _slot;

  static Future<ui.Codec> _codec(
    _PictureSlot slot,
    Future<EncodedImage> Function({required bool hdr}) load,
    bool hdr,
    ImageDecoderCallback decode,
    int? maxWidth,
  ) async {
    Future<ui.Codec> codecOf(Uint8List bytes) async =>
        decode(await ui.ImmutableBuffer.fromUint8List(bytes));

    var image = await load(hdr: hdr);
    if (isHdrRendition(image.bytes)) {
      try {
        slot.fillHdr(
          await HdrPicture.decode(image, maxWidth: maxWidth),
          image.puzzle,
        );
        return await codecOf(_nothing);
      } on PlatformException {
        // The device says it shows HDR and cannot decode this image, which every
        // device can in SDR.
        image = await load(hdr: false);
      }
    }
    final codec = await codecOf(image.bytes);
    final puzzle = image.puzzle;
    if (puzzle == null) {
      return codec;
    }
    final ui.Image atlas;
    try {
      atlas = (await codec.getNextFrame()).image;
    } finally {
      codec.dispose();
    }
    if (!_isAtlasOf(puzzle, atlas)) {
      final size = '${atlas.width}x${atlas.height}';
      atlas.dispose();
      throw FormatException(
        'an atlas of $size is not the one of its puzzle',
        puzzle.header,
      );
    }
    slot.fillAtlas(atlas, puzzle);
    return codecOf(_nothing);
  }

  /// Whether [decoded] may be the atlas of [puzzle]. Except on the web, one with a
  /// side past the longest the GPU takes is smaller than it was encoded, whose own
  /// size `EpisodeImageClient` has compared by then.
  static bool _isAtlasOf(ImagePuzzle puzzle, ui.Image decoded) => kIsWeb
      ? decoded.width == puzzle.atlasWidth &&
            decoded.height == puzzle.atlasHeight
      : decoded.width <= puzzle.atlasWidth &&
            decoded.height <= puzzle.atlasHeight;

  @override
  void setImage(ImageInfo image) {
    super.setImage(_slot.describe(image));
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
  HdrPicture? _hdr;
  ui.Image? _atlas;
  ImagePuzzle? _puzzle;
  var _closed = false;

  void fillHdr(HdrPicture decoded, ImagePuzzle? puzzle) {
    if (_closed) {
      decoded.release();
      return;
    }
    _hdr = decoded;
    _puzzle = puzzle;
  }

  void fillAtlas(ui.Image decoded, ImagePuzzle puzzle) {
    if (_closed) {
      decoded.dispose();
      return;
    }
    _atlas = decoded;
    _puzzle = puzzle;
  }

  /// [frame] as it is, or the [PictureInfo] of the picture kept here.
  ImageInfo describe(ImageInfo frame) {
    final hdr = _hdr;
    if (hdr != null) {
      return HdrImageInfo(
        image: frame.image,
        picture: hdr,
        puzzle: _puzzle,
        scale: frame.scale,
        debugLabel: frame.debugLabel,
      );
    }
    final atlas = _atlas;
    if (atlas != null) {
      return PuzzleImageInfo(
        image: frame.image,
        atlas: atlas.clone(),
        puzzle: _puzzle!,
        scale: frame.scale,
        debugLabel: frame.debugLabel,
      );
    }
    return frame;
  }

  void close() {
    _closed = true;
    _hdr?.release();
    _hdr = null;
    _atlas?.dispose();
    _atlas = null;
  }
}

/// A transparent PNG of one pixel.
final _nothing = base64.decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNgAAIAAAUAAen63NgAAAAASUVORK5CYII=',
);
