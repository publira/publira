//! What is made of a stored AVIF, for a client that shows one and for one that
//! does not.

use std::num::NonZeroU32;

use crate::support::{Pixels, decode, fixture};
use publira_image_codec::{
    Cancellation, Converted, Error, InputFormat, Limit, Limits, OutputFormat, Quality,
    TranscodeFormat, Transform, convert,
};

const AVIF: &str = "image/avif";
const JPEG: &str = "image/jpeg";
const PNG: &str = "image/png";
const WEBP: &str = "image/webp";

/// Of 255. The reference is a WebP, which has half the chroma in each direction.
const TOLERANCE: f64 = 4.0;

/// At a quality that keeps the chroma of an image this small, so that a difference
/// is one of its colors or its geometry.
fn converted(
    avif: &[u8],
    format: OutputFormat,
    width: u32,
    limits: &Limits,
) -> Result<Converted, Error> {
    let transform = Transform {
        width: NonZeroU32::new(width),
        quality: Quality::new(95),
        ..Transform::new(format)
    };
    convert(avif, AVIF, &transform, limits, &Cancellation::default())
}

fn made(avif: &[u8], format: OutputFormat, width: u32) -> (&'static str, Pixels) {
    let made = converted(avif, format, width, &Limits::default());
    let made = made.unwrap_or_else(|error| panic!("{format:?} at {width}: {error}"));
    let pixels = decode(made.content_type, &made.bytes);
    assert_eq!(
        (pixels.width, pixels.height),
        (made.width as usize, made.height as usize),
        "{format:?} at {width}"
    );
    (made.content_type, pixels)
}

/// `name` as a WebP of `width`, by a decoder that is not that of an AVIF.
fn reference(name: &str, content_type: &str, width: u32) -> Pixels {
    let transform = Transform {
        width: NonZeroU32::new(width),
        ..Transform::new(OutputFormat::WebP)
    };
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    let original = fixture(name);
    let made = convert(&original, content_type, &transform, &limits, &cancellation);
    decode(WEBP, &made.expect("a WebP").bytes)
}

#[test]
fn every_format_shows_the_picture_that_is_stored() {
    use OutputFormat::{Avif, JpegOrPng, WebP};
    for (name, source, source_type, compatible, whole, small) in [
        ("photo", "photo.jpg", JPEG, JPEG, (480, 320), (100, 67)),
        (
            "transparent",
            "transparent.png",
            PNG,
            PNG,
            (240, 160),
            (100, 67),
        ),
        // Turned by its container, as the JPEG is by its EXIF data.
        (
            "orientation-6",
            "orientation-6.jpg",
            JPEG,
            JPEG,
            (80, 120),
            (50, 75),
        ),
    ] {
        let avif = fixture(&format!("originals/{name}.avif"));
        for (format, expected) in [(WebP, WEBP), (JpegOrPng, compatible), (Avif, AVIF)] {
            for (width, size) in [(0, whole), (small.0, small)] {
                if format == Avif && width == 0 {
                    continue;
                }
                let (content_type, pixels) = made(&avif, format, width);
                assert_eq!(content_type, expected, "{name}");
                let size = (size.0 as usize, size.1);
                assert_eq!((pixels.width, pixels.height), size, "{name} as {format:?}");
                let stored = reference(&format!("originals/{source}"), source_type, width);
                let difference = pixels.difference(&stored);
                assert!(
                    difference < TOLERANCE,
                    "{name} as {format:?} at {width}: {difference:.2} from {source}"
                );
                let alphas = |alpha| pixels.rgba.iter().any(|pixel| pixel[3] == alpha);
                assert_eq!(alphas(0), compatible == PNG, "{name} as {format:?}");
                assert!(alphas(255), "{name} as {format:?}");
            }
        }
    }
}

/// The renditions are compared to those another implementation made by the policy
/// for an SDR rendition, and carry nothing that says they are not in sRGB.
#[test]
fn an_image_in_hdr_or_with_wide_colors_is_brought_into_srgb() {
    for name in ["hlg-10bit", "p3-12bit"] {
        let avif = fixture(&format!("hdr/{name}.avif"));
        let rendition = format!("hdr/renditions-1/{name}.png");
        for (format, width) in [
            (OutputFormat::WebP, 0),
            (OutputFormat::JpegOrPng, 0),
            (OutputFormat::JpegOrPng, 32),
            (OutputFormat::WebP, 32),
            (OutputFormat::Avif, 32),
        ] {
            let (_, pixels) = made(&avif, format, width);
            let difference = pixels.difference(&reference(&rendition, PNG, width));
            assert!(
                difference < TOLERANCE,
                "{name} as {format:?} at {width}: {difference:.2} from its SDR rendition"
            );
            assert_eq!(pixels.profile, None, "{name} as {format:?}");
        }
    }
}

/// Only a client that shows an AVIF is asked to do with it as it is.
#[test]
fn an_avif_within_the_size_is_left_as_it_is_for_a_client_that_shows_it() {
    let avif = fixture("originals/photo.avif");
    for width in [0, 480, 4000] {
        let kept = converted(&avif, OutputFormat::Avif, width, &Limits::default());
        assert!(
            matches!(kept, Err(Error::DeliverAsStored { .. })),
            "{width}: {kept:?}"
        );
        for format in [OutputFormat::WebP, OutputFormat::JpegOrPng] {
            let (_, pixels) = made(&avif, format, width);
            assert_eq!((pixels.width, pixels.height), (480, 320), "{format:?}");
        }
    }
    // 80 pixels wide once it is upright, and 120 as it is stored.
    let turned = fixture("originals/orientation-6.avif");
    let kept = converted(&turned, OutputFormat::Avif, 80, &Limits::default());
    assert!(
        matches!(kept, Err(Error::DeliverAsStored { .. })),
        "{kept:?}"
    );
}

/// An AVIF can say that it has transparency and be opaque all the same.
#[test]
fn an_avif_whose_transparency_no_pixel_uses_becomes_a_jpeg() {
    for (alpha, expected) in [(255, JPEG), (254, PNG)] {
        let mut png = Vec::new();
        let mut encoder = png::Encoder::new(&mut png, 64, 64);
        encoder.set_color(png::ColorType::Rgba);
        let mut writer = encoder.write_header().expect("a header");
        let samples = [90, 120, 30, alpha].repeat(64 * 64);
        writer.write_image_data(&samples).expect("the pixels");
        writer.finish().expect("a PNG");
        let avif = crate::transcode::transcoded(&png, PNG, TranscodeFormat::Avif, 100);
        let (content_type, _) = made(&avif.expect("an AVIF").bytes, OutputFormat::JpegOrPng, 0);
        assert_eq!(content_type, expected, "{alpha}");
    }
}

#[test]
fn what_is_not_converted_is_refused() {
    let formats = [
        OutputFormat::WebP,
        OutputFormat::JpegOrPng,
        OutputFormat::Avif,
    ];
    for format in formats {
        let convert = |avif: &[u8], limits: &Limits| converted(avif, format, 32, limits);
        let limits = Limits::default();
        assert_eq!(
            convert(&fixture("hdr/sequence.avif"), &limits),
            Err(Error::Animated {
                format: InputFormat::Avif
            })
        );
        for name in ["hdr/gain-map.avif", "hdr/premultiplied.avif"] {
            let refused = convert(&fixture(name), &limits);
            assert!(
                matches!(refused, Err(Error::UnsupportedFeature { .. })),
                "{name}: {refused:?}"
            );
        }

        let photo = fixture("originals/photo.avif");
        for length in [40, photo.len() / 2] {
            let refused = convert(&photo[..length], &limits);
            assert!(
                matches!(refused, Err(Error::Malformed { .. })),
                "{length} bytes: {refused:?}"
            );
        }
        let limited = [
            (
                Limits {
                    pixels: 1000,
                    ..limits
                },
                Limit::Pixels,
            ),
            (
                Limits {
                    decoded_bytes: 100_000,
                    ..limits
                },
                Limit::DecodedBytes,
            ),
            (
                Limits {
                    output_bytes: 100,
                    ..limits
                },
                Limit::OutputBytes,
            ),
        ];
        for (limits, limit) in limited {
            let refused = convert(&photo, &limits);
            assert!(
                matches!(refused, Err(Error::LimitExceeded { limit: found, .. }) if found == limit),
                "{limit:?}: {refused:?}"
            );
        }
    }
}
