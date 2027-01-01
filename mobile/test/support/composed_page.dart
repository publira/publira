import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/pictures/encoded_image.dart';
import 'package:publira/pictures/picture_overlay.dart';

Future<ui.Image> decodeImage(Uint8List bytes) async {
  final codec = await ui.instantiateImageCodec(bytes);
  final image = (await codec.getNextFrame()).image;
  codec.dispose();
  return image;
}

/// The pixels of what [paint] draws into [size].
Future<Uint8List> pixelsOf(
  Size size,
  void Function(ui.Canvas canvas) paint,
) async {
  final recorder = ui.PictureRecorder();
  paint(ui.Canvas(recorder));
  final picture = recorder.endRecording();
  final image = await picture.toImage(size.width.toInt(), size.height.toInt());
  picture.dispose();
  final pixels = await image.toByteData();
  image.dispose();
  return pixels!.buffer.asUint8List();
}

/// How far apart, in the mean of every channel, the two may be that
/// [expectComposed] compares when they are drawn smaller than they are. A renderer
/// halves the whole page and the atlas to draw either, and a side of an odd length
/// does not halve into the same pixels.
const scaledDownTolerance = 2.5;

/// Expects the page drawn from the tiles of [shuffled] into a box of [size] to
/// look as [whole] drawn by Flutter does, with a mean difference of a channel no
/// larger than [tolerance] and no gap between two tiles.
Future<void> expectComposed(
  EncodedImage shuffled,
  Uint8List whole, {
  required Size size,
  BoxFit fit = BoxFit.contain,
  double tolerance = 0,
}) async {
  final atlas = await decodeImage(shuffled.bytes);
  final page = await decodeImage(whole);
  addTearDown(atlas.dispose);
  addTearDown(page.dispose);

  final composed = await pixelsOf(
    size,
    (canvas) => PuzzlePainter(
      atlas: atlas,
      puzzle: shuffled.puzzle!,
      fit: fit,
    ).paint(canvas, size),
  );
  final expected = await pixelsOf(size, (canvas) {
    canvas.clipRect(Offset.zero & size);
    paintImage(
      canvas: canvas,
      rect: Offset.zero & size,
      image: page,
      fit: fit,
      filterQuality: FilterQuality.medium,
    );
  });

  var difference = 0;
  var gaps = 0;
  for (var at = 0; at < expected.length; at++) {
    difference += (composed[at] - expected[at]).abs();
    if (at % 4 == 3 && composed[at] != expected[at]) {
      gaps++;
    }
  }
  expect(gaps, 0, reason: 'pixels covered by one of the two alone');
  expect(difference / expected.length, lessThanOrEqualTo(tolerance));
}
