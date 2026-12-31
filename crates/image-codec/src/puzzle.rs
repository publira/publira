//! Cuts a rendition into tiles and shuffles them into one image, the atlas.
//!
//! Image delivery hands the atlas to a client together with the [`Puzzle`], from
//! which the client composes the page as it shows it. `server/README.md` states
//! the contract, and `fixtures/puzzle/` holds examples every client is tested
//! against.

use crate::raster::{Raster, Sample, Samples, each_depth};

/// The version of the layout [`Puzzle`] describes. It is raised with a change that
/// a client of the version before would compose wrongly.
pub const PUZZLE_VERSION: u32 = 1;

/// What a side of a tile is a multiple of. With [`BLEED`] on both of its sides a
/// slot is one as well, so it begins at a block of every encoder, and no block of
/// chroma at half the resolution holds the colors of two slots.
const TILE_STEP: u32 = 16;

/// How many pixels of its surroundings a tile has on each side. The deblocking of
/// an encoder reaches across the edge of a slot, by 7 pixels in AV1, and so does a
/// client that scales the atlas: either finds here what is there in the page.
const BLEED: u32 = 8;

/// The most tiles of one image, which bounds the header that lists them and the
/// elements a client composes them of.
const MOST_TILES: u32 = 64;

/// The longest side WebP encodes, and more than most clients decode.
const LONGEST_SIDE: u32 = 16_383;

/// How an atlas is composed into the image it was made of.
///
/// The image is cut into squares of `tile` pixels, in rows from its top left
/// corner; the last of a row and of a column are cut off by its edge. The atlas has
/// slots of `tile + 2 * bleed` pixels a side, `columns` of them in a row, and a
/// tile begins `bleed` pixels from the top left corner of its slot. Around it is
/// what surrounds it in the image, whose outermost pixels go on past its edge.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Puzzle {
    /// The size of the image.
    pub width: u32,
    pub height: u32,
    pub tile: u32,
    pub bleed: u32,
    pub columns: u32,
    /// The slot of each tile, both counted in rows. Every slot below the number of
    /// tiles holds one, and one past it is blank.
    pub slots: Vec<u32>,
}

impl Puzzle {
    /// Lays an image out by `seed`, the same way each time.
    pub(crate) fn new(width: u32, height: u32, seed: u64) -> Self {
        let tiles_of =
            |tile: u32| u64::from(width.div_ceil(tile)) * u64::from(height.div_ceil(tile));
        let mut tile = TILE_STEP;
        while tiles_of(tile) > MOST_TILES.into() {
            tile += TILE_STEP;
        }
        let across = width.div_ceil(tile);
        let count = across * height.div_ceil(tile);
        // As many in a row as the image has, unless that makes a side too long.
        let most = (LONGEST_SIDE / (tile + 2 * BLEED)).max(1);
        let columns = across.min(most).max(count.div_ceil(most));
        Self {
            width,
            height,
            tile,
            bleed: BLEED,
            columns,
            slots: shuffled(count, seed),
        }
    }

    fn slot_side(&self) -> u32 {
        self.tile + 2 * self.bleed
    }

    /// The width and the height of the atlas.
    pub(crate) fn atlas_size(&self) -> (u32, u32) {
        let count = u32::try_from(self.slots.len()).unwrap_or(u32::MAX);
        let side = self.slot_side();
        (self.columns * side, count.div_ceil(self.columns) * side)
    }

    /// How many pixels the atlas has.
    pub(crate) fn atlas_pixels(&self) -> u64 {
        let (width, height) = self.atlas_size();
        u64::from(width) * u64::from(height)
    }
}

/// The numbers below `count` in an order in which none is at its own place, except
/// when there is one alone.
fn shuffled(count: u32, seed: u64) -> Vec<u32> {
    // SplitMix64.
    let mut state = seed;
    let mut next = || {
        state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut mixed = state;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        mixed ^ (mixed >> 31)
    };
    let mut order: Vec<u32> = (0..count).collect();
    // Sattolo's algorithm, which makes one cycle of all the numbers.
    for last in (1..order.len()).rev() {
        let other = usize::try_from(next() % last as u64).unwrap_or_default();
        order.swap(last, other);
    }
    order
}

impl Raster {
    /// The atlas `puzzle` describes of the image, which has the size `puzzle` was
    /// made for. It has no gain map, whose pixels would stay where they are.
    pub(crate) fn scrambled(&self, puzzle: &Puzzle) -> Self {
        debug_assert_eq!((self.width, self.height), (puzzle.width, puzzle.height));
        let (width, height) = puzzle.atlas_size();
        let samples = each_depth!(&self.samples, samples => self.tiled(samples, puzzle));
        Self {
            width,
            height,
            channels: self.channels,
            samples,
            depth: self.depth,
            color: self.color.clone(),
            gain_map: None,
        }
    }

    /// `samples` are those of the image.
    fn tiled<S: Sample>(&self, samples: &[S], puzzle: &Puzzle) -> Vec<S> {
        let count = self.channels.count();
        let (width, height) = (self.width as usize, self.height as usize);
        let (tile, bleed) = (puzzle.tile as usize, puzzle.bleed as usize);
        let (side, columns) = (puzzle.slot_side() as usize, puzzle.columns as usize);
        let across = width.div_ceil(tile);
        let (atlas_width, atlas_height) = puzzle.atlas_size();
        let stride = atlas_width as usize * count;
        let mut atlas = vec![S::zeroed(); stride * atlas_height as usize];

        for (index, slot) in puzzle.slots.iter().enumerate() {
            let slot = *slot as usize;
            // Where the slot begins, in the image and `bleed` pixels ahead of it.
            let (left, top) = (index % across * tile, index / across * tile);
            let (slot_left, slot_top) = (slot % columns * side, slot / columns * side);
            // The columns of the slot that are within the image.
            let first = bleed.saturating_sub(left);
            let end = (width + bleed - left).min(side);
            for line in 0..side {
                let y = (top + line).saturating_sub(bleed).min(height - 1);
                let row = &samples[y * width * count..][..width * count];
                let start = (slot_top + line) * stride + slot_left * count;
                let target = &mut atlas[start..][..side * count];
                let (before, rest) = target.split_at_mut(first * count);
                let (within, after) = rest.split_at_mut((end - first) * count);
                let from = (left + first - bleed) * count;
                within.copy_from_slice(&row[from..from + within.len()]);
                for pixel in before.chunks_exact_mut(count) {
                    pixel.copy_from_slice(&row[..count]);
                }
                for pixel in after.chunks_exact_mut(count) {
                    pixel.copy_from_slice(&row[row.len() - count..]);
                }
            }
        }
        atlas
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::raster::Channels;

    #[test]
    fn the_layout_stays_within_its_bounds() {
        for (width, height) in [
            (1, 1),
            (16, 16),
            (17, 16),
            (33, 47),
            (480, 720),
            (1200, 1801),
            (800, 16_000),
            (690, 50_000),
            (16_000, 100),
            (1, 65_535),
            (65_535, 1),
            (5000, 8000),
        ] {
            let puzzle = Puzzle::new(width, height, 7);
            let count = width.div_ceil(puzzle.tile) * height.div_ceil(puzzle.tile);
            assert!(count <= MOST_TILES, "{width}x{height}");
            assert_eq!(puzzle.slots.len(), count as usize, "{width}x{height}");
            let mut sorted = puzzle.slots.clone();
            sorted.sort_unstable();
            assert!(sorted.into_iter().eq(0..count), "{width}x{height}");
            let (atlas_width, atlas_height) = puzzle.atlas_size();
            assert!(
                atlas_width.max(atlas_height) <= LONGEST_SIDE,
                "{width}x{height}: {atlas_width}x{atlas_height}"
            );
        }
    }

    #[test]
    fn no_tile_stays_in_its_place() {
        for (count, seed) in (2..=MOST_TILES).flat_map(|count| [(count, 0), (count, u64::MAX)]) {
            let order = shuffled(count, seed);
            let kept = (0..).zip(&order).filter(|(index, slot)| index == *slot);
            assert_eq!(kept.count(), 0, "{count} tiles, seed {seed}");
        }
        assert_eq!(shuffled(1, 7), [0]);
        assert_eq!(shuffled(40, 7), shuffled(40, 7));
        assert_ne!(shuffled(40, 7), shuffled(40, 8));
    }

    /// Every pixel of a slot is that of the image at the same distance from the
    /// tile, or the nearest one.
    #[test]
    fn a_slot_holds_a_tile_and_its_surroundings() {
        for (width, height, channels) in [
            (1, 1, Channels::Rgb),
            (16, 40, Channels::Rgba),
            (33, 47, Channels::Rgb),
            (150, 97, Channels::Rgba),
        ] {
            let count = channels.count();
            let samples: Vec<u16> = (0..height)
                .flat_map(|y| (0..width).map(move |x| (x, y)))
                .flat_map(|(x, y)| [x, y, x ^ y, x + y].into_iter().take(count))
                .map(|sample| u16::try_from(sample).expect("a u16"))
                .collect();
            let raster = Raster::new(width, height, channels, samples);
            let puzzle = Puzzle::new(width, height, 3);
            let atlas = raster.scrambled(&puzzle);
            let (Samples::U16(source), Samples::U16(made)) = (&raster.samples, &atlas.samples)
            else {
                panic!("other samples");
            };
            let side = puzzle.slot_side();
            let across = width.div_ceil(puzzle.tile);
            for (index, slot) in (0..).zip(&puzzle.slots) {
                for (u, v) in (0..side).flat_map(|v| (0..side).map(move |u| (u, v))) {
                    let near = |start: u32, offset: u32, length: u32| {
                        (start * puzzle.tile + offset)
                            .saturating_sub(puzzle.bleed)
                            .min(length - 1)
                    };
                    let (x, y) = (
                        near(index % across, u, width),
                        near(index / across, v, height),
                    );
                    let from = (y * width + x) as usize * count;
                    let (left, top) = (slot % puzzle.columns * side, slot / puzzle.columns * side);
                    let to = ((top + v) * atlas.width + left + u) as usize * count;
                    assert_eq!(
                        made[to..to + count],
                        source[from..from + count],
                        "{width}x{height}: ({u}, {v}) of tile {index}"
                    );
                }
            }
        }
    }
}
