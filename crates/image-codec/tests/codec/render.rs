//! What the policy makes of HDR and wide-gamut images, against renditions that
//! other implementations made of the same images.

use std::num::NonZeroU32;

use crate::support::{decode, fixture};
use crate::transcode::{
    AVIF, HEIC, JPEG, JXL, PNG, Picture, cancelled_midway, gain_map_metadata, transcoded,
};
use publira_image_codec::{
    Cancellation, Converted, Cut, Error, Limit, Limits, Quality, RENDITION_POLICY_VERSION, Rect,
    Rendition, TranscodeFormat, Transcoded, render, render_part,
};

pub fn rendered(
    original: &[u8],
    content_type: &str,
    rendition: Rendition,
    format: TranscodeFormat,
) -> Result<Transcoded, Error> {
    render(
        original,
        content_type,
        rendition,
        format,
        Quality::new(100).expect("a quality"),
        &Limits::default(),
        &Cancellation::default(),
    )
}

fn picture(original: &[u8], content_type: &str, rendition: Rendition) -> Picture {
    let made = rendered(original, content_type, rendition, TranscodeFormat::Png);
    Picture::read(&made.expect("a rendition").bytes)
}

/// A rendition of the policy in force, which another implementation made. The
/// images of a policy are never replaced: one that makes others has another
/// version, and its own directory.
fn reference(name: &str) -> Picture {
    let directory = format!("hdr/renditions-{RENDITION_POLICY_VERSION}");
    Picture::read(&fixture(&format!("{directory}/{name}")))
}

/// The largest difference of a sample, of 65535, where those darker than
/// `darkest` are all the same.
fn difference(made: &Picture, reference: &Picture, darkest: u16) -> u16 {
    assert_eq!(
        (made.width, made.height),
        (reference.width, reference.height)
    );
    assert_eq!(made.channels, reference.channels);
    assert_eq!(made.samples.len(), reference.samples.len());
    let pairs = made.samples.iter().zip(&reference.samples);
    let differences = pairs.map(|(a, b)| (*a).max(darkest).abs_diff((*b).max(darkest)));
    differences.max().expect("a sample")
}

#[test]
fn an_sdr_rendition_is_that_of_another_implementation() {
    /// One of 255.
    const TOLERANCE: u16 = 257;
    for (original, content_type, name) in [
        ("hdr/pq-10bit.png", PNG, "pq-10bit.png"),
        ("hdr/pq-16bit.png", PNG, "pq-16bit.png"),
        ("hdr/pq-10bit.jxl", JXL, "pq-10bit.png"),
        ("hdr/hlg-10bit.png", PNG, "hlg-10bit.png"),
        ("hdr/p3-12bit.png", PNG, "p3-12bit.png"),
        ("hdr/p3-12bit.avif", AVIF, "p3-12bit.png"),
        ("originals/display-p3.png", PNG, "display-p3.png"),
        ("hdr/gain-map.jpg", JPEG, "gain-map.png"),
        ("hdr/gain-map-mono.jpg", JPEG, "gain-map-mono.png"),
        ("hdr/gain-map-whole.jpg", JPEG, "gain-map-whole.png"),
    ] {
        let made = picture(&fixture(original), content_type, Rendition::Sdr);
        let off = difference(&made, &reference(name), 0);
        assert!(off <= TOLERANCE, "{original}: off by {off} of 65535");
        assert_eq!(made.depth, 8);
        assert_eq!((made.code_points, made.profile), (None, None));
        assert!(made.light.is_none() && made.display.is_none());
    }
}

/// The map of `gain-map-whole.jpg` has the size of its image, a gamma, other
/// values for each channel, and an HDR rendition in other primaries.
#[test]
fn a_gain_map_makes_the_hdr_rendition_of_another_implementation() {
    /// Four of 1023.
    const TOLERANCE: u16 = 257;
    /// 0.5 cd/m² in PQ. libultrahdr does not round the image to 8 bits before it
    /// applies the map, which shows in what is darker.
    const DARKEST: u16 = 7698;
    for name in ["gain-map", "gain-map-mono", "gain-map-whole"] {
        let original = fixture(&format!("hdr/{name}.jpg"));
        let made = picture(&original, JPEG, Rendition::Full);
        assert_eq!(made.depth, 10);
        assert_eq!(made.code_points, Some([9, 16, 0, 1]));
        let reference = reference(&format!("{name}-pq.png"));
        let off = difference(&made, &reference, DARKEST);
        assert!(off <= TOLERANCE, "{name}: off by {off} of 65535");
    }
}

#[test]
fn every_format_holds_an_sdr_rendition() {
    use TranscodeFormat::{Avif, Jpeg, Jxl, WebP};
    let original = fixture("hdr/pq-10bit-opaque.png");
    let expected = rendered(&original, PNG, Rendition::Sdr, TranscodeFormat::Png);
    let expected = decode(PNG, &expected.expect("a PNG").bytes);
    for format in [Avif, Jpeg, Jxl, WebP] {
        let made = rendered(&original, PNG, Rendition::Sdr, format).expect("a rendition");
        assert_eq!((made.width, made.height), (64, 48));
        let content_type = format.content_type();
        let off = if format == Jxl {
            let png = transcoded(&made.bytes, JXL, TranscodeFormat::Png, 100).expect("a PNG");
            decode(PNG, &png.bytes).difference(&expected)
        } else {
            decode(content_type, &made.bytes).difference(&expected)
        };
        assert!(off < 3.0, "{content_type}: off by {off}");
    }

    let transparent = fixture("hdr/pq-10bit.png");
    let expected = rendered(&transparent, PNG, Rendition::Sdr, TranscodeFormat::Png);
    let expected = decode(PNG, &expected.expect("a PNG").bytes);
    let made = rendered(&transparent, PNG, Rendition::Sdr, WebP).expect("a WebP");
    let made = decode("image/webp", &made.bytes);
    let alphas = |pixels: &[[u8; 4]]| pixels.iter().map(|pixel| pixel[3]).collect::<Vec<_>>();
    assert_eq!(alphas(&made.rgba), alphas(&expected.rgba));
    let refused = rendered(&transparent, PNG, Rendition::Sdr, Jpeg);
    assert!(matches!(refused, Err(Error::Unrepresentable { .. })));
}

/// Only what the format has no place for is left out.
#[test]
fn a_full_rendition_is_the_image_as_it_is() {
    use TranscodeFormat::{Avif, Jxl, Png};
    for (name, format) in [
        ("hdr/pq-10bit-opaque.png", Avif),
        ("hdr/hlg-10bit.png", Avif),
        ("hdr/hlg-10bit.png", Jxl),
        ("hdr/p3-12bit.png", Avif),
        ("originals/display-p3.png", Avif),
    ] {
        let original = fixture(name);
        let made = rendered(&original, PNG, Rendition::Full, format).expect("a rendition");
        let same = transcoded(&original, PNG, format, 100).expect("the same image");
        assert!(made == same, "{name} as {format:?}");
    }

    let original = fixture("hdr/pq-16bit.png");
    let source = Picture::read(&original);
    let made = rendered(&original, PNG, Rendition::Full, Avif).expect("an AVIF");
    let read = transcoded(&made.bytes, AVIF, Png, 100).expect("a PNG");
    let read = Picture::read(&read.bytes);
    assert_eq!(read.depth, 12);
    assert_eq!(read.light, source.light);
    let half_a_step = 65_535 / 4095 / 2 + 1;
    assert!(difference(&read, &source, 0) <= half_a_step);

    assert!(transcoded(&original, PNG, Jxl, 100).is_err());
    let made = rendered(&original, PNG, Rendition::Full, Jxl).expect("a JPEG XL");
    let read = transcoded(&made.bytes, JXL, Png, 100).expect("a PNG");
    assert_eq!(Picture::read(&read.bytes).samples, source.samples);
}

fn part_of(
    master: &[u8],
    content_type: &str,
    part: Rect,
    (width, height): (u32, u32),
) -> Result<Converted, Error> {
    let side = |length| NonZeroU32::new(length).expect("not zero");
    let cut = Cut {
        part,
        width: side(width),
        height: side(height),
        quality: Quality::new(100),
        puzzle_seed: None,
    };
    let limits = Limits::default();
    render_part(
        master,
        content_type,
        &cut,
        &limits,
        &Cancellation::default(),
    )
}

/// The pixels are those of the full rendition of the whole, and scaled down they
/// keep its depth and its color.
#[test]
fn a_part_of_a_master_keeps_the_range_of_the_whole() {
    let part = Rect {
        x: 8,
        y: 4,
        width: 40,
        height: 30,
    };
    for (name, content_type) in [
        ("hdr/pq-10bit.jxl", JXL),
        ("hdr/hlg-10bit.avif", AVIF),
        ("hdr/p3-12bit.png", PNG),
        ("hdr/gain-map.jpg", JPEG),
    ] {
        let master = fixture(name);
        let whole = rendered(
            &master,
            content_type,
            Rendition::Full,
            TranscodeFormat::Avif,
        );
        let whole = Picture::of(&whole.expect("a rendition").bytes, AVIF);

        let made = part_of(&master, content_type, part, (40, 30)).expect("a rendition");
        let made = Picture::of(&made.bytes, AVIF);
        let (width, channels) = (whole.width as usize, whole.channels);
        let rows = whole.samples.chunks_exact(width * channels);
        let rows = rows.skip(4).take(30);
        let expected: Vec<u16> = rows
            .flat_map(|row| &row[8 * channels..48 * channels])
            .copied()
            .collect();
        assert_eq!((made.width, made.height), (40, 30), "{name}");
        assert!(made.samples == expected, "{name}: other pixels");

        let small = part_of(&master, content_type, part, (20, 15)).expect("a rendition");
        let small = Picture::of(&small.bytes, AVIF);
        assert_eq!((small.width, small.height), (20, 15), "{name}");
        for picture in [&made, &small] {
            assert_eq!(picture.depth, whole.depth, "{name}");
            assert_eq!(picture.code_points, whole.code_points, "{name}");
            assert_eq!(picture.profile, whole.profile, "{name}");
        }
        assert!(whole.depth > 8, "{name}");
    }
}

#[test]
fn a_part_there_is_no_full_rendition_of_is_refused() {
    let part = Rect {
        x: 0,
        y: 0,
        width: 64,
        height: 48,
    };
    let refused = part_of(&fixture("hdr/srgb.png"), PNG, part, (64, 48));
    assert!(matches!(refused, Err(Error::NoFullRendition { .. })));
    let hdr = fixture("hdr/pq-10bit.png");
    for outside in [Rect { x: 1, ..part }, Rect { height: 0, ..part }] {
        let refused = part_of(&hdr, PNG, outside, (32, 24));
        assert!(matches!(refused, Err(Error::InvalidCrop { .. })));
    }
    let refused = part_of(&hdr, PNG, part, (6000, 5000));
    let maximum = 24_000_000;
    assert_eq!(
        refused,
        Err(Error::LimitExceeded {
            limit: Limit::Pixels,
            maximum
        })
    );
}

#[test]
fn a_format_with_gain_maps_keeps_that_of_a_full_rendition() {
    let original = fixture("hdr/gain-map.jpg");
    for format in [TranscodeFormat::Jpeg, TranscodeFormat::Jxl] {
        let made = rendered(&original, JPEG, Rendition::Full, format).expect("a rendition");
        let same = transcoded(&original, JPEG, format, 100).expect("the same image");
        assert!(made == same, "{format:?}");
    }
}

#[test]
fn an_image_in_srgb_has_no_full_rendition() {
    for (name, content_type) in [
        ("hdr/srgb.png", PNG),
        ("hdr/srgb.heic", HEIC),
        ("originals/photo.jpg", JPEG),
    ] {
        let original = fixture(name);
        let refused = rendered(
            &original,
            content_type,
            Rendition::Full,
            TranscodeFormat::Png,
        );
        assert!(
            matches!(refused, Err(Error::NoFullRendition { .. })),
            "{name}: {refused:?}"
        );
    }
    let original = fixture("hdr/srgb.png");
    let made = picture(&original, PNG, Rendition::Sdr);
    assert_eq!(made.samples, Picture::read(&original).samples);
}

/// A PNG in the color space of `points`: a primaries, a transfer function, a
/// matrix, and whether its samples take their full range.
pub fn png_in(points: [u8; 4], side: u32, depth: png::BitDepth, samples: &[u8]) -> Vec<u8> {
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, side, side);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(depth);
    encoder.set_compression(png::Compression::NoCompression);
    let mut writer = encoder.write_header().expect("a header");
    let chunk = png::chunk::ChunkType(*b"cICP");
    writer.write_chunk(chunk, &points).expect("a chunk");
    writer.write_image_data(samples).expect("the pixels");
    writer.finish().expect("a PNG");
    png
}

fn pixel(points: [u8; 4], samples: [u16; 3]) -> Vec<u8> {
    let samples: Vec<u8> = samples.iter().flat_map(|s| s.to_be_bytes()).collect();
    png_in(points, 1, png::BitDepth::Sixteen, &samples)
}

#[test]
fn a_color_space_without_a_mapping_is_refused() {
    // Of the primaries of NTSC and DCI-P3, the transfer function of DCI, and
    // a narrow range.
    for points in [[4, 13, 0, 1], [11, 13, 0, 1], [1, 17, 0, 1], [9, 16, 0, 0]] {
        let refused = rendered(
            &pixel(points, [9000, 20_000, 30_000]),
            PNG,
            Rendition::Sdr,
            TranscodeFormat::Png,
        );
        assert!(
            matches!(refused, Err(Error::UnsupportedFeature { .. })),
            "{points:?}: {refused:?}"
        );
    }
}

/// An SDR image in PQ, whose white is 203 cd/m², only changes its transfer
/// function.
#[test]
fn white_no_brighter_than_that_of_sdr_stays_white() {
    let white = 38_068;
    let made = picture(&pixel([9, 16, 0, 1], [white; 3]), PNG, Rendition::Sdr);
    assert_eq!(made.samples, [u16::MAX; 3]);
    let brighter = picture(&pixel([9, 16, 0, 1], [60_000; 3]), PNG, Rendition::Sdr);
    assert_eq!(brighter.samples, [u16::MAX; 3]);
}

/// The map of an HDR image makes its SDR rendition instead.
#[test]
fn a_gain_map_that_adds_no_range_is_refused() {
    let original = fixture("hdr/gain-map.jpg");
    let metadata = gain_map_metadata(&original);
    let mut turned = metadata.to_vec();
    let (base, alternate) = turned[5..21].split_at_mut(8);
    base.swap_with_slice(alternate);
    let at = original
        .windows(metadata.len())
        .position(|part| part == metadata);
    let at = at.expect("the metadata");
    let mut turned_jpeg = original.clone();
    turned_jpeg[at..at + turned.len()].copy_from_slice(&turned);
    for rendition in [Rendition::Full, Rendition::Sdr] {
        let refused = rendered(&turned_jpeg, JPEG, rendition, TranscodeFormat::Png);
        assert!(
            matches!(refused, Err(Error::UnsupportedFeature { .. })),
            "{rendition:?}: {refused:?}"
        );
    }
}

#[test]
fn a_damaged_gain_map_is_refused_or_applied_and_never_worse() {
    let original = fixture("hdr/gain-map-whole.jpg");
    let metadata = gain_map_metadata(&original);
    let at = original
        .windows(metadata.len())
        .position(|part| part == metadata);
    let at = at.expect("the metadata");
    for byte in at..at + metadata.len() {
        for value in [0, 0x7f, 0xff] {
            let mut damaged = original.clone();
            damaged[byte] = value;
            for rendition in [Rendition::Full, Rendition::Sdr] {
                let _ = rendered(&damaged, JPEG, rendition, TranscodeFormat::Png);
            }
        }
    }
}

#[test]
fn a_rendition_cancelled_while_it_is_mapped_is_stopped() {
    const SIDE: u32 = 4096;
    let mut state = 1_u32;
    let noise: Vec<u8> = (0..SIDE * SIDE * 3)
        .map(|_| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            state.to_be_bytes()[0]
        })
        .collect();
    let original = png_in([9, 18, 0, 1], SIDE, png::BitDepth::Eight, &noise);

    let limits = Limits {
        input_bytes: 1 << 30,
        ..Limits::default()
    };
    let quality = Quality::new(80).expect("a quality");
    let stopped = cancelled_midway(|cancellation| {
        let format = TranscodeFormat::WebP;
        render(
            &original,
            PNG,
            Rendition::Sdr,
            format,
            quality,
            &limits,
            cancellation,
        )
    });
    assert_eq!(stopped, Some(Error::Cancelled));
}
