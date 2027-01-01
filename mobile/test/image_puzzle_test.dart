import 'dart:convert';
import 'dart:io';
import 'dart:ui';

import 'package:flutter/painting.dart' show BoxFit;
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/pictures/image_puzzle.dart';
import 'package:publira/pictures/picture_overlay.dart';

import 'support/composed_page.dart';
import 'support/puzzle_rendition.dart';

/// What the service, the server, and every client are held to.
const _fixtures = '../crates/image-codec/fixtures/puzzle';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final contract =
      jsonDecode(File('$_fixtures/contract.json').readAsStringSync())
          as Map<String, dynamic>;

  group('a layout of the contract puts every tile in its place', () {
    for (final layout in contract['layouts'] as List) {
      test(layout['name'] as String, () {
        final puzzle = ImagePuzzle.parse(layout['header'] as String);

        expect(puzzle.header, layout['header']);
        expect(
          (puzzle.width, puzzle.height),
          (layout['width'], layout['height']),
        );
        expect(
          (puzzle.atlasWidth, puzzle.atlasHeight),
          (layout['atlasWidth'], layout['atlasHeight']),
        );
        expect([
          for (final tile in puzzle.tiles)
            {
              'x': tile.x,
              'y': tile.y,
              'width': tile.width,
              'height': tile.height,
              'atlasX': tile.atlasX,
              'atlasY': tile.atlasY,
            },
        ], layout['tiles']);
      });
    }
  });

  group('a header is refused for', () {
    for (final invalid in contract['invalid'] as List) {
      test(invalid['reason'] as String, () {
        expect(
          () => ImagePuzzle.parse(invalid['header'] as String),
          throwsFormatException,
        );
      });
    }
  });

  group('the page is composed of its atlas', () {
    test('which is the one of the contract', () {
      final images = contract['images'] as Map<String, dynamic>;
      final layout = (contract['layouts'] as List).singleWhere(
        (layout) => layout['name'] == images['layout'],
      );

      expect(wholePage, File('$_fixtures/${images['page']}').readAsBytesSync());
      expect(
        shuffledPage.bytes,
        File('$_fixtures/${images['atlas']}').readAsBytesSync(),
      );
      expect(shuffledPage.puzzle?.header, layout['header']);
    });

    test(
      'when that is decoded smaller, one side more than the other',
      () async {
        final puzzle = shuffledPage.puzzle!;
        Color colorOf(int tile) => Color(0xff000000 + (tile + 1) * 0x0a0502);
        final recorder = PictureRecorder();
        final canvas = Canvas(recorder)..scale(0.75, 0.5);
        for (final (index, tile) in puzzle.tiles.indexed) {
          canvas.drawRect(
            // With the bleed around it.
            Rect.fromLTWH(tile.atlasX - 8, tile.atlasY - 8, 48, 48),
            Paint()..color = colorOf(index),
          );
        }
        final atlas = recorder.endRecording().toImageSync(180, 96);
        addTearDown(atlas.dispose);

        final pixels = await pixelsOf(
          const Size(150, 97),
          (canvas) => PuzzlePainter(
            atlas: atlas,
            puzzle: puzzle,
            fit: BoxFit.contain,
          ).paint(canvas, const Size(150, 97)),
        );

        for (var y = 0; y < 97; y++) {
          for (var x = 0; x < 150; x++) {
            final at = (y * 150 + x) * 4;
            final color = Color.fromARGB(
              pixels[at + 3],
              pixels[at],
              pixels[at + 1],
              pixels[at + 2],
            );
            expect(color, colorOf(y ~/ 32 * 5 + x ~/ 32), reason: '($x, $y)');
          }
        }
      },
    );

    test('pixel by pixel at its own size', () async {
      await expectComposed(shuffledPage, wholePage, size: const Size(150, 97));
    });

    for (final (name, size, fit, tolerance) in [
      ('scaled down', const Size(61, 53), BoxFit.contain, scaledDownTolerance),
      ('scaled up', const Size(411, 300), BoxFit.contain, 0.01),
      ('beside black bars', const Size(390, 130), BoxFit.contain, 0.01),
      ('over the whole of a box', const Size(120, 200), BoxFit.cover, 0.01),
    ]) {
      test('without a seam when $name', () async {
        await expectComposed(
          shuffledPage,
          wholePage,
          size: size,
          fit: fit,
          tolerance: tolerance,
        );
      });
    }
  });
}
