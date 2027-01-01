import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:publira/pictures/encoded_image.dart';

const _channel = MethodChannel('dev.publira.app/hdr_images');

/// Whether [image] is an HDR rendition: an AVIF, which image-server answers the
/// app with in no other case, since the app names WebP before it.
bool isHdrRendition(Uint8List image) =>
    image.length >= 12 && String.fromCharCodes(image, 4, 12) == 'ftypavif';

/// An image in HDR that the platform has decoded and draws itself.
///
/// Flutter draws into a surface that holds no more than the range of SDR on
/// either platform, so such an image never becomes a `ui.Image`. The app's own
/// `android/` and `ios/` sources keep it under [id] until [release].
class HdrPicture {
  const HdrPicture._(this.id, this.byteCount);

  final int id;

  /// The memory it takes, which the image cache counts it at.
  final int byteCount;

  /// Decodes [image], no wider than [maxWidth] pixels unless that is null.
  ///
  /// Throws a [PlatformException] for an image the device does not decode, and
  /// for an atlas that is not of the size its puzzle states.
  static Future<HdrPicture> decode(EncodedImage image, {int? maxWidth}) async {
    final decoded = await _channel.invokeMapMethod<String, int>('decode', {
      'image': image.bytes,
      'maxWidth': maxWidth,
    });
    final picture = HdrPicture._(decoded!['id']!, decoded['byteCount']!);
    final puzzle = image.puzzle;
    if (puzzle != null &&
        (decoded['width'] != puzzle.atlasWidth ||
            decoded['height'] != puzzle.atlasHeight)) {
      picture.release();
      throw PlatformException(
        code: 'mismatched',
        message:
            'an atlas of ${decoded['width']}x${decoded['height']} is not the '
            'one of its puzzle: ${puzzle.header}',
      );
    }
    return picture;
  }

  /// Whether the device decodes [image], which it is asked by decoding it.
  static Future<bool> decodes(EncodedImage image) async {
    try {
      (await decode(image)).release();
      return true;
    } on PlatformException {
      return false;
    }
  }

  /// Lets the platform free the image. A view already drawing it keeps it for as
  /// long as it does.
  void release() => unawaited(_channel.invokeMethod<void>('release', id));
}

/// Whether the app shows images in HDR: its screen does, and the device decodes
/// and draws them.
///
/// It is read again each time the app comes back to the foreground, since a
/// phone that folds or an external display changes the screen the app is on.
class HdrDisplay extends ValueNotifier<bool> {
  HdrDisplay([super._value = false]);

  /// The device's display, read once before it is returned, so that no image is
  /// asked for in SDR only because the answer was not there yet.
  static Future<HdrDisplay> connect() async {
    final display = HdrDisplay();
    if (!kIsWeb &&
        (defaultTargetPlatform == TargetPlatform.android ||
            defaultTargetPlatform == TargetPlatform.iOS)) {
      await display._read();
      display._lifecycle = AppLifecycleListener(onResume: display._read);
    }
    return display;
  }

  AppLifecycleListener? _lifecycle;

  Future<void> _read() async {
    try {
      value = await _channel.invokeMethod<bool>('showsHdr') ?? false;
    } on PlatformException {
      value = false;
    }
  }

  @override
  void dispose() {
    _lifecycle?.dispose();
    super.dispose();
  }
}

/// Tells the widgets below it whether the app shows images in HDR.
class HdrScope extends InheritedNotifier<HdrDisplay> {
  const HdrScope({
    super.key,
    required HdrDisplay? display,
    required super.child,
  }) : super(notifier: display);

  /// Whether images are asked for in HDR, which they are not where no scope says
  /// so. [context] is rebuilt when that changes.
  static bool of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<HdrScope>()?.notifier?.value ??
      false;

  /// [of] without rebuilding [context], for a state that is only being created.
  static bool read(BuildContext context) =>
      context.getInheritedWidgetOfExactType<HdrScope>()?.notifier?.value ??
      false;
}
