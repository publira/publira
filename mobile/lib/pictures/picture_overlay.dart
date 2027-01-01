import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:publira/hdr/hdr_images.dart';
import 'package:publira/pictures/image_puzzle.dart';
import 'package:publira/pictures/picture_stream.dart';

const _viewType = 'dev.publira.app/hdr_image';

/// Draws [image] over [child], the `Image` of the same provider, where `Image`
/// cannot: the platform draws a picture in HDR, and a [PuzzleImageInfo] is drawn
/// from the tiles of its atlas.
///
/// [child] draws every other image, and its loading and error states, so an image
/// that is whole and in SDR looks and behaves as it does without this.
class PictureOverlay extends StatefulWidget {
  const PictureOverlay({
    super.key,
    required this.image,
    required this.fit,
    required this.child,
  }) : assert(
         fit == BoxFit.contain || fit == BoxFit.cover,
         'the platform views draw no other fit',
       );

  final ImageProvider image;

  /// How the picture fills the box of [child], which [child] is given too.
  final BoxFit fit;

  final Widget child;

  @override
  State<PictureOverlay> createState() => _PictureOverlayState();
}

class _PictureOverlayState extends State<PictureOverlay> {
  late final _listener = ImageStreamListener(
    (info, _) => _show(info),
    // The error is the child's to show, which listens to the same stream.
    onError: (_, _) => _put(null),
  );
  ImageStream? _stream;

  /// Held for as long as it is drawn, since it is what keeps an atlas decoded.
  PictureInfo? _picture;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _resolve();
  }

  @override
  void didUpdateWidget(PictureOverlay oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.image != oldWidget.image) {
      _resolve();
    }
  }

  void _resolve() {
    final stream = widget.image.resolve(createLocalImageConfiguration(context));
    if (stream.key == _stream?.key) {
      return;
    }
    // Listened to before the old one is let go, so that an image both of them
    // name is not disposed of in between.
    final old = _stream;
    _stream = stream..addListener(_listener);
    old?.removeListener(_listener);
  }

  void _show(ImageInfo info) {
    if (info is PictureInfo) {
      _put(info);
    } else {
      info.dispose();
      _put(null);
    }
  }

  void _put(PictureInfo? picture) {
    final old = _picture;
    if (old == null && picture == null) {
      return;
    }
    setState(() {
      _picture = picture;
    });
    old?.dispose();
  }

  @override
  void dispose() {
    _stream?.removeListener(_listener);
    _picture?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final picture = _picture;
    return Stack(
      fit: StackFit.passthrough,
      children: [
        widget.child,
        if (picture != null)
          Positioned.fill(
            // A tap, a swipe, and a pinch are the page's, not the picture's.
            child: IgnorePointer(
              child: ExcludeSemantics(
                child: switch (picture) {
                  HdrImageInfo(:final picture, :final puzzle) =>
                    _PlatformPicture(
                      key: ValueKey(picture.id),
                      picture: picture,
                      puzzle: puzzle,
                      fit: widget.fit,
                    ),
                  PuzzleImageInfo(:final atlas, :final puzzle) => CustomPaint(
                    painter: PuzzlePainter(
                      atlas: atlas,
                      puzzle: puzzle,
                      fit: widget.fit,
                    ),
                  ),
                },
              ),
            ),
          ),
      ],
    );
  }
}

/// Draws the page [puzzle] describes from the tiles of its [atlas], where and as
/// large as `Image` draws an image with [fit].
class PuzzlePainter extends CustomPainter {
  const PuzzlePainter({
    required this.atlas,
    required this.puzzle,
    required this.fit,
  });

  final ui.Image atlas;
  final ImagePuzzle puzzle;
  final BoxFit fit;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) {
      return;
    }
    final across = size.width / puzzle.width;
    final down = size.height / puzzle.height;
    final scale = fit == BoxFit.cover
        ? math.max(across, down)
        : math.min(across, down);
    final left = (size.width - puzzle.width * scale) / 2;
    final top = (size.height - puzzle.height * scale) / 2;
    // Flutter decodes an image with a side past the longest the GPU takes down to
    // that length, each side for itself.
    final atlasAcross = atlas.width / puzzle.atlasWidth;
    final atlasDown = atlas.height / puzzle.atlasHeight;
    final paint = Paint()
      // Smoothed edges let what is behind the page through between two tiles,
      // each of which covers only a part of the pixels they meet in.
      ..isAntiAlias = false
      // What `Image` draws with.
      ..filterQuality = FilterQuality.medium;
    if (fit == BoxFit.cover) {
      canvas.clipRect(Offset.zero & size);
    }
    for (final tile in puzzle.tiles) {
      canvas.drawImageRect(
        atlas,
        Rect.fromLTWH(
          tile.atlasX * atlasAcross,
          tile.atlasY * atlasDown,
          tile.width * atlasAcross,
          tile.height * atlasDown,
        ),
        // By its edges, so that two tiles that meet do so at the same number.
        Rect.fromLTRB(
          left + tile.x * scale,
          top + tile.y * scale,
          left + (tile.x + tile.width) * scale,
          top + (tile.y + tile.height) * scale,
        ),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(PuzzlePainter oldDelegate) =>
      atlas != oldDelegate.atlas ||
      puzzle != oldDelegate.puzzle ||
      fit != oldDelegate.fit;
}

class _PlatformPicture extends StatelessWidget {
  const _PlatformPicture({
    super.key,
    required this.picture,
    required this.puzzle,
    required this.fit,
  });

  final HdrPicture picture;
  final ImagePuzzle? puzzle;
  final BoxFit fit;

  /// What the platform composes the page by: the sizes of the page and the
  /// atlas, and six numbers for each tile.
  static Map<String, Object> _layoutOf(ImagePuzzle puzzle) => {
    'width': puzzle.width,
    'height': puzzle.height,
    'atlasWidth': puzzle.atlasWidth,
    'atlasHeight': puzzle.atlasHeight,
    'tiles': Int32List.fromList([
      for (final tile in puzzle.tiles) ...[
        tile.x,
        tile.y,
        tile.width,
        tile.height,
        tile.atlasX,
        tile.atlasY,
      ],
    ]),
  };

  @override
  Widget build(BuildContext context) {
    final puzzle = this.puzzle;
    final arguments = {
      'id': picture.id,
      'fit': fit.name,
      'puzzle': puzzle == null ? null : _layoutOf(puzzle),
    };
    if (defaultTargetPlatform == TargetPlatform.iOS) {
      return UiKitView(
        viewType: _viewType,
        creationParams: arguments,
        creationParamsCodec: const StandardMessageCodec(),
        hitTestBehavior: PlatformViewHitTestBehavior.transparent,
      );
    }
    // Hybrid composition, the mode that leaves the view in the window: the
    // others copy it into a texture, which holds no more than SDR.
    return PlatformViewLink(
      viewType: _viewType,
      surfaceFactory: (context, controller) => AndroidViewSurface(
        controller: controller as AndroidViewController,
        gestureRecognizers: const <Factory<OneSequenceGestureRecognizer>>{},
        hitTestBehavior: PlatformViewHitTestBehavior.transparent,
      ),
      onCreatePlatformView: (params) =>
          PlatformViewsService.initExpensiveAndroidView(
              id: params.id,
              viewType: _viewType,
              layoutDirection: TextDirection.ltr,
              creationParams: arguments,
              creationParamsCodec: const StandardMessageCodec(),
              onFocus: () => params.onFocusChanged(true),
            )
            ..addOnPlatformViewCreatedListener(params.onPlatformViewCreated)
            ..create(),
    );
  }
}
