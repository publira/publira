import 'dart:convert';
import 'dart:typed_data';

import 'package:publira/pictures/image_puzzle.dart';

/// The bytes of an image as a decoder takes them, with the [puzzle] to compose
/// it by when they are those of an atlas.
class EncodedImage {
  const EncodedImage(this.bytes, {this.puzzle});

  /// Reads what [toStored] made.
  ///
  /// Throws a [FormatException] for an atlas kept with a puzzle this build does
  /// not read.
  factory EncodedImage.fromStored(Uint8List stored) {
    if (!_startsWithMark(stored)) {
      return EncodedImage(stored);
    }
    final end = stored.indexOf(_lineFeed, _mark.length);
    if (end < 0) {
      throw const FormatException('a saved atlas without its puzzle');
    }
    return EncodedImage(
      Uint8List.sublistView(stored, end + 1),
      puzzle: ImagePuzzle.parse(
        ascii.decode(stored.sublist(_mark.length, end)),
      ),
    );
  }

  final Uint8List bytes;

  /// Null for an image that is whole.
  final ImagePuzzle? puzzle;

  /// What a page is kept on the device as.
  ///
  /// An atlas is in one piece with its puzzle, so that neither is ever read with
  /// another's. A whole image is its bytes alone, which is how every page was
  /// kept by a build that knew no puzzles. Such a build reads an atlas from here
  /// as no image at all, rather than showing the page shuffled.
  Uint8List toStored() {
    final puzzle = this.puzzle;
    if (puzzle == null) {
      return bytes;
    }
    return (BytesBuilder(copy: false)
          ..add(_mark)
          ..add(ascii.encode(puzzle.header))
          ..addByte(_lineFeed)
          ..add(bytes))
        .takeBytes();
  }

  static const _lineFeed = 0x0a;

  /// No image format begins with this.
  static final _mark = ascii.encode('publira-puzzle\n');

  static bool _startsWithMark(Uint8List stored) {
    if (stored.length < _mark.length) {
      return false;
    }
    for (var at = 0; at < _mark.length; at++) {
      if (stored[at] != _mark[at]) {
        return false;
      }
    }
    return true;
  }
}
