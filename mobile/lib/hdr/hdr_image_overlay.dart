import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:publira/hdr/hdr_image_stream.dart';
import 'package:publira/hdr/hdr_images.dart';

const _viewType = 'dev.publira.app/hdr_image';

/// Draws the picture of [image] over [child], the `Image` of the same provider,
/// where the platform is the one that draws it.
///
/// [child] draws every image Flutter decodes, and its loading and error states,
/// so an image in SDR looks and behaves as it does without this.
class HdrImageOverlay extends StatefulWidget {
  const HdrImageOverlay({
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
  State<HdrImageOverlay> createState() => _HdrImageOverlayState();
}

class _HdrImageOverlayState extends State<HdrImageOverlay> {
  late final _listener = ImageStreamListener(
    _show,
    // The error is the child's to show, which listens to the same stream.
    onError: (_, _) => _put(null),
  );
  ImageStream? _stream;
  HdrPicture? _picture;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _resolve();
  }

  @override
  void didUpdateWidget(HdrImageOverlay oldWidget) {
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

  void _show(ImageInfo info, bool synchronousCall) {
    final picture = info is HdrImageInfo ? info.picture : null;
    info.dispose();
    _put(picture);
  }

  void _put(HdrPicture? picture) {
    if (picture?.id == _picture?.id) {
      return;
    }
    setState(() {
      _picture = picture;
    });
  }

  @override
  void dispose() {
    _stream?.removeListener(_listener);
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
                child: _PlatformPicture(
                  key: ValueKey(picture.id),
                  picture: picture,
                  fit: widget.fit,
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _PlatformPicture extends StatelessWidget {
  const _PlatformPicture({super.key, required this.picture, required this.fit});

  final HdrPicture picture;
  final BoxFit fit;

  @override
  Widget build(BuildContext context) {
    final arguments = {'id': picture.id, 'fit': fit.name};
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
