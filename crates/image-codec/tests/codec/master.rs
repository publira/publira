//! What is kept of an upload in HDR or with colors outside sRGB, and what its
//! variants are made of.

use std::num::NonZeroU32;

use crate::render::{png_in, rendered};
use crate::support::{decode, fixture};
use crate::transcode::{
    AVIF, HEIC, JPEG, JXL, NEW, PNG, Picture, gain_map_metadata, hdr, position, transcoded,
};
use publira_image_codec::{
    Cancellation, Error, InputFormat, Inspected, Limit, Limits, Made, Master, Rect, Rendition,
    Shape, TranscodeFormat, VariantFormat, crop, inspect, page_variants,
};

fn page(image: &[u8], content_type: &str, limits: &Limits) -> Result<Made, Error> {
    let widths = [NonZeroU32::new(24).expect("not zero")];
    let cancellation = Cancellation::default();
    page_variants(image, content_type, &widths, true, limits, &cancellation)
}

fn made(image: &[u8], content_type: &str) -> Made {
    page(image, content_type, &Limits::default()).expect("variants")
}

fn master(image: &[u8], content_type: &str) -> Master {
    made(image, content_type).master.expect("a master")
}

/// The whole of an image as one PNG.
fn whole(image: &[u8], part: Option<Rect>) -> Made {
    let shape = Shape {
        aspect: None,
        width: None,
        height: None,
        format: VariantFormat::Png,
    };
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    crop(image, "", part, &[shape], true, &limits, &cancellation).expect("a crop")
}

/// Nothing here writes HEVC, so the sequence of a HEIC is that of the AVIF under
/// the brands of a HEIC. It is refused before the codec of its frames is read.
#[test]
fn an_animation_is_refused_as_one_in_every_format_of_the_service() {
    let sequence = hdr("sequence.avif");
    let mut heic = sequence.clone();
    let brands = usize::from(heic[3]);
    for brand in heic[8..brands].as_chunks_mut::<4>().0 {
        if brand == b"avif" {
            brand.copy_from_slice(b"heic");
        } else if brand == b"avis" {
            brand.copy_from_slice(b"hevc");
        }
    }
    for (image, content_type, format) in [
        (sequence, AVIF, InputFormat::Avif),
        (heic, HEIC, InputFormat::Heic),
        (hdr("animation.jxl"), JXL, InputFormat::Jxl),
    ] {
        let refused = Err(Error::Animated { format });
        assert_eq!(inspect(&image, content_type, &Limits::default()), refused);
        assert_eq!(
            page(&image, content_type, &Limits::default()).err(),
            Some(Error::Animated { format })
        );
    }
}

#[test]
fn an_inspection_reads_the_formats_with_hdr() {
    for (name, format, width, height) in [
        ("pq-10bit.heic", InputFormat::Heic, 64, 48),
        ("hlg-10bit-turned.heic", InputFormat::Heic, 48, 64),
        ("hlg-10bit.avif", InputFormat::Avif, 64, 48),
        ("pq-10bit.jxl", InputFormat::Jxl, 64, 48),
    ] {
        let inspected = inspect(&hdr(name), format.content_type(), &Limits::default());
        let expected = Inspected {
            format,
            width,
            height,
        };
        assert_eq!(inspected, Ok(expected), "{name}");
    }
    for (name, content_type) in [("gain-map.avif", AVIF), ("apple-gain-map.heic", HEIC)] {
        let image = hdr(name);
        let refused = inspect(&image, content_type, &Limits::default()).err();
        assert!(
            matches!(refused, Some(Error::UnsupportedFeature { .. })),
            "{name}: {refused:?}"
        );
        assert_eq!(
            page(&image, content_type, &Limits::default()).err(),
            refused
        );
    }
}

#[test]
fn a_master_has_the_depth_and_the_color_of_its_upload() {
    use TranscodeFormat::{Avif, Jxl, Png};
    for (name, content_type, format, tolerance) in [
        // With light levels, which a JPEG XL does not hold.
        ("hdr/pq-10bit.png", PNG, Avif, 0.0),
        ("hdr/pq-10bit.heic", HEIC, Avif, 0.01),
        ("hdr/pq-10bit.jxl", JXL, Jxl, 0.01),
        ("hdr/pq-10bit-lossy.jxl", JXL, Jxl, 0.01),
        ("hdr/hlg-10bit.png", PNG, Jxl, 0.0),
        ("hdr/hlg-10bit.avif", AVIF, Jxl, 0.01),
        ("hdr/hlg-10bit-turned.heic", HEIC, Jxl, 0.01),
        ("hdr/p3-12bit.png", PNG, Jxl, 0.0),
        ("hdr/p3-12bit.avif", AVIF, Jxl, 0.01),
        ("originals/display-p3.png", PNG, Jxl, 0.0),
        ("originals/photo-display-p3.jpg", JPEG, Jxl, 0.01),
        ("hdr/pq-16bit.png", PNG, Png, 0.0),
    ] {
        println!("{name}");
        let upload = fixture(name);
        let kept = master(&upload, content_type);
        println!(
            "{:?}: {} of {}",
            kept.format,
            kept.bytes.len(),
            upload.len()
        );
        let expected = Picture::of(&upload, content_type);
        let picture = Picture::of(&kept.bytes, kept.format.content_type());
        picture.assert_close(&expected, tolerance);
        assert_eq!((kept.width, kept.height), (picture.width, picture.height));
        assert!(picture.light == expected.light, "other light levels");
        assert!(picture.display == expected.display, "another display");
        // libjxl writes one that amounts to primaries and a curve as those.
        let is_lossy_jxl = tolerance > 0.0 && kept.format == Jxl;
        assert!(
            picture.profile == expected.profile || is_lossy_jxl,
            "another profile"
        );
        assert_eq!(kept.format, format);
    }
}

#[test]
fn a_master_has_the_gain_map_of_its_upload() {
    for name in ["gain-map.jpg", "gain-map-mono.jpg", "gain-map-whole.jpg"] {
        let upload = hdr(name);
        let kept = master(&upload, JPEG);
        assert_eq!(kept.format, TranscodeFormat::Jxl, "{name}");
        position(&kept.bytes, gain_map_metadata(&upload), 0);

        let [full, original] =
            [(&kept.bytes, JXL), (&upload, JPEG)].map(|(image, content_type)| {
                let full = rendered(image, content_type, Rendition::Full, TranscodeFormat::Png);
                Picture::read(&full.expect("an HDR rendition").bytes)
            });
        // An error in the map is one in the brightness.
        full.assert_close(&original, 0.02);
    }
}

/// So the master alone is enough to make a variant again, as it is stored.
#[test]
fn the_variants_are_made_of_the_master() {
    for (name, content_type) in [
        ("hdr/pq-10bit.png", PNG),
        ("hdr/hlg-10bit-turned.heic", HEIC),
        ("hdr/p3-12bit.avif", AVIF),
        ("hdr/pq-10bit-lossy.jxl", JXL),
        ("hdr/gain-map.jpg", JPEG),
        ("originals/photo-display-p3.jpg", JPEG),
    ] {
        let upload = fixture(name);
        let part = Rect {
            x: 5,
            y: 7,
            width: 31,
            height: 23,
        };
        let of_part = whole(&upload, Some(part));
        let kept = of_part.master.expect("a master");
        assert_eq!(of_part.variants[0].part, part);

        let kept_type = kept.format.content_type();
        let expected = rendered(&kept.bytes, kept_type, Rendition::Sdr, TranscodeFormat::Png);
        let expected = decode(PNG, &expected.expect("an SDR rendition").bytes);
        let stored = decode(PNG, &whole(&upload, None).variants[0].bytes);
        assert_eq!(
            (kept.width, kept.height),
            (stored.width as u32, stored.height as u32)
        );
        assert!(stored.rgba == expected.rgba, "{name}: other pixels");

        let columns = |y: usize| y * stored.width + 5..y * stored.width + 36;
        let expected: Vec<_> = (7..30).flat_map(|y| &expected.rgba[columns(y)]).collect();
        let cut = decode(PNG, &of_part.variants[0].bytes);
        assert!(cut.rgba.iter().eq(expected), "{name}: another part");

        let page = made(&upload, content_type);
        assert_eq!(page.master.as_ref(), Some(&kept), "{name}");
        let expected = Rect {
            x: 0,
            y: 0,
            width: kept.width,
            height: kept.height,
        };
        assert!(page.variants.iter().all(|variant| variant.part == expected));
    }
}

/// A chunk of a PNG that is no part of the image, after its header.
fn with_chunk(png: &[u8], kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    const HEADER: usize = 33;
    let mut chunk = u32::try_from(data.len())
        .expect("short")
        .to_be_bytes()
        .to_vec();
    chunk.extend(kind);
    chunk.extend(data);
    let mut crc = u32::MAX;
    for byte in &chunk[4..] {
        crc ^= u32::from(*byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ (0xedb8_8320 & (crc & 1).wrapping_neg());
        }
    }
    chunk.extend((!crc).to_be_bytes());
    [&png[..HEADER], &chunk, &png[HEADER..]].concat()
}

#[test]
fn a_master_carries_no_private_metadata() {
    const SECRET: &[u8] = b"35.6586N 139.7454E";
    let exif = [&b"II*\0\x08\0\0\0\0\0\0\0\0\0"[..], SECRET].concat();
    let xmp = [&b"http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>"[..], SECRET].concat();

    let png = with_chunk(&hdr("hlg-10bit.png"), b"eXIf", &exif);
    let png = with_chunk(&png, b"tEXt", &[b"Location\0", SECRET].concat());
    let mut jpeg = hdr("gain-map.jpg");
    // After what says where the gain map is, which counts from there on.
    let at = position(&jpeg, b"\xff\xdb", 0);
    let segment = |data: &[u8]| {
        let length = u16::try_from(data.len() + 2).expect("short").to_be_bytes();
        [&b"\xff\xe1"[..], &length, data].concat()
    };
    let segments = [
        segment(&[&b"Exif\0\0"[..], &exif].concat()),
        segment(&xmp),
        [&b"\xff\xfe\0\x14"[..], SECRET].concat(),
    ];
    let photo = fixture("originals/photo-display-p3.jpg");
    let photo = [&photo[..2], &segments.concat(), &photo[2..]].concat();
    // The gain map has metadata of its own.
    let start = position(&jpeg, b"\xff\xd8\xff", at);
    position(&jpeg[start..], b"\xff\xdb", 0);
    jpeg.extend(SECRET);
    let mut jxl = transcoded(&hdr("gain-map.jpg"), JPEG, TranscodeFormat::Jxl, 100)
        .expect("a JPEG XL")
        .bytes;
    for (kind, data) in [(b"Exif", [&[0; 4], &exif[..]].concat()), (b"xml ", xmp)] {
        let size = u32::try_from(data.len() + 8).expect("short");
        jxl.extend(size.to_be_bytes());
        jxl.extend(kind);
        jxl.extend(data);
    }

    for (upload, content_type) in [(png, PNG), (photo, JPEG), (jpeg, JPEG), (jxl, JXL)] {
        position(&upload, SECRET, 0);
        let made = made(&upload, content_type);
        let kept = made.master.expect("a master").bytes;
        for image in made
            .variants
            .iter()
            .map(|variant| &variant.bytes)
            .chain([&kept])
        {
            for private in [SECRET, b"Exif", b"eXIf", b"xmpmeta"] {
                let is_kept = image.windows(private.len()).any(|bytes| bytes == private);
                assert!(
                    !is_kept,
                    "{content_type}: {}",
                    String::from_utf8_lossy(private)
                );
            }
        }
    }
}

#[test]
fn an_upload_that_srgb_has_all_of_has_no_master() {
    for (name, content_type) in [
        ("originals/photo.jpg", JPEG),
        ("originals/cmyk.jpg", JPEG),
        ("originals/gray-profile.jpg", JPEG),
        ("originals/transparent.png", PNG),
        ("originals/gray16.png", PNG),
        ("originals/still.gif", "image/gif"),
        ("originals/photo.webp", "image/webp"),
        ("hdr/srgb.png", PNG),
        ("hdr/srgb.heic", HEIC),
    ] {
        assert_eq!(made(&fixture(name), content_type).master, None, "{name}");
    }
    let of_heic = whole(&hdr("srgb.heic"), None);
    let of_png = whole(&hdr("srgb.png"), None);
    let [heic, png] = [of_heic, of_png].map(|made| decode(PNG, &made.variants[0].bytes));
    assert!(heic.difference(&png) < 3.0);
}

#[test]
fn a_master_is_made_only_when_it_is_asked_for() {
    let image = hdr("hlg-10bit.png");
    let (limits, cancellation) = (Limits::default(), Cancellation::default());
    let without = page_variants(&image, PNG, &[], false, &limits, &cancellation);
    let without = without.expect("variants");
    assert_eq!(without.master, None);
    let with = page_variants(&image, PNG, &[], true, &limits, &cancellation);
    assert_eq!(without.variants, with.expect("variants").variants);
}

/// As it was before anything was read of its color. The formats that came with
/// HDR have no such past.
#[test]
fn a_png_without_a_mapping_is_taken_for_srgb() {
    let samples: Vec<u8> = (0..24 * 24 * 3).map(|index| (index % 251) as u8).collect();
    let png = |points| png_in(points, 24, png::BitDepth::Eight, &samples);
    let plain = whole(&png([1, 13, 0, 1]), None);
    let plain = decode(PNG, &plain.variants[0].bytes);
    for points in [[4, 13, 0, 1], [1, 17, 0, 1], [9, 16, 0, 0]] {
        let made = whole(&png(points), None);
        assert_eq!(made.master, None);
        assert!(decode(PNG, &made.variants[0].bytes).rgba == plain.rgba);
    }

    let avif = transcoded(&png([4, 13, 0, 1]), PNG, TranscodeFormat::Avif, 100).expect("an AVIF");
    let refused = page(&avif.bytes, AVIF, &Limits::default());
    assert!(
        matches!(refused, Err(Error::UnsupportedFeature { .. })),
        "{refused:?}"
    );
}

/// Its map says nothing that can be used, and its image is one like any other.
#[test]
fn a_gain_map_that_is_not_read_is_left_out() {
    let whole_jpeg = hdr("gain-map.jpg");
    let base = whole_jpeg
        .windows(3)
        .rposition(|bytes| bytes == b"\xff\xd8\xff");
    let cut = &whole_jpeg[..base.expect("a gain map") + 40];
    let refused = transcoded(cut, JPEG, TranscodeFormat::Jxl, 80);
    assert!(refused.is_err());
    let [without, with] = [cut, &whole_jpeg].map(|jpeg| made(jpeg, JPEG));
    assert_eq!(without.variants.len(), with.variants.len());
    for (without, with) in without.variants.iter().zip(&with.variants) {
        let [without, with] = [without, with].map(|variant| decode(JPEG, &variant.bytes));
        assert!(without.exact_difference(&with) < 3.0);
    }
}

/// The variants alone count against the limit on what is made, so asking for a
/// master refuses no upload.
#[test]
fn a_master_takes_nothing_of_the_limit_on_the_variants() {
    let upload = hdr("hlg-10bit.png");
    let all = made(&upload, PNG);
    let together: usize = all.variants.iter().map(|variant| variant.bytes.len()).sum();
    let under = |output_bytes| {
        let limits = Limits {
            output_bytes,
            ..Limits::default()
        };
        page(&upload, PNG, &limits)
    };
    let together = together as u64;
    assert_eq!(under(together), Ok(all));
    assert_eq!(
        under(together - 1),
        Err(Error::LimitExceeded {
            limit: Limit::OutputBytes,
            maximum: together - 1,
        })
    );
}

#[test]
fn a_damaged_upload_is_refused_or_read_and_never_worse() {
    for (name, content_type) in NEW {
        let whole = hdr(name);
        let limits = Limits::default();
        for length in (12..whole.len()).step_by(whole.len() / 40 + 1) {
            let _ = inspect(&whole[..length], content_type, &limits);
        }
        for at in (12..whole.len()).step_by(whole.len() / 50 + 1) {
            let mut damaged = whole.clone();
            damaged[at] ^= 0xff;
            let _ = inspect(&damaged, content_type, &limits);
            let _ = page(&damaged, content_type, &limits);
        }
        let past = Limits {
            pixels: 64 * 48 - 1,
            ..limits
        };
        let refused = inspect(&whole, content_type, &past);
        assert!(
            matches!(
                refused,
                Err(Error::LimitExceeded {
                    limit: Limit::Pixels,
                    ..
                })
            ),
            "{name}: {refused:?}"
        );
    }
}
