//! What an image keeps on its way through each format with HDR in it, and what
//! is refused rather than lost. The fixtures were made by other encoders than
//! the ones under test, of the PNG beside them.

use std::io::Cursor;
use std::thread;
use std::time::Duration;

use crate::support::fixture;
use publira_image_codec::{
    Cancellation, Error, InputFormat, Limit, Limits, OutputFormat, Quality, TranscodeFormat,
    Transcoded, Transform, convert, episode_preview, transcode, verify_codecs,
};

pub const AVIF: &str = "image/avif";
pub const HEIC: &str = "image/heic";
pub const JPEG: &str = "image/jpeg";
pub const JXL: &str = "image/jxl";
pub const PNG: &str = "image/png";

pub fn hdr(name: &str) -> Vec<u8> {
    fixture(&format!("hdr/{name}"))
}

pub fn transcoded(
    original: &[u8],
    content_type: &str,
    format: TranscodeFormat,
    quality: u8,
) -> Result<Transcoded, Error> {
    transcode(
        original,
        content_type,
        format,
        Quality::new(quality).expect("a quality"),
        &Limits::default(),
        &Cancellation::default(),
    )
}

/// Everything a PNG says that decides how it looks.
#[derive(Debug, PartialEq)]
pub struct Picture {
    pub width: u32,
    pub height: u32,
    /// Of 16 bits a channel.
    pub samples: Vec<u16>,
    pub channels: usize,
    pub depth: u8,
    pub code_points: Option<[u8; 4]>,
    pub profile: Option<Vec<u8>>,
    pub light: Option<png::ContentLightLevelInfo>,
    pub display: Option<png::MasteringDisplayColorVolume>,
}

impl Picture {
    pub fn read(png: &[u8]) -> Self {
        let mut reader = png::Decoder::new(Cursor::new(png))
            .read_info()
            .expect("a PNG");
        let mut buffer = vec![0; reader.output_buffer_size().expect("a size")];
        reader.next_frame(&mut buffer).expect("its pixels");
        let info = reader.info();
        let samples = match info.bit_depth {
            png::BitDepth::Sixteen => {
                let (samples, _) = buffer.as_chunks::<2>();
                samples.iter().map(|s| u16::from_be_bytes(*s)).collect()
            }
            _ => buffer.iter().map(|s| u16::from(*s) * 257).collect(),
        };
        let points = info.coding_independent_code_points;
        Self {
            width: info.width,
            height: info.height,
            samples,
            channels: info.color_type.samples(),
            depth: match info.bit_depth {
                png::BitDepth::Sixteen => info.sbit.as_ref().map_or(16, |bits| bits[0]),
                _ => 8,
            },
            code_points: points.map(|points| {
                [
                    points.color_primaries,
                    points.transfer_function,
                    points.matrix_coefficients,
                    u8::from(points.is_video_full_range_image),
                ]
            }),
            profile: info.icc_profile.as_ref().map(|profile| profile.to_vec()),
            light: info.content_light_level,
            display: info.mastering_display_color_volume,
        }
    }

    pub fn of(original: &[u8], content_type: &str) -> Self {
        let made = transcoded(original, content_type, TranscodeFormat::Png, 100);
        Self::read(&made.expect("a PNG").bytes)
    }

    /// Asserts that everything but the samples is the same, and that those are
    /// within `tolerance`, on a mean, of the whole range.
    pub fn assert_close(&self, other: &Self, tolerance: f64) {
        assert_eq!((self.width, self.height), (other.width, other.height));
        assert_eq!(self.channels, other.channels);
        assert_eq!(self.depth, other.depth);
        assert_eq!(self.code_points, other.code_points);
        assert_eq!(self.samples.len(), other.samples.len());
        let pairs = self.samples.iter().zip(&other.samples);
        let total: f64 = pairs.map(|(a, b)| f64::from(a.abs_diff(*b))).sum();
        #[expect(clippy::cast_precision_loss, reason = "a few thousand samples")]
        let mean = total / self.samples.len() as f64 / f64::from(u16::MAX);
        assert!(mean <= tolerance, "off by {mean}, not at most {tolerance}");
    }
}

#[test]
fn the_native_codecs_are_the_expected_ones() {
    verify_codecs().expect("the expected codecs");
}

#[test]
fn an_image_of_another_encoder_is_read_at_its_depth_and_in_its_color() {
    for (name, content_type, source, tolerance) in [
        ("pq-10bit.heic", HEIC, "pq-10bit.png", 0.01),
        ("srgb.heic", HEIC, "srgb.png", 0.02),
        ("hlg-10bit.avif", AVIF, "hlg-10bit.png", 0.01),
        ("p3-12bit.avif", AVIF, "p3-12bit.png", 0.0),
        ("pq-10bit.jxl", JXL, "pq-10bit.png", 0.0),
        ("pq-10bit-lossy.jxl", JXL, "pq-10bit-opaque.png", 0.015),
    ] {
        println!("{name}");
        let mut source = Picture::read(&hdr(source));
        let read = Picture::of(&hdr(name), content_type);
        if source.code_points.is_none() {
            source.code_points = Some([1, 13, 0, 1]);
        }
        read.assert_close(&source, tolerance);
    }
    let light = Picture::of(&hdr("pq-10bit.heic"), HEIC).light;
    let light = light.expect("the content light level");
    assert_eq!(light.max_content_light_level, 10_000_000);
    assert_eq!(light.max_frame_average_light_level, 4_000_000);
}

/// The container of this one states its light levels but no color space.
#[test]
fn the_code_points_of_the_coded_image_are_read_when_its_container_has_none() {
    let mut original = hdr("pq-10bit.heic");
    let at = position(&original, b"colr", 0);
    original[at..at + 4].copy_from_slice(b"free");
    let read = Picture::of(&original, HEIC);
    assert_eq!(read.code_points, Some([9, 16, 0, 1]));
    assert!(read.light.is_some());
}

/// A PNG of one pixel with a `gAMA` and a `cHRM` chunk.
fn png_with(gamma: Option<u32>, primaries: Option<[u32; 8]>) -> Vec<u8> {
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, 1, 1);
    encoder.set_color(png::ColorType::Rgb);
    let scaled = png::ScaledFloat::from_scaled;
    if let Some(gamma) = gamma {
        encoder.set_source_gamma(scaled(gamma));
    }
    if let Some(values) = primaries {
        let [wx, wy, rx, ry, gx, gy, bx, by] = values.map(scaled);
        encoder.set_source_chromaticities(png::SourceChromaticities {
            white: (wx, wy),
            red: (rx, ry),
            green: (gx, gy),
            blue: (bx, by),
        });
    }
    let mut writer = encoder.write_header().expect("a header");
    writer.write_image_data(&[200, 100, 50]).expect("a pixel");
    writer.finish().expect("a PNG");
    png
}

#[test]
fn a_gamma_and_primaries_are_read_when_they_are_those_of_srgb() {
    const SRGB: [u32; 8] = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000];
    const ADOBE_RGB: [u32; 8] = [31270, 32900, 64000, 33000, 21000, 71000, 15000, 6000];
    for (gamma, primaries, is_read) in [
        (Some(45_455), Some(SRGB), true),
        (Some(45_455), None, true),
        (None, Some(SRGB), true),
        (Some(100_000), None, false),
        (Some(45_455), Some(ADOBE_RGB), false),
        (None, Some(ADOBE_RGB), false),
    ] {
        let made = transcoded(&png_with(gamma, primaries), PNG, TranscodeFormat::Png, 100);
        if is_read {
            assert!(made.is_ok(), "{gamma:?} {primaries:?}: {made:?}");
        } else {
            assert!(
                matches!(made, Err(Error::UnsupportedFeature { .. })),
                "{gamma:?} {primaries:?}: {made:?}"
            );
        }
    }
}

#[test]
fn the_highest_quality_keeps_every_sample_and_all_that_describes_them() {
    use TranscodeFormat::{Avif, Jxl, Png};
    for (source, format) in [
        ("hdr/pq-16bit.png", Png),
        ("hdr/pq-10bit.png", Png),
        ("hdr/pq-10bit.png", Avif),
        ("hdr/pq-10bit-opaque.png", Avif),
        ("hdr/pq-10bit-opaque.png", Jxl),
        ("hdr/hlg-10bit.png", Avif),
        ("hdr/hlg-10bit.png", Jxl),
        ("hdr/p3-12bit.png", Avif),
        ("hdr/p3-12bit.png", Jxl),
        ("originals/display-p3.png", Avif),
        ("originals/display-p3.png", Jxl),
        ("originals/display-p3.png", Png),
    ] {
        println!("{source} as {format:?}");
        let original = fixture(source);
        let made = transcoded(&original, PNG, format, 100).expect("a transcoded image");
        let mut back = Picture::of(&made.bytes, format.content_type());
        let mut expected = Picture::read(&original);
        if expected.profile.is_none() && expected.code_points.is_none() {
            expected.code_points = back.code_points.take();
        }
        assert!(back == expected, "{source} as {format:?} is another image");
    }
}

#[test]
fn sixteen_bits_go_through_a_jpeg_xl() {
    let original = fixture("originals/gray16.png");
    let source = Picture::of(&original, PNG);
    let made = transcoded(&original, PNG, TranscodeFormat::Jxl, 100).expect("a JPEG XL");
    let back = Picture::of(&made.bytes, JXL);
    assert_eq!(back.depth, 16);
    assert_eq!(back.samples, source.samples);
}

#[test]
fn a_lower_quality_loses_detail_alone() {
    for (source, format) in [
        ("pq-10bit.png", TranscodeFormat::Avif),
        ("hlg-10bit.png", TranscodeFormat::Avif),
        ("hlg-10bit.png", TranscodeFormat::Jxl),
        ("p3-12bit.png", TranscodeFormat::Jxl),
    ] {
        println!("{source} as {format:?}");
        let original = hdr(source);
        let made = transcoded(&original, PNG, format, 60).expect("a transcoded image");
        let made = Picture::of(&made.bytes, format.content_type());
        let original = Picture::read(&original);
        assert!(made.samples != original.samples);
        made.assert_close(&original, 0.02);
        assert_eq!(
            (made.light, made.display),
            (original.light, original.display)
        );
    }
}

#[test]
fn a_color_profile_is_kept_by_every_format() {
    let original = fixture("originals/photo-display-p3.jpg");
    let expected = Picture::of(&original, JPEG);
    assert!(expected.profile.is_some());
    for format in [
        TranscodeFormat::Avif,
        TranscodeFormat::Jxl,
        TranscodeFormat::Jpeg,
    ] {
        println!("{format:?}");
        let made = transcoded(&original, JPEG, format, 95).expect("a transcoded image");
        let back = Picture::of(&made.bytes, format.content_type());
        back.assert_close(&expected, 0.01);
        // libjxl writes one that amounts to primaries and a curve as those.
        let is_kept = back.profile == expected.profile;
        assert!(is_kept || format == TranscodeFormat::Jxl, "another profile");
    }
}

#[test]
fn an_image_turned_by_its_container_comes_out_upright() {
    let source = Picture::read(&hdr("hlg-10bit.png"));
    let turned = Picture::of(&hdr("hlg-10bit-turned.heic"), HEIC);
    assert_eq!((turned.width, turned.height), (source.height, source.width));
    // Clockwise, so the top right corner was the top left one.
    let [corner, top_left] = [
        &turned.samples[(turned.width as usize - 1) * 3..][..3],
        &source.samples[..3],
    ];
    for (sample, expected) in corner.iter().zip(top_left) {
        assert!(
            sample.abs_diff(*expected) < 2000,
            "{corner:?} was {top_left:?}"
        );
    }

    for (name, content_type) in [("orientation-6.jpg", JPEG), ("orientation-6.png", PNG)] {
        let original = fixture(&format!("originals/{name}"));
        let made = transcoded(&original, content_type, TranscodeFormat::Avif, 80).expect("an AVIF");
        assert_eq!((made.width, made.height), (80, 120), "{name}");
        let back = Picture::of(&made.bytes, AVIF);
        assert_eq!((back.width, back.height), (80, 120), "{name}");
    }
}

const ISO: &[u8] = b"urn:iso:std:iso:ts:21496:-1\0";

/// Where `needle` first is after `start`.
pub fn position(bytes: &[u8], needle: &[u8], start: usize) -> usize {
    let found = bytes[start..]
        .windows(needle.len())
        .position(|part| part == needle);
    start + found.unwrap_or_else(|| panic!("no {}", String::from_utf8_lossy(needle)))
}

/// The metadata of the gain map of a JPEG: what follows the second mark, the
/// first being that of the image itself.
pub fn gain_map_metadata(jpeg: &[u8]) -> &[u8] {
    let first = position(jpeg, ISO, 0);
    let second = position(jpeg, ISO, first + 1);
    let length = u16::from_be_bytes([jpeg[second - 2], jpeg[second - 1]]);
    &jpeg[second + ISO.len()..second - 2 + usize::from(length)]
}

#[test]
fn a_gain_map_goes_from_a_jpeg_to_a_jpeg_xl_and_back() {
    for name in ["gain-map.jpg", "gain-map-mono.jpg"] {
        println!("{name}");
        let original = hdr(name);
        let metadata = gain_map_metadata(&original);
        let jxl = transcoded(&original, JPEG, TranscodeFormat::Jxl, 100).expect("a JPEG XL");
        position(&jxl.bytes, b"jhgm", 0);
        position(&jxl.bytes, metadata, 0);

        let jpeg = transcoded(&jxl.bytes, JXL, TranscodeFormat::Jpeg, 100).expect("a JPEG");
        assert_eq!(gain_map_metadata(&jpeg.bytes), metadata);
        // Without loss from here on, so the same gain map is in it.
        let again = transcoded(&jpeg.bytes, JPEG, TranscodeFormat::Jxl, 100).expect("a JPEG XL");
        position(&again.bytes, metadata, 0);
    }
}

/// The format before ISO 21496-1 has the same values in XMP.
#[test]
fn a_gain_map_described_by_xmp_alone_is_read() {
    let original = hdr("gain-map.jpg");
    let mut xmp_alone = original.clone();
    let mut at = 0;
    while let Some(found) = xmp_alone[at..]
        .windows(ISO.len())
        .position(|part| part == ISO)
    {
        at += found;
        xmp_alone[at] = b'x';
    }
    let made = transcoded(&xmp_alone, JPEG, TranscodeFormat::Jpeg, 95).expect("a JPEG");
    let (made, expected) = (
        values(gain_map_metadata(&made.bytes)),
        values(gain_map_metadata(&original)),
    );
    assert_eq!(made.len(), expected.len());
    for (made, expected) in made.iter().zip(&expected) {
        assert!((made - expected).abs() < 1e-3, "{made}, not {expected}");
    }
}

/// The numbers in the metadata of a gain map of three channels, each with a
/// denominator of its own or one for all.
fn values(metadata: &[u8]) -> Vec<f64> {
    let (words, _) = metadata[5..].as_chunks::<4>();
    let words = words
        .iter()
        .map(|word| f64::from(i32::from_be_bytes(*word)));
    let words: Vec<f64> = words.collect();
    if metadata[4] & 0x08 == 0 {
        let (pairs, _) = words.as_chunks::<2>();
        return pairs.iter().map(|[over, under]| over / under).collect();
    }
    words[1..].iter().map(|word| word / words[0]).collect()
}

#[test]
fn what_a_format_does_not_hold_is_refused() {
    use TranscodeFormat::{Avif, Jpeg, Jxl, Png, WebP};
    for (name, content_type, format) in [
        ("hdr/pq-16bit.png", PNG, Avif),
        ("hdr/pq-10bit.png", PNG, Jxl),
        ("hdr/pq-10bit-opaque.png", PNG, Jpeg),
        ("originals/transparent.png", PNG, Jpeg),
        ("hdr/gain-map.jpg", JPEG, Avif),
        ("hdr/gain-map.jpg", JPEG, Png),
        ("hdr/gain-map.jpg", JPEG, WebP),
        ("hdr/hlg-10bit.png", PNG, WebP),
    ] {
        let refused = transcoded(&fixture(name), content_type, format, 80);
        let expected = format.content_type();
        assert!(
            matches!(&refused, Err(Error::Unrepresentable { content_type, .. }) if *content_type == expected),
            "{name} as {format:?}: {refused:?}"
        );
    }
}

#[test]
fn what_is_not_read_of_an_original_is_refused() {
    for (name, content_type) in [
        ("hdr/gain-map.avif", AVIF),
        ("hdr/apple-gain-map.heic", HEIC),
        ("hdr/premultiplied.avif", AVIF),
        ("originals/gray-profile.jpg", JPEG),
    ] {
        let refused = transcoded(&fixture(name), content_type, TranscodeFormat::Png, 80);
        assert!(
            matches!(refused, Err(Error::UnsupportedFeature { .. })),
            "{name}: {refused:?}"
        );
    }
    for (name, content_type) in [
        ("hdr/sequence.avif", AVIF),
        ("hdr/animation.jxl", JXL),
        ("originals/animation.png", PNG),
    ] {
        let refused = transcoded(&fixture(name), content_type, TranscodeFormat::Png, 80);
        assert!(
            matches!(refused, Err(Error::Animated { .. })),
            "{name}: {refused:?}"
        );
    }
}

#[test]
fn only_the_named_formats_are_taken_and_only_by_their_own_names() {
    for (name, content_type) in [
        ("hdr/pq-10bit.heic", AVIF),
        ("hdr/hlg-10bit.avif", HEIC),
        ("hdr/pq-10bit.jxl", PNG),
        ("hdr/pq-10bit.heic", "image/heif"),
        ("originals/photo.webp", "image/webp"),
        ("originals/still.gif", "image/gif"),
    ] {
        let refused = transcoded(&fixture(name), content_type, TranscodeFormat::Png, 80);
        assert!(
            matches!(refused, Err(Error::UnsupportedFormat { .. })),
            "{name} as {content_type}: {refused:?}"
        );
    }
}

/// No image is stored as one of these but as a master, which is converted by
/// another operation, and an AVIF is no page.
#[test]
fn image_delivery_takes_no_new_format_but_an_avif() {
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    for (name, content_type, format) in [
        ("srgb.heic", HEIC, InputFormat::Heic),
        ("hlg-10bit.avif", AVIF, InputFormat::Avif),
        ("pq-10bit.jxl", JXL, InputFormat::Jxl),
    ] {
        let image = hdr(name);
        let transform = Transform::new(OutputFormat::WebP);
        let mut refusals = vec![episode_preview(&image, &limits, &cancellation).err()];
        if format != InputFormat::Avif {
            refusals.push(convert(&image, content_type, &transform, &limits, &cancellation).err());
        }
        for refusal in refusals {
            assert!(
                matches!(&refusal, Some(Error::UnsupportedFormat { sniffed, .. }) if *sniffed == Some(format)),
                "{name}: {refusal:?}"
            );
        }
    }
}

pub const NEW: [(&str, &str); 6] = [
    ("pq-10bit.heic", HEIC),
    ("hlg-10bit.avif", AVIF),
    ("p3-12bit.avif", AVIF),
    ("pq-10bit.jxl", JXL),
    ("pq-10bit-lossy.jxl", JXL),
    ("gain-map.jpg", JPEG),
];

#[test]
fn an_image_past_a_limit_is_refused() {
    let default = Limits::default();
    for (name, content_type) in NEW {
        let image = hdr(name);
        for (limit, limits) in [
            (
                Limit::InputBytes,
                Limits {
                    input_bytes: 100,
                    ..default
                },
            ),
            (
                Limit::Width,
                Limits {
                    width: 63,
                    ..default
                },
            ),
            (
                Limit::Height,
                Limits {
                    height: 47,
                    ..default
                },
            ),
            (
                Limit::Pixels,
                Limits {
                    pixels: 64 * 48 - 1,
                    ..default
                },
            ),
            (
                Limit::DecodedBytes,
                Limits {
                    decoded_bytes: 9000,
                    ..default
                },
            ),
            (
                Limit::OutputBytes,
                Limits {
                    output_bytes: 200,
                    ..default
                },
            ),
        ] {
            let quality = Quality::new(80).expect("a quality");
            let format = TranscodeFormat::Jxl;
            let refused = transcode(
                &image,
                content_type,
                // One that holds the light levels of the HEIC.
                if content_type == HEIC {
                    TranscodeFormat::Avif
                } else {
                    format
                },
                quality,
                &limits,
                &Cancellation::default(),
            );
            assert!(
                matches!(&refused, Err(Error::LimitExceeded { limit: exceeded, .. }) if *exceeded == limit),
                "{name} past {limit:?}: {refused:?}"
            );
        }
    }
}

#[test]
fn a_color_profile_counts_against_the_limit_on_memory() {
    const LENGTH: u32 = 1 << 20;
    let mut profile = vec![0; LENGTH as usize];
    profile[..4].copy_from_slice(&LENGTH.to_be_bytes());
    profile[16..20].copy_from_slice(b"RGB ");
    profile[36..40].copy_from_slice(b"acsp");
    let mut info = png::Info::with_size(1, 1);
    info.color_type = png::ColorType::Rgb;
    info.bit_depth = png::BitDepth::Eight;
    info.icc_profile = Some(profile.into());
    let mut original = Vec::new();
    let encoder = png::Encoder::with_info(&mut original, info).expect("an encoder");
    let mut writer = encoder.write_header().expect("a header");
    writer.write_image_data(&[200, 100, 50]).expect("a pixel");
    writer.finish().expect("a PNG");

    let png = TranscodeFormat::Png;
    for format in [png, TranscodeFormat::Avif, TranscodeFormat::Jpeg] {
        let made = transcoded(&original, PNG, format, 80).expect("a transcoded image");
        let read = |decoded_bytes| {
            let limits = Limits {
                decoded_bytes,
                ..Limits::default()
            };
            let quality = Quality::new(80).expect("a quality");
            let cancellation = Cancellation::default();
            let content_type = format.content_type();
            transcode(
                &made.bytes,
                content_type,
                png,
                quality,
                &limits,
                &cancellation,
            )
        };
        let refused = read(u64::from(LENGTH) * 3 / 2);
        assert!(
            matches!(
                refused,
                Err(Error::LimitExceeded {
                    limit: Limit::DecodedBytes,
                    ..
                })
            ),
            "{format:?}: {refused:?}"
        );
        let kept = Picture::read(&read(u64::from(LENGTH) * 8).expect("a PNG").bytes).profile;
        assert_eq!(
            kept.map(|kept| kept.len()),
            Some(LENGTH as usize),
            "{format:?}"
        );
    }
}

#[test]
fn a_damaged_image_is_refused_or_read_and_never_worse() {
    for (name, content_type) in NEW {
        let whole = hdr(name);
        let made = |bytes: &[u8]| transcoded(bytes, content_type, TranscodeFormat::Jxl, 50);
        for length in (12..whole.len()).step_by(whole.len() / 40 + 1) {
            let cut = made(&whole[..length]);
            assert!(cut.is_err(), "{name} cut to {length} bytes: {cut:?}");
        }
        for at in (12..whole.len()).step_by(whole.len() / 200 + 1) {
            let mut damaged = whole.clone();
            damaged[at] ^= 0xff;
            let _ = made(&damaged);
        }
    }
}

#[test]
fn a_cancelled_conversion_stops() {
    let cancellation = Cancellation::default();
    cancellation.cancel();
    let stopped = transcode(
        &hdr("srgb.heic"),
        HEIC,
        TranscodeFormat::Png,
        Quality::new(80).expect("a quality"),
        &Limits::default(),
        &cancellation,
    );
    assert_eq!(stopped, Err(Error::Cancelled));
}

/// Cancels `convert` soon after it starts, and returns what it ends with.
pub fn cancelled_midway<T>(
    convert: impl FnOnce(&Cancellation) -> Result<T, Error>,
) -> Option<Error> {
    let cancellation = Cancellation::default();
    thread::scope(|scope| {
        scope.spawn(|| {
            thread::sleep(Duration::from_millis(100));
            cancellation.cancel();
        });
        convert(&cancellation).err()
    })
}

/// A PNG of noise, which takes an encoder far longer than it takes to decode.
fn noise(side: u32) -> Vec<u8> {
    let mut state = 1_u32;
    let samples: Vec<u8> = (0..side * side * 3)
        .map(|_| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            state.to_be_bytes()[0]
        })
        .collect();
    let mut original = Vec::new();
    let mut encoder = png::Encoder::new(&mut original, side, side);
    encoder.set_color(png::ColorType::Rgb);
    let mut writer = encoder.write_header().expect("a header");
    writer.write_image_data(&samples).expect("the pixels");
    writer.finish().expect("a PNG");
    original
}

#[test]
fn a_conversion_cancelled_while_it_encodes_is_stopped() {
    let limits = Limits {
        input_bytes: 1 << 30,
        ..Limits::default()
    };
    let small = noise(1024);
    // libjxl encodes the small one before it is cancelled.
    let large = noise(3072);
    for (original, format) in [
        (&small, TranscodeFormat::Avif),
        (&large, TranscodeFormat::Jxl),
    ] {
        let quality = Quality::new(90).expect("a quality");
        let stopped = cancelled_midway(|cancellation| {
            transcode(original, PNG, format, quality, &limits, cancellation)
        });
        assert_eq!(stopped, Some(Error::Cancelled), "{format:?}");
    }

    let jpeg = transcoded(&small, PNG, TranscodeFormat::Jpeg, 90).expect("a JPEG");
    let to_avif = Transform::new(OutputFormat::Avif);
    let stopped = cancelled_midway(|cancellation| {
        convert(&jpeg.bytes, JPEG, &to_avif, &limits, cancellation)
    });
    assert_eq!(stopped, Some(Error::Cancelled), "convert");
}
