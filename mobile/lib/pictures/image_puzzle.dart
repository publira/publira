import 'dart:math';

/// How the page an atlas was made of is composed of it: image-server cuts a page
/// into tiles and shuffles them, and says where each went in the
/// `X-Publira-Image-Puzzle` header. `server/README.md` states the contract, and
/// `crates/image-codec/fixtures/puzzle/` holds the examples this is tested
/// against.
class ImagePuzzle {
  const ImagePuzzle._({
    required this.header,
    required this.width,
    required this.height,
    required this.atlasWidth,
    required this.atlasHeight,
    required this.tiles,
  });

  /// Reads the value of the header.
  ///
  /// Throws a [FormatException] for a version this build does not compose and
  /// for a layout that is none, either of which would draw a page that is wrong.
  factory ImagePuzzle.parse(String header) {
    final match = _layout.firstMatch(header);
    if (match == null) {
      throw FormatException('not a puzzle of version 1', header);
    }
    final [width, height, tile, bleed, columns] = [
      for (var group = 1; group <= 5; group++) int.parse(match[group]!),
    ];
    final slots = match[6]!.split(',').map(int.parse).toList(growable: false);
    if (width < 1 || height < 1 || tile < 1) {
      throw FormatException('a page or a tile without a size', header);
    }
    if ([width, height, tile, bleed].any((side) => side > _longestSide)) {
      throw FormatException('a side past $_longestSide', header);
    }
    final across = (width / tile).ceil();
    final count = across * (height / tile).ceil();
    if (count > _mostTiles || columns < 1 || columns > count) {
      throw FormatException('tiles or columns out of range', header);
    }
    if (slots.length != count ||
        slots.toSet().length != count ||
        slots.any((slot) => slot >= count)) {
      throw FormatException('slots that are not one for each tile', header);
    }

    final side = tile + 2 * bleed;
    final tiles = <PuzzleTile>[];
    for (final (index, slot) in slots.indexed) {
      final x = index % across * tile;
      final y = index ~/ across * tile;
      tiles.add(
        PuzzleTile(
          x: x,
          y: y,
          width: min(tile, width - x),
          height: min(tile, height - y),
          atlasX: slot % columns * side + bleed,
          atlasY: slot ~/ columns * side + bleed,
        ),
      );
    }
    return ImagePuzzle._(
      header: header,
      width: width,
      height: height,
      atlasWidth: columns * side,
      atlasHeight: (count / columns).ceil() * side,
      tiles: List.unmodifiable(tiles),
    );
  }

  static const _longestSide = 65535;

  /// What bounds the draws one page takes.
  static const _mostTiles = 64;

  static final _layout = () {
    const number = '(?:0|[1-9][0-9]{0,4})';
    return RegExp(
      '^v1;w=($number);h=($number);tile=($number);bleed=($number);'
      'columns=($number);slots=($number(?:,$number)*)\$',
    );
  }();

  /// The value this was read from, which a saved atlas is kept with.
  final String header;

  /// The size of the page in pixels.
  final int width;
  final int height;

  /// The size the atlas has to have for [tiles] to be where they say.
  final int atlasWidth;
  final int atlasHeight;

  /// By row, from the top left of the page.
  final List<PuzzleTile> tiles;
}

/// One tile of an [ImagePuzzle], in pixels: where it goes in the page, and where
/// its pixels begin in the atlas.
class PuzzleTile {
  const PuzzleTile({
    required this.x,
    required this.y,
    required this.width,
    required this.height,
    required this.atlasX,
    required this.atlasY,
  });

  final int x;
  final int y;
  final int width;
  final int height;
  final int atlasX;
  final int atlasY;
}
