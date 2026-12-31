//! Holds what is made of an upload to what `server/internal/imageproc` makes of
//! it, the images under `fixtures/variants/`, and pins what is refused.

use std::num::NonZeroU32;

use crate::support::{Pixels, decode, fixture};
use publira_image_codec::{
    Cancellation, Error, InputFormat, Inspected, Limit, Limits, Rect, Shape, Variant,
    VariantFormat, crop, episode_preview, inspect, page_variants,
};
use serde_json::Value;

/// The mean difference a channel may have, of 255, in a PNG and in a JPEG, whose
/// encoders round differently.
const TOLERANCE: [f64; 2] = [0.3, 1.5];

/// The widths `server/internal/imageproc` stores a page at.
const PAGE_WIDTHS: [u32; 3] = [480, 960, 1440];

fn sides(widths: &[u32]) -> Vec<NonZeroU32> {
    widths.iter().copied().filter_map(NonZeroU32::new).collect()
}

fn number(row: &Value, name: &str) -> u32 {
    let value = row.get(name).and_then(Value::as_u64).unwrap_or_default();
    value.try_into().expect("a u32")
}

fn shape(row: &Value) -> Shape {
    let side = |name| NonZeroU32::new(number(row, name));
    Shape {
        aspect: side("aspectWidth").zip(side("aspectHeight")),
        width: side("maxWidth"),
        height: side("maxHeight"),
        format: match row["format"].as_str() {
            Some("image/jpeg") => VariantFormat::Jpeg,
            Some("image/png") => VariantFormat::Png,
            other => panic!("{other:?} is not a format"),
        },
    }
}

fn make(row: &Value, image: &[u8]) -> Result<Vec<Variant>, Error> {
    let content_type = row["contentType"].as_str().expect("a string");
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    match row["build"].as_str().expect("a string") {
        "BuildVariants" => {
            let widths = sides(&PAGE_WIDTHS);
            page_variants(image, content_type, &widths, false, &limits, &cancellation)
                .map(|made| made.variants)
        }
        "BuildEpisodePreview" => {
            episode_preview(image, &limits, &cancellation).map(|preview| vec![preview])
        }
        _ => {
            let part = row.get("crop").map(|part| Rect {
                x: number(part, "X"),
                y: number(part, "Y"),
                width: number(part, "Width"),
                height: number(part, "Height"),
            });
            let shapes = row["shapes"].as_array().expect("shapes");
            let shapes: Vec<Shape> = shapes.iter().map(shape).collect();
            crop(
                image,
                content_type,
                part,
                &shapes,
                false,
                &limits,
                &cancellation,
            )
            .map(|made| made.variants)
        }
    }
}

fn pixels(variant: &Variant) -> Pixels {
    decode(variant.format.content_type(), &variant.bytes)
}

#[test]
fn variants_match_what_the_server_makes() {
    let rows: Vec<Value> =
        serde_json::from_slice(&fixture("variants.json")).expect("variants.json");
    assert!(!rows.is_empty());

    let mut failures = Vec::new();
    for row in &rows {
        let text = |name: &str| row[name].as_str().expect("a string");
        let name = text("name");
        let original = fixture(&format!("originals/{}", text("original")));
        let made = make(row, &original).unwrap_or_else(|error| panic!("{name}: {error}"));
        let expected = row["variants"].as_array().expect("variants");
        assert_eq!(made.len(), expected.len(), "{name}");
        for (variant, expected) in made.iter().zip(expected) {
            let file = expected["file"].as_str().expect("a string");
            let size = (number(expected, "width"), number(expected, "height"));
            assert_eq!((variant.width, variant.height), size, "{file}");
            let content_type = variant.format.content_type();
            assert_eq!(expected["contentType"], content_type, "{file}");

            let ours = pixels(variant);
            let theirs = decode(content_type, &fixture(&format!("variants/{file}")));
            let size = (variant.width as usize, variant.height as usize);
            assert_eq!((ours.width, ours.height), size, "{file}");
            assert_eq!((theirs.width, theirs.height), size, "{file}");
            let difference = ours.exact_difference(&theirs);
            println!("{file}: {difference:.2}");
            let [png, jpeg] = TOLERANCE;
            let is_png = variant.format == VariantFormat::Png;
            if difference > if is_png { png } else { jpeg } {
                failures.push(format!("{file}: {difference:.2}"));
            }
        }
    }
    assert!(
        failures.is_empty(),
        "too far from the server: {failures:#?}"
    );
}

const FORMATS: [(&str, InputFormat); 4] = [
    ("photo.jpg", InputFormat::Jpeg),
    ("transparent.png", InputFormat::Png),
    ("still.gif", InputFormat::Gif),
    ("photo.webp", InputFormat::WebP),
];

fn original(name: &str) -> Vec<u8> {
    fixture(&format!("originals/{name}"))
}

const SQUARE: Shape = Shape {
    aspect: Some((NonZeroU32::MIN, NonZeroU32::MIN)),
    width: NonZeroU32::new(64),
    height: None,
    format: VariantFormat::Png,
};

/// The first error of each operation that decodes an image, which have to agree.
fn refusal(image: &[u8], content_type: &str, limits: &Limits) -> Option<Error> {
    let cancellation = Cancellation::default();
    let page = page_variants(image, content_type, &[], false, limits, &cancellation).err();
    let cropped = crop(
        image,
        content_type,
        None,
        &[SQUARE],
        false,
        limits,
        &cancellation,
    )
    .err();
    assert_eq!(page, cropped);
    if content_type.is_empty() {
        assert_eq!(page, episode_preview(image, limits, &cancellation).err());
    }
    page
}

fn page(image: &[u8]) -> Vec<Variant> {
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    page_variants(image, "", &sides(&[60]), false, &limits, &cancellation)
        .expect("variants")
        .variants
}

#[test]
fn an_inspection_reads_the_format_and_the_upright_size() {
    for (name, content_type, format, width, height) in [
        ("photo.jpg", "image/jpeg", InputFormat::Jpeg, 480, 320),
        ("orientation-3.jpg", "", InputFormat::Jpeg, 120, 80),
        ("orientation-6.jpg", "", InputFormat::Jpeg, 80, 120),
        // Only a JPEG is turned.
        ("orientation-6.png", "", InputFormat::Png, 120, 80),
        // The bytes name the format, whatever kind of image was declared.
        ("strip.png", "image/x-unknown", InputFormat::Png, 1600, 5),
        ("transparent.png", " image/png ", InputFormat::Png, 240, 160),
        ("still.gif", "image/gif", InputFormat::Gif, 120, 80),
        ("photo.webp", "image/webp", InputFormat::WebP, 480, 320),
        (
            "transparent.webp",
            "image/webp",
            InputFormat::WebP,
            240,
            160,
        ),
    ] {
        assert_eq!(
            inspect(&original(name), content_type, &Limits::default()),
            Ok(Inspected {
                format,
                width,
                height
            }),
            "{name}"
        );
    }
}

#[test]
fn an_upload_that_is_no_image_is_unsupported() {
    let photo = original("photo.jpg");
    let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>";
    for (bytes, content_type, sniffed) in [
        (&photo[..], "text/html", Some(InputFormat::Jpeg)),
        (svg, "image/svg+xml", None),
        (svg, "", None),
        (b"", "image/png", None),
    ] {
        let error = Error::UnsupportedFormat {
            declared: content_type.to_owned(),
            sniffed,
        };
        let limits = Limits::default();
        assert_eq!(inspect(bytes, content_type, &limits), Err(error.clone()));
        assert_eq!(refusal(bytes, content_type, &limits), Some(error));
    }
}

#[test]
fn a_cut_upload_is_malformed() {
    let limits = Limits::default();
    for (name, format) in FORMATS {
        let image = original(name);
        for length in [16, image.len() / 2, image.len() * 9 / 10] {
            let refused = refusal(&image[..length], "", &limits);
            assert!(
                matches!(&refused, Some(Error::Malformed { format: found, .. }) if *found == format),
                "{name} cut to {length}: {refused:?}"
            );
        }
        let header = inspect(&image[..16], "", &limits);
        assert!(matches!(header, Err(Error::Malformed { .. })), "{name}");
    }
}

#[test]
fn an_animated_upload_is_refused_from_its_header() {
    for (name, content_type, format) in [
        ("animation.gif", "image/gif", InputFormat::Gif),
        ("animation.png", "image/png", InputFormat::Png),
        ("animation.webp", "image/webp", InputFormat::WebP),
    ] {
        let error = Error::Animated { format };
        let (image, limits) = (original(name), Limits::default());
        for declared in [content_type, "image/jpeg"] {
            assert_eq!(
                inspect(&image, declared, &limits),
                Err(error.clone()),
                "{name}"
            );
            let refused = refusal(&image, declared, &limits);
            assert_eq!(refused, Some(error.clone()), "{name}");
        }
    }
}

/// A PNG of 4 x 4 pixels with an animation of `frames`, all of one color. The
/// image every decoder shows is one of them, or is beside them.
fn animated_png(frames: u32, is_first_frame: bool) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, 4, 4);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_animated(frames, 0).expect("an animation");
    encoder
        .set_sep_def_img(!is_first_frame)
        .expect("a default image");
    let mut writer = encoder.write_header().expect("a header");
    for _ in 0..frames + u32::from(!is_first_frame) {
        writer.write_image_data(&[200; 48]).expect("a frame");
    }
    writer.finish().expect("an image");
    bytes
}

/// A GIF of 4 x 4 pixels with `frames`, all of one color.
fn animated_gif(frames: usize) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut encoder = gif::Encoder::new(&mut bytes, 4, 4, &[200, 200, 200]).expect("a header");
    for _ in 0..frames {
        let frame = gif::Frame::from_indexed_pixels(4, 4, vec![0; 16], None);
        encoder.write_frame(&frame).expect("a frame");
    }
    drop(encoder);
    bytes
}

#[test]
fn an_upload_is_an_animation_by_its_number_of_images() {
    for (name, image, content_type, is_animated) in [
        ("a GIF of one frame", animated_gif(1), "image/gif", false),
        ("a GIF of two frames", animated_gif(2), "image/gif", true),
        ("a PNG of one", animated_png(1, true), "image/png", false),
        ("a PNG of two", animated_png(2, true), "image/png", true),
        (
            "a PNG beside one",
            animated_png(1, false),
            "image/png",
            true,
        ),
    ] {
        let limits = Limits::default();
        let is_refused = |error: Option<Error>| matches!(error, Some(Error::Animated { .. }));
        let inspected = inspect(&image, content_type, &limits);
        assert_eq!(inspected.is_ok(), !is_animated, "{name}");
        assert_eq!(is_refused(inspected.err()), is_animated, "{name}");
        let refused = refusal(&image, content_type, &limits);
        assert_eq!(refused.is_some(), is_animated, "{name}");
        assert_eq!(is_refused(refused), is_animated, "{name}");
    }
}

/// An earlier release stored an animation it was given, so a preview is still made
/// of one.
#[test]
fn a_preview_shows_the_first_image_of_a_stored_animation() {
    for name in ["animation.gif", "animation.png"] {
        let preview = episode_preview(
            &original(name),
            &Limits::default(),
            &Cancellation::default(),
        )
        .expect("a preview");
        assert_eq!((preview.width, preview.height), (64, 43), "{name}");
    }
}

#[test]
fn an_upload_past_a_limit_is_refused() {
    let default = Limits::default();
    let exceeded = |error: Option<Error>| match error {
        Some(Error::LimitExceeded { limit, .. }) => Some(limit),
        _ => None,
    };
    for (name, _) in FORMATS {
        let image = original(name);
        for (limits, limit) in [
            (
                Limits {
                    input_bytes: 100,
                    ..default
                },
                Limit::InputBytes,
            ),
            (
                Limits {
                    pixels: 1000,
                    ..default
                },
                Limit::Pixels,
            ),
        ] {
            let inspected = inspect(&image, "", &limits).err();
            assert_eq!(exceeded(inspected), Some(limit), "{name}");
            assert_eq!(exceeded(refusal(&image, "", &limits)), Some(limit));
        }
        let limits = Limits {
            decoded_bytes: 4000,
            ..default
        };
        let refused = exceeded(refusal(&image, "", &limits));
        assert_eq!(refused, Some(Limit::DecodedBytes), "{name}");
    }
}

/// Where `marker` first is in a JPEG.
fn marker(jpeg: &[u8], marker: u8) -> usize {
    let mut pairs = jpeg.windows(2);
    pairs
        .position(|pair| pair == [0xff, marker])
        .expect("a marker")
}

/// A few bytes that belong to no segment, which some cameras leave, are skipped
/// by Go and by browsers.
#[test]
fn a_jpeg_with_bytes_between_its_segments_is_read() {
    for name in ["photo.jpg", "photo-progressive.jpg", "orientation-6.jpg"] {
        let photo = original(name);
        let mut padded = photo.clone();
        // From the end on, so that the places before stay where they are.
        for at in [photo.len() - 2, marker(&photo, 0xda), marker(&photo, 0xdb)] {
            // A stuffed zero is no marker either.
            padded.splice(at..at, *b"\0\0\xff\0\0\0\0");
        }
        assert_eq!(page(&padded), page(&photo), "{name}");
        let limits = Limits::default();
        assert_eq!(inspect(&padded, "", &limits), inspect(&photo, "", &limits));
    }
}

/// libjpeg-turbo reports its first warning alone, so bytes it skips must not
/// hide that the pixels behind them are missing.
#[test]
fn a_jpeg_with_bytes_between_its_segments_is_refused_when_pixels_are_missing() {
    for name in ["photo.jpg", "photo-progressive.jpg"] {
        let photo = original(name);
        let scan = marker(&photo, 0xda);
        let kept = scan + (photo.len() - scan) / 2;
        for end in [&b""[..], b"\xff\xd9", b"\0\0\0\0\0\0\0"] {
            for at in [marker(&photo, 0xdb), scan] {
                let mut cut = [&photo[..kept], end].concat();
                cut.splice(at..at, [0; 7]);
                let refused = refusal(&cut, "", &Limits::default());
                assert!(
                    matches!(refused, Some(Error::Malformed { .. })),
                    "{name} ending in {end:?}: {refused:?}"
                );
            }
        }
    }
}

#[test]
fn a_crop_that_is_no_part_of_the_image_is_invalid() {
    let photo = original("photo.jpg");
    let cut = |(x, y, width, height)| {
        let part = Rect {
            x,
            y,
            width,
            height,
        };
        let (limits, cancellation) = (Limits::default(), Cancellation::default());
        let shape = Shape {
            aspect: None,
            width: None,
            ..SQUARE
        };
        let made = crop(
            &photo,
            "",
            Some(part),
            &[shape],
            false,
            &limits,
            &cancellation,
        );
        made.map(|made| (made.variants[0].width, made.variants[0].height))
            .map_err(|error| {
                let expected = Error::InvalidCrop {
                    crop: part,
                    width: 480,
                    height: 320,
                };
                assert_eq!(error, expected);
            })
    };
    assert_eq!(cut((0, 0, 480, 320)), Ok((480, 320)));
    assert_eq!(cut((479, 319, 1, 1)), Ok((1, 1)));
    for part in [
        (0, 0, 0, 320),
        (0, 0, 480, 0),
        (1, 0, 480, 320),
        (0, 1, 480, 320),
        (480, 0, 1, 1),
        (u32::MAX, 0, 2, 1),
    ] {
        assert_eq!(cut(part), Err(()), "{part:?}");
    }
}

/// The variants the server makes hold where a crop is cut from two of the
/// orientations. This holds the others to the page made of the same upload.
#[test]
fn a_crop_is_taken_from_the_upright_image() {
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    let shape = Shape {
        aspect: None,
        width: None,
        height: None,
        format: VariantFormat::Jpeg,
    };
    for orientation in 2..=8 {
        let name = format!("orientation-{orientation}.jpg");
        let image = original(&name);
        let whole = page(&image).pop().expect("the page at its own size");
        let made = crop(&image, "", None, &[shape], false, &limits, &cancellation).expect("a crop");
        assert_eq!(made.variants, std::slice::from_ref(&whole), "{name}");

        let part = Rect {
            x: 0,
            y: whole.height - 40,
            width: 40,
            height: 40,
        };
        let made = crop(
            &image,
            "",
            Some(part),
            &[shape],
            false,
            &limits,
            &cancellation,
        );
        let of_page = crop(
            &whole.bytes,
            "",
            Some(part),
            &[shape],
            false,
            &limits,
            &cancellation,
        );
        let (made, of_page) = (made.expect("a part"), of_page.expect("a part"));
        let difference = pixels(&made.variants[0]).exact_difference(&pixels(&of_page.variants[0]));
        assert!(difference < 3.0, "{name}: {difference:.2}");

        let outside = Rect {
            x: whole.width - 39,
            ..part
        };
        let refused = crop(
            &image,
            "",
            Some(outside),
            &[shape],
            false,
            &limits,
            &cancellation,
        );
        let error = Error::InvalidCrop {
            crop: outside,
            width: whole.width,
            height: whole.height,
        };
        assert_eq!(refused, Err(error), "{name}");
    }
}

/// Go reads the limited range of a lossy WebP as the full one, which leaves its
/// colors washed out.
#[test]
fn a_lossy_webp_keeps_its_colors() {
    let photo = original("photo.webp");
    let variants = page(&photo);
    let [_, stored] = &variants[..] else {
        panic!("{} variants", variants.len());
    };
    assert_eq!(stored.format, VariantFormat::Jpeg);
    let difference = pixels(stored).exact_difference(&decode("image/webp", &photo));
    assert!(difference < 2.0, "{difference:.2}");
}

#[test]
fn a_variant_carries_no_metadata() {
    for name in [
        "photo-display-p3.jpg",
        "gray-profile.jpg",
        "display-p3.png",
        "orientation-6.jpg",
        "orientation-6.png",
    ] {
        for variant in page(&original(name)) {
            for marker in [&b"Exif"[..], b"eXIf", b"ICC_PROFILE", b"iCCP"] {
                let mut windows = variant.bytes.windows(marker.len());
                assert!(!windows.any(|window| window == marker), "{name}");
            }
        }
    }
}

/// A page stored at its own size stays about as compact as its upload, instead
/// of growing into RGB.
#[test]
fn a_png_is_written_in_its_most_compact_layout() {
    for (name, color, depth) in [
        ("palette.png", png::ColorType::Indexed, png::BitDepth::Eight),
        ("gray.png", png::ColorType::Grayscale, png::BitDepth::Eight),
        ("strip.png", png::ColorType::Indexed, png::BitDepth::Two),
        (
            "orientation-6.png",
            png::ColorType::Rgb,
            png::BitDepth::Eight,
        ),
        (
            "transparent.png",
            png::ColorType::Rgba,
            png::BitDepth::Eight,
        ),
        (
            "transparent.gif",
            png::ColorType::Indexed,
            png::BitDepth::Two,
        ),
    ] {
        let upload = original(name);
        let variants = page(&upload);
        let stored = variants.last().expect("the page at its own size");
        let mut header = &stored.bytes[..];
        let mut decoder = png::Decoder::new(std::io::Cursor::new(&mut header));
        let info = decoder.read_header_info().expect("a header");
        assert_eq!((info.color_type, info.bit_depth), (color, depth), "{name}");
        assert!(
            stored.bytes.len() <= upload.len() * 5 / 4 + 100,
            "{name}: {} bytes of {}",
            stored.bytes.len(),
            upload.len()
        );
    }
}

/// Rows that end within a byte, at each number of colors a layout holds.
#[test]
fn every_layout_of_a_png_keeps_its_pixels() {
    use png::{BitDepth, ColorType};

    for (colors, color, depth) in [
        (1, ColorType::Indexed, BitDepth::One),
        (2, ColorType::Indexed, BitDepth::One),
        (3, ColorType::Indexed, BitDepth::Two),
        (16, ColorType::Indexed, BitDepth::Four),
        (17, ColorType::Indexed, BitDepth::Eight),
        (256, ColorType::Indexed, BitDepth::Eight),
        (257, ColorType::Rgba, BitDepth::Eight),
    ] {
        let pixels: Vec<u8> = (0..37 * 11_u32)
            .flat_map(|index| {
                let [low, high, ..] = (index * 5 % colors).to_le_bytes();
                [low, high, 7, 255 - low]
            })
            .collect();
        let mut upload = std::io::Cursor::new(Vec::new());
        let mut encoder = png::Encoder::new(&mut upload, 37, 11);
        encoder.set_color(ColorType::Rgba);
        let mut writer = encoder.write_header().expect("a header");
        writer.write_image_data(&pixels).expect("the pixels");
        writer.finish().expect("an end");

        let upload = upload.into_inner();
        let stored = page(&upload).pop().expect("the page at its own size");
        let mut decoder = png::Decoder::new(std::io::Cursor::new(&stored.bytes));
        let info = decoder.read_header_info().expect("a header");
        let layout = (info.color_type, info.bit_depth);
        assert_eq!(layout, (color, depth), "{colors} colors");
        assert!(
            decode("image/png", &stored.bytes).rgba == decode("image/png", &upload).rgba,
            "{colors} colors"
        );
    }
}

#[test]
fn the_output_limit_holds_the_variants_together() {
    let photo = original("photo.jpg");
    let sizes: Vec<u64> = page(&photo)
        .iter()
        .map(|variant| variant.bytes.len() as u64)
        .collect();
    let made = |output_bytes| {
        let limits = Limits {
            output_bytes,
            ..Limits::default()
        };
        page_variants(
            &photo,
            "",
            &sides(&[60]),
            false,
            &limits,
            &Cancellation::default(),
        )
    };
    let together = sizes.iter().sum();
    assert!(made(together).is_ok());
    assert_eq!(
        made(together - 1),
        Err(Error::LimitExceeded {
            limit: Limit::OutputBytes,
            maximum: together - 1,
        })
    );
}

#[test]
fn a_cancelled_operation_does_not_start() {
    let photo = original("photo.jpg");
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    cancellation.cancel();
    let error = Some(Error::Cancelled);
    let made = page_variants(&photo, "", &[], false, &limits, &cancellation);
    assert_eq!(made.err(), error);
    let made = crop(&photo, "", None, &[SQUARE], false, &limits, &cancellation);
    assert_eq!(made.err(), error);
    assert_eq!(episode_preview(&photo, &limits, &cancellation).err(), error);
}

#[test]
fn a_jpeg_longer_than_its_format_holds_is_refused() {
    let limits = Limits::default();
    let mut strip = std::io::Cursor::new(Vec::new());
    let mut encoder = png::Encoder::new(&mut strip, 65_501, 1);
    encoder.set_color(png::ColorType::Grayscale);
    let mut writer = encoder.write_header().expect("a header");
    let row = vec![0; 65_501];
    writer.write_image_data(&row).expect("the pixels");
    writer.finish().expect("an end");
    let shape = Shape {
        aspect: None,
        width: None,
        height: None,
        format: VariantFormat::Jpeg,
    };
    assert_eq!(
        crop(
            &strip.into_inner(),
            "",
            None,
            &[shape],
            false,
            &limits,
            &Cancellation::default()
        ),
        Err(Error::UnencodableSize {
            content_type: "image/jpeg",
            width: 65_501,
            height: 1,
        })
    );
}

/// A damaged WebP is refused or decoded to something, and never takes the
/// process with it.
#[test]
fn a_damaged_webp_returns() {
    let mut refused = 0;
    for name in ["photo.webp", "transparent.webp"] {
        let image = original(name);
        for index in 0..400 {
            let mut damaged = image.clone();
            // Every byte of the headers, and then some of what follows.
            let at = if index < 60 {
                index
            } else {
                index * 7 % image.len()
            };
            damaged[at] ^= 1 << (index % 8);
            refused += usize::from(refusal(&damaged, "", &Limits::default()).is_some());
        }
    }
    assert!(refused > 0);
}
