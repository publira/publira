//! What is only scaled down: a rendition in JPEG or PNG, and one of a WebP.

use std::borrow::Cow;
use std::num::NonZeroU32;

use crate::support::{decode, fixture};
use publira_image_codec::{
    Cancellation, Converted, Error, InputFormat, Limit, Limits, OutputFormat, Quality, Transform,
    convert,
};

const WEBP: &str = "image/webp";
const JPEG: &str = "image/jpeg";
const PNG: &str = "image/png";
const GIF: &str = "image/gif";

/// EXIF data whose one entry is orientation 6.
const QUARTER_TURN: &[u8] = b"MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0";

fn original(name: &str) -> Vec<u8> {
    fixture(&format!("originals/{name}"))
}

fn scaled(
    bytes: &[u8],
    content_type: &str,
    format: OutputFormat,
    width: u32,
) -> Result<Converted, Error> {
    let transform = Transform {
        width: NonZeroU32::new(width),
        ..Transform::new(format)
    };
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    convert(bytes, content_type, &transform, &limits, &cancellation)
}

fn is_left_as_stored(result: &Result<Converted, Error>) -> bool {
    matches!(result, Err(Error::DeliverAsStored { .. }))
}

/// A WebP whose image is the one of `webp`, in the container that holds `extra`.
fn extended(
    webp: &[u8],
    flags: u8,
    (width, height): (u32, u32),
    extra: [(&[u8; 4], &[u8]); 2],
) -> Vec<u8> {
    let chunk = |name: &[u8; 4], data: &[u8]| {
        let length = u32::try_from(data.len()).expect("a u32");
        let mut chunk = [&name[..], &length.to_le_bytes(), data].concat();
        chunk.resize(chunk.len().next_multiple_of(2), 0);
        chunk
    };
    let side = |side: u32| (side - 1).to_le_bytes()[..3].to_vec();
    let header = [vec![flags, 0, 0, 0], side(width), side(height)].concat();
    let [(before, before_data), (after, after_data)] = extra;
    let chunks = [
        b"WEBP".to_vec(),
        chunk(b"VP8X", &header),
        chunk(before, before_data),
        webp[12..].to_vec(),
        chunk(after, after_data),
    ]
    .concat();
    let length = u32::try_from(chunks.len()).expect("a u32");
    [&b"RIFF"[..], &length.to_le_bytes(), &chunks].concat()
}

/// The profile of a JPEG that has it in one segment.
fn jpeg_profile(jpeg: &[u8]) -> Option<&[u8]> {
    let name = b"ICC_PROFILE\0\x01\x01";
    let start = jpeg.windows(name.len()).position(|found| found == name)?;
    let length = u16::from_be_bytes([jpeg[start - 2], jpeg[start - 1]]);
    Some(&jpeg[start + name.len()..start - 2 + usize::from(length)])
}

/// How many channels the baseline frame of a JPEG has.
fn jpeg_channels(jpeg: &[u8]) -> u8 {
    let frame = jpeg.windows(2).position(|marker| marker == b"\xff\xc0");
    jpeg[frame.expect("a baseline frame") + 9]
}

fn png_header(png: &[u8]) -> png::Info<'static> {
    let decoder = png::Decoder::new(std::io::Cursor::new(png));
    decoder.read_info().expect("a header").info().clone()
}

/// A PNG 64 pixels square whose colors come from `color`, with `profile`.
fn painted(
    color_type: png::ColorType,
    profile: Option<&[u8]>,
    color: impl Fn(u8, u8) -> Vec<u8>,
) -> Vec<u8> {
    let mut info = png::Info::with_size(64, 64);
    info.color_type = color_type;
    info.bit_depth = png::BitDepth::Eight;
    info.icc_profile = profile.map(|profile| Cow::Owned(profile.to_vec()));
    let mut bytes = Vec::new();
    let encoder = png::Encoder::with_info(&mut bytes, info).expect("an encoder");
    let mut writer = encoder.write_header().expect("a header");
    let pixels = (0..64).flat_map(|y| (0..64).map(move |x| (x, y)));
    let samples: Vec<u8> = pixels.flat_map(|(x, y)| color(x, y)).collect();
    writer.write_image_data(&samples).expect("the pixels");
    writer.finish().expect("an image");
    bytes
}

#[test]
fn the_original_decides_between_a_jpeg_and_a_png() {
    for (name, content_type, expected, size) in [
        ("photo.jpg", JPEG, JPEG, (100, 67)),
        ("photo-progressive.jpg", JPEG, JPEG, (100, 67)),
        ("gray.jpg", JPEG, JPEG, (100, 67)),
        ("orientation-6.jpg", JPEG, JPEG, (50, 75)),
        ("orientation-6.png", PNG, PNG, (50, 75)),
        ("transparent.png", PNG, PNG, (100, 67)),
        ("palette.png", PNG, PNG, (100, 67)),
        ("gray16.png", PNG, PNG, (100, 67)),
        ("still.gif", GIF, PNG, (60, 40)),
        ("transparent.gif", GIF, PNG, (60, 40)),
        ("photo.webp", WEBP, JPEG, (100, 67)),
        ("transparent.webp", WEBP, PNG, (100, 67)),
    ] {
        let stored = original(name);
        let made = scaled(&stored, content_type, OutputFormat::JpegOrPng, size.0)
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        assert_eq!(made.content_type, expected, "{name}");
        assert_eq!((made.width, made.height), size, "{name}");
        let pixels = decode(expected, &made.bytes);
        assert_eq!(
            (pixels.width, pixels.height),
            (size.0 as usize, size.1 as usize),
            "{name}"
        );

        let webp = scaled(&stored, content_type, OutputFormat::WebP, size.0).expect("a WebP");
        assert_eq!(
            (webp.content_type, webp.width, webp.height),
            (WEBP, size.0, size.1),
            "{name}"
        );
        let difference = pixels.difference(&decode(WEBP, &webp.bytes));
        // A WebP has half the chroma of a palette in each direction.
        assert!(difference < 5.0, "{name}: {difference:.2} from the WebP");
    }
}

#[test]
fn transparency_is_kept() {
    for (name, content_type, format) in [
        ("transparent.webp", WEBP, OutputFormat::WebP),
        ("transparent.webp", WEBP, OutputFormat::JpegOrPng),
        ("transparent.gif", GIF, OutputFormat::JpegOrPng),
    ] {
        let made = scaled(&original(name), content_type, format, 60).expect("a rendition");
        let pixels = decode(made.content_type, &made.bytes).rgba;
        for alpha in [0, 255] {
            let found = pixels.iter().any(|pixel| pixel[3] == alpha);
            assert!(found, "{name} as {format:?}: no alpha of {alpha}");
        }
    }
}

/// A WebP can say that it has transparency and be opaque all the same.
#[test]
fn a_webp_whose_transparency_no_pixel_uses_becomes_a_jpeg() {
    let paint = |alpha: u8| {
        let png = painted(png::ColorType::Rgba, None, |x, y| {
            vec![x * 4, y * 4, 0, alpha]
        });
        let transform = Transform::new(OutputFormat::WebP);
        let (limits, cancellation) = (Limits::default(), Cancellation::default());
        let webp = convert(&png, PNG, &transform, &limits, &cancellation).expect("a WebP");
        scaled(&webp.bytes, WEBP, OutputFormat::JpegOrPng, 32).expect("a rendition")
    };
    assert_eq!(paint(255).content_type, JPEG);
    assert_eq!(paint(254).content_type, PNG);
}

#[test]
fn a_color_profile_is_kept() {
    let png = original("display-p3.png");
    let profile = png_header(&png).icc_profile.expect("a profile");
    let made = scaled(&png, PNG, OutputFormat::JpegOrPng, 100).expect("a PNG");
    assert_eq!(png_header(&made.bytes).icc_profile, Some(profile));

    let jpeg = original("photo-display-p3.jpg");
    let profile = jpeg_profile(&jpeg).expect("a profile");
    let made = scaled(&jpeg, JPEG, OutputFormat::JpegOrPng, 100).expect("a JPEG");
    assert_eq!(jpeg_profile(&made.bytes), Some(profile));

    let webp = scaled(&jpeg, JPEG, OutputFormat::WebP, 200)
        .expect("a WebP")
        .bytes;
    assert_eq!(decode(WEBP, &webp).profile.as_deref(), Some(profile));
    let made = scaled(&webp, WEBP, OutputFormat::JpegOrPng, 100).expect("a JPEG");
    assert_eq!(jpeg_profile(&made.bytes), Some(profile));
    let made = scaled(&webp, WEBP, OutputFormat::WebP, 100).expect("a WebP");
    assert_eq!(decode(WEBP, &made.bytes).profile.as_deref(), Some(profile));

    let transparent = extended(
        &original("transparent.webp"),
        0x30,
        (240, 160),
        [(b"ICCP", profile), (b"XMP ", b"odd")],
    );
    let made = scaled(&transparent, WEBP, OutputFormat::JpegOrPng, 100).expect("a PNG");
    assert_eq!(made.content_type, PNG);
    let kept = png_header(&made.bytes).icc_profile;
    assert_eq!(kept.as_deref(), Some(profile));
}

/// A profile of gray samples describes an image of one channel, and one of RGB
/// samples does not.
#[test]
fn an_image_has_the_channels_its_profile_describes() {
    let jpeg = original("gray-profile.jpg");
    let gray = jpeg_profile(&jpeg).expect("a profile");
    let made = scaled(&jpeg, JPEG, OutputFormat::JpegOrPng, 100).expect("a JPEG");
    assert_eq!(jpeg_profile(&made.bytes), Some(gray));
    assert_eq!(jpeg_channels(&made.bytes), 1);

    // Two colors, which would otherwise be written with a palette.
    let checked = |x: u8, y: u8| if (x / 32 + y / 32) % 2 == 0 { 0 } else { 255 };
    let png = painted(png::ColorType::Grayscale, Some(gray), |x, y| {
        vec![checked(x, y)]
    });
    let made = scaled(&png, PNG, OutputFormat::JpegOrPng, 32).expect("a PNG");
    let header = png_header(&made.bytes);
    assert_eq!(header.color_type, png::ColorType::Grayscale);
    assert_eq!(header.icc_profile.as_deref(), Some(gray));

    let see_through = painted(png::ColorType::GrayscaleAlpha, Some(gray), |x, y| {
        vec![x, y]
    });
    let refused = scaled(&see_through, PNG, OutputFormat::JpegOrPng, 32);
    assert!(is_left_as_stored(&refused), "{refused:?}");
    let colored = painted(png::ColorType::Rgb, Some(gray), |x, y| vec![x, y, 0]);
    let refused = scaled(&colored, PNG, OutputFormat::JpegOrPng, 32);
    assert!(is_left_as_stored(&refused), "{refused:?}");

    let stored = original("photo-display-p3.jpg");
    let rgb = jpeg_profile(&stored).expect("a profile");
    let png = painted(png::ColorType::Rgb, Some(rgb), |x, y| vec![x + y; 3]);
    let made = scaled(&png, PNG, OutputFormat::JpegOrPng, 32).expect("a PNG");
    let header = png_header(&made.bytes);
    assert_ne!(header.color_type, png::ColorType::Grayscale);
    assert_eq!(header.icc_profile.as_deref(), Some(rgb));
    let webp = scaled(&png, PNG, OutputFormat::WebP, 63).expect("a WebP");
    // Lossy, and neutral all the same.
    let made = scaled(&webp.bytes, WEBP, OutputFormat::JpegOrPng, 32).expect("a JPEG");
    assert_eq!(jpeg_profile(&made.bytes), Some(rgb));
    assert_eq!(jpeg_channels(&made.bytes), 3);
}

/// A PNG can state its colors without a profile.
#[test]
fn the_color_chunks_of_a_png_are_kept() {
    let mut stored = original("palette.png");
    // A linear image with the primaries of BT.2020.
    let gamma = 100_000_u32.to_be_bytes().to_vec();
    let primaries: Vec<u8> = [
        31_270, 32_900, 70_800, 29_200, 17_000, 79_700, 13_100, 4_600_u32,
    ]
    .into_iter()
    .flat_map(u32::to_be_bytes)
    .collect();
    let mut chunks = Vec::new();
    for (name, data) in [(b"gAMA", gamma), (b"cHRM", primaries)] {
        let named = [&name[..], &data].concat();
        let length = u32::try_from(data.len()).expect("a u32");
        chunks.extend(length.to_be_bytes());
        chunks.extend(&named);
        chunks.extend(crc32(&named).to_be_bytes());
    }
    stored.splice(33..33, chunks);
    let made = scaled(&stored, PNG, OutputFormat::JpegOrPng, 100).expect("a PNG");
    let (stated, kept) = (png_header(&stored), png_header(&made.bytes));
    assert!(stated.gama_chunk.is_some() && stated.chrm_chunk.is_some());
    assert_eq!(kept.gama_chunk, stated.gama_chunk);
    assert_eq!(kept.chrm_chunk, stated.chrm_chunk);

    let wide = fixture("hdr/p3-12bit.png");
    let made = scaled(&wide, PNG, OutputFormat::JpegOrPng, 32).expect("a PNG");
    let (stated, kept) = (png_header(&wide), png_header(&made.bytes));
    assert!(stated.coding_independent_code_points.is_some());
    assert_eq!(
        kept.coding_independent_code_points,
        stated.coding_independent_code_points
    );
    assert_eq!(kept.bit_depth, png::BitDepth::Eight);
}

/// An AVIF holds its transparency as an image of its own.
#[test]
fn an_avif_of_an_opaque_original_holds_no_transparency() {
    for (alpha, is_held) in [(255, false), (254, true)] {
        let png = painted(png::ColorType::Rgba, None, |x, y| vec![x, y, 0, alpha]);
        let avif = scaled(&png, PNG, OutputFormat::Avif, 32).expect("an AVIF");
        let auxiliary = avif.bytes.windows(4).any(|name| name == b"auxC");
        assert_eq!(auxiliary, is_held, "an alpha of {alpha}");
    }
}

/// Its transparency takes the memory of a second image.
#[test]
fn an_avif_with_transparency_is_made_up_to_a_size() {
    let transparent = |width, height| {
        let mut info = png::Info::with_size(width, height);
        info.color_type = png::ColorType::GrayscaleAlpha;
        let mut bytes = Vec::new();
        let encoder = png::Encoder::with_info(&mut bytes, info).expect("an encoder");
        let mut writer = encoder.write_header().expect("a header");
        let samples = vec![128; width as usize * height as usize * 2];
        writer.write_image_data(&samples).expect("the pixels");
        writer.finish().expect("an image");
        bytes
    };
    let png = transparent(6000, 4001);
    assert_eq!(
        scaled(&png, PNG, OutputFormat::Avif, 6000),
        Err(Error::UnsupportedConversion {
            input: InputFormat::Png,
            output: OutputFormat::Avif,
        })
    );
    let smaller = scaled(&png, PNG, OutputFormat::Avif, 600).expect("an AVIF");
    assert_eq!((smaller.width, smaller.height), (600, 400));
}

fn crc32(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(u32::MAX, |sum, &byte| {
        (0..8).fold(sum ^ u32::from(byte), |sum, _| {
            (sum >> 1) ^ (0xedb8_8320 * (sum & 1))
        })
    })
}

#[test]
fn what_no_smaller_image_stands_in_for_is_left_as_it_is_stored() {
    let compatible = OutputFormat::JpegOrPng;
    let turned = |exif: &[u8]| {
        let photo = original("photo.webp");
        extended(
            &photo,
            0x08,
            (480, 320),
            [(b"XMP ", b"odd"), (b"EXIF", exif)],
        )
    };
    for (what, bytes, content_type, format, width) in [
        ("no size", original("photo.jpg"), JPEG, compatible, 0),
        ("its own size", original("photo.jpg"), JPEG, compatible, 480),
        ("larger", original("transparent.png"), PNG, compatible, 4000),
        ("a GIF", original("still.gif"), GIF, compatible, 120),
        // 80 pixels wide once it is upright.
        (
            "turned",
            original("orientation-6.jpg"),
            JPEG,
            compatible,
            80,
        ),
        (
            "a WebP",
            original("photo.webp"),
            WEBP,
            OutputFormat::WebP,
            480,
        ),
        (
            "a WebP for an AVIF",
            original("photo.webp"),
            WEBP,
            OutputFormat::Avif,
            480,
        ),
        ("CMYK", original("cmyk.jpg"), JPEG, compatible, 60),
        ("PQ", fixture("hdr/pq-10bit.png"), PNG, compatible, 32),
        ("HLG", fixture("hdr/hlg-10bit.png"), PNG, compatible, 32),
        ("EXIF", turned(QUARTER_TURN), WEBP, compatible, 100),
        (
            "EXIF in a WebP",
            turned(QUARTER_TURN),
            WEBP,
            OutputFormat::WebP,
            100,
        ),
        (
            "EXIF in a WebP for an AVIF",
            turned(QUARTER_TURN),
            WEBP,
            OutputFormat::Avif,
            100,
        ),
        (
            "named EXIF",
            turned(&[b"Exif\0\0", QUARTER_TURN].concat()),
            WEBP,
            compatible,
            100,
        ),
    ] {
        let refused = scaled(&bytes, content_type, format, width);
        assert!(is_left_as_stored(&refused), "{what}: {refused:?}");
    }
    let upright = scaled(&turned(b"unreadable"), WEBP, compatible, 100);
    assert_eq!(upright.expect("a JPEG").content_type, JPEG);
}

#[test]
fn what_is_not_scaled_is_refused() {
    for (name, content_type, format) in [
        ("animation.png", PNG, InputFormat::Png),
        ("animation.gif", GIF, InputFormat::Gif),
        ("animation.webp", WEBP, InputFormat::WebP),
    ] {
        let refused = scaled(&original(name), content_type, OutputFormat::JpegOrPng, 30);
        assert_eq!(refused, Err(Error::Animated { format }), "{name}");
    }
    for name in ["photo.webp", "transparent.webp"] {
        let bytes = original(name);
        for length in [16, bytes.len() / 2] {
            let refused = scaled(&bytes[..length], WEBP, OutputFormat::WebP, 100);
            assert!(
                matches!(refused, Err(Error::Malformed { .. })),
                "{name}: {refused:?}"
            );
        }
    }
}

#[test]
fn a_rendition_past_a_limit_is_refused() {
    for name in ["photo.webp", "transparent.webp"] {
        let transform = Transform {
            width: NonZeroU32::new(100),
            ..Transform::new(OutputFormat::JpegOrPng)
        };
        for (limits, limit) in [
            (
                Limits {
                    output_bytes: 100,
                    ..Limits::default()
                },
                Limit::OutputBytes,
            ),
            (
                Limits {
                    decoded_bytes: 4000,
                    ..Limits::default()
                },
                Limit::DecodedBytes,
            ),
            (
                Limits {
                    pixels: 1000,
                    ..Limits::default()
                },
                Limit::Pixels,
            ),
        ] {
            let bytes = original(name);
            let refused = convert(&bytes, WEBP, &transform, &limits, &Cancellation::default());
            assert!(
                matches!(refused, Err(Error::LimitExceeded { limit: found, .. }) if found == limit),
                "{name}: {refused:?}"
            );
        }
    }
}

#[test]
fn the_quality_is_that_of_the_jpeg() {
    let stored = original("photo.jpg");
    let made = |quality: Option<u8>| {
        let transform = Transform {
            width: NonZeroU32::new(200),
            quality: quality.and_then(Quality::new),
            ..Transform::new(OutputFormat::JpegOrPng)
        };
        let (limits, cancellation) = (Limits::default(), Cancellation::default());
        let made = convert(&stored, JPEG, &transform, &limits, &cancellation);
        made.expect("a JPEG").bytes
    };
    assert!(made(None) == made(Some(82)));
    assert!(made(Some(30)).len() < made(None).len());
}
