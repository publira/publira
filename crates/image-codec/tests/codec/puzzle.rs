//! Renditions cut into tiles, against the atlases of `fixtures/puzzle/`, which
//! were not made by this crate, and composed again as a client does.

use std::num::NonZeroU32;

use serde_json::Value;

use crate::support::{Pixels, decode, fixture};
use crate::transcode::{AVIF, JPEG, PNG, Picture};
use publira_image_codec::{
    Cancellation, Converted, Cut, Error, Limit, Limits, OutputFormat, PUZZLE_VERSION, Puzzle,
    Quality, Rect, Transform, convert, render_part,
};

const WEBP: &str = "image/webp";

fn contract() -> Value {
    serde_json::from_slice(&fixture("puzzle/contract.json")).expect("the contract is JSON")
}

/// The value of the header `publira server` states `puzzle` in.
fn header(puzzle: &Puzzle) -> String {
    let slots: Vec<String> = puzzle.slots.iter().map(u32::to_string).collect();
    format!(
        "v{PUZZLE_VERSION};w={};h={};tile={};bleed={};columns={};slots={}",
        puzzle.width,
        puzzle.height,
        puzzle.tile,
        puzzle.bleed,
        puzzle.columns,
        slots.join(",")
    )
}

/// Where the atlas has the pixel (`x`, `y`) of the image.
fn place(puzzle: &Puzzle, x: u32, y: u32) -> (u32, u32) {
    let side = puzzle.tile + 2 * puzzle.bleed;
    let across = puzzle.width.div_ceil(puzzle.tile);
    let slot = puzzle.slots[(y / puzzle.tile * across + x / puzzle.tile) as usize];
    (
        slot % puzzle.columns * side + puzzle.bleed + x % puzzle.tile,
        slot / puzzle.columns * side + puzzle.bleed + y % puzzle.tile,
    )
}

/// The samples of an atlas, `count` to a pixel, in the order of the image.
fn composed<S: Copy>(puzzle: &Puzzle, atlas: &[S], width: usize, count: usize) -> Vec<S> {
    (0..puzzle.height)
        .flat_map(|y| (0..puzzle.width).map(move |x| (x, y)))
        .flat_map(|(x, y)| {
            let (x, y) = place(puzzle, x, y);
            let start = (y as usize * width + x as usize) * count;
            &atlas[start..start + count]
        })
        .copied()
        .collect()
}

fn scrambled(
    original: &[u8],
    content_type: &str,
    format: OutputFormat,
    width: u32,
    seed: Option<u64>,
) -> Result<Converted, Error> {
    let transform = Transform {
        width: NonZeroU32::new(width),
        quality: Quality::new(100),
        puzzle_seed: seed,
        ..Transform::new(format)
    };
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    convert(original, content_type, &transform, &limits, &cancellation)
}

#[test]
fn an_atlas_is_the_one_of_the_contract() {
    let contract = contract();
    let images = &contract["images"];
    let mut layouts = contract["layouts"].as_array().expect("layouts").iter();
    let layout = layouts.find(|layout| layout["name"] == images["layout"]);
    let layout = layout.expect("the layout of the images");
    let seed = layout["seed"]
        .as_str()
        .expect("a seed")
        .parse()
        .expect("a u64");
    let page = fixture("puzzle/page.png");

    let made = scrambled(&page, PNG, OutputFormat::JpegOrPng, 0, Some(seed)).expect("an atlas");
    let puzzle = made.puzzle.expect("a puzzle");
    assert_eq!(
        header(&puzzle),
        layout["header"].as_str().expect("a header")
    );
    assert_eq!(made.width, layout["atlasWidth"]);
    assert_eq!(made.height, layout["atlasHeight"]);
    let (atlas, page) = (decode(PNG, &made.bytes), decode(PNG, &page));
    assert!(atlas.rgba == decode(PNG, &fixture("puzzle/atlas.png")).rgba);
    assert!(composed(&puzzle, &atlas.rgba, atlas.width, 1) == page.rgba);
}

/// The tiles come out as they are in the whole rendition, up to what the encoder
/// loses, whatever is converted to whatever.
#[test]
fn every_rendition_is_composed_of_its_atlas() {
    for (name, content_type, format, width) in [
        ("photo.jpg", JPEG, OutputFormat::WebP, 201),
        ("photo.jpg", JPEG, OutputFormat::Avif, 201),
        ("photo.jpg", JPEG, OutputFormat::JpegOrPng, 201),
        ("photo.jpg", JPEG, OutputFormat::JpegOrPng, 0),
        ("orientation-6.jpg", JPEG, OutputFormat::WebP, 0),
        ("transparent.png", PNG, OutputFormat::Avif, 100),
        ("transparent.png", PNG, OutputFormat::JpegOrPng, 0),
        ("photo.webp", WEBP, OutputFormat::WebP, 0),
        ("photo.avif", AVIF, OutputFormat::Avif, 0),
    ] {
        let label = format!("{name} to {format:?} at {width}");
        let original = fixture(&format!("originals/{name}"));
        let made = scrambled(&original, content_type, format, width, Some(9));
        let made = made.unwrap_or_else(|error| panic!("{label}: {error}"));
        let puzzle = made.puzzle.expect("a puzzle");
        let atlas = decode(made.content_type, &made.bytes);
        assert_eq!(
            (atlas.width, atlas.height),
            (made.width as usize, made.height as usize)
        );
        let page = Pixels {
            width: puzzle.width as usize,
            height: puzzle.height as usize,
            rgba: composed(&puzzle, &atlas.rgba, atlas.width, 1),
            profile: None,
        };

        // An original that is not converted whole at its own size is what its
        // rendition looks like.
        let whole = match scrambled(&original, content_type, format, width, None) {
            Ok(whole) => {
                assert_eq!(whole.content_type, made.content_type, "{label}");
                assert_eq!(whole.puzzle, None, "{label}");
                decode(whole.content_type, &whole.bytes)
            }
            Err(Error::DeliverAsStored { .. }) => decode(content_type, &original),
            Err(error) => panic!("{label}: {error}"),
        };
        assert_eq!(
            (page.width, page.height),
            (whole.width, whole.height),
            "{label}"
        );
        let difference = page.difference(&whole);
        assert!(difference < 1.5, "{label}: {difference}");
    }
}

#[test]
fn an_atlas_keeps_the_range_of_a_master() {
    let part = Rect {
        x: 8,
        y: 4,
        width: 40,
        height: 30,
    };
    let rendered = |name: &str, puzzle_seed| {
        let cut = Cut {
            part,
            width: NonZeroU32::new(40).expect("not zero"),
            height: NonZeroU32::new(30).expect("not zero"),
            quality: Quality::new(100),
            puzzle_seed,
        };
        let (limits, cancellation) = (Limits::default(), Cancellation::default());
        render_part(&fixture(name), PNG, &cut, &limits, &cancellation).expect("a rendition")
    };
    for name in ["hdr/pq-10bit.png", "hdr/hlg-10bit.png", "hdr/p3-12bit.png"] {
        let whole = rendered(name, None);
        assert_eq!(whole.puzzle, None, "{name}");
        let whole = Picture::of(&whole.bytes, AVIF);
        let made = rendered(name, Some(4));
        let puzzle = made.puzzle.expect("a puzzle");
        let atlas = Picture::of(&made.bytes, AVIF);
        assert_eq!((atlas.width, atlas.height), (made.width, made.height));
        assert_eq!(atlas.depth, whole.depth, "{name}");
        assert_eq!(atlas.code_points, whole.code_points, "{name}");
        assert_eq!(atlas.profile, whole.profile, "{name}");
        assert_eq!(atlas.channels, whole.channels, "{name}");
        let page = composed(
            &puzzle,
            &atlas.samples,
            atlas.width as usize,
            atlas.channels,
        );
        assert!(page == whole.samples, "{name}: other pixels");
    }
}

/// What the output cannot hold is no better cut into tiles.
#[test]
fn an_original_whose_colors_would_be_lost_is_left_as_stored() {
    let original = fixture("originals/cmyk.jpg");
    let made = scrambled(&original, JPEG, OutputFormat::JpegOrPng, 100, Some(1));
    assert!(matches!(made, Err(Error::DeliverAsStored { .. })));
    let original = fixture("originals/animation.gif");
    let made = scrambled(&original, "image/gif", OutputFormat::WebP, 0, Some(1));
    assert!(matches!(made, Err(Error::Animated { .. })));
}

#[test]
fn an_atlas_past_the_limit_on_pixels_is_refused() {
    let original = fixture("puzzle/page.png");
    let maximum = 150 * 97;
    let limits = Limits {
        pixels: maximum,
        ..Limits::default()
    };
    let made = |puzzle_seed| {
        let transform = Transform {
            puzzle_seed,
            ..Transform::new(OutputFormat::WebP)
        };
        convert(
            &original,
            PNG,
            &transform,
            &limits,
            &Cancellation::default(),
        )
    };
    assert!(made(None).is_ok());
    let limit = Limit::Pixels;
    assert_eq!(made(Some(1)), Err(Error::LimitExceeded { limit, maximum }));
}
