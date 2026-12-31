//! What holds whatever image delivery does today: the refusals, the limits,
//! and the places the two differ.

use std::num::NonZeroU32;

use crate::support::{decode, fixture};
use publira_image_codec::{
    Cancellation, Converted, Error, InputFormat, Limit, Limits, OutputFormat, Transform, convert,
};

const ORIGINALS: [(&str, &str); 7] = [
    ("photo.jpg", "image/jpeg"),
    ("photo-progressive.jpg", "image/jpeg"),
    ("cmyk-profile.jpg", "image/jpeg"),
    ("transparent.png", "image/png"),
    ("palette.png", "image/png"),
    ("gray16.png", "image/png"),
    ("still.gif", "image/gif"),
];

fn original(name: &str) -> Vec<u8> {
    fixture(&format!("originals/{name}"))
}

fn to_webp(bytes: &[u8], content_type: &str, limits: &Limits) -> Result<Converted, Error> {
    convert(
        bytes,
        content_type,
        &Transform::new(OutputFormat::WebP),
        limits,
        &Cancellation::default(),
    )
}

fn exceeded<T>(result: Result<T, Error>) -> Option<Limit> {
    match result {
        Err(Error::LimitExceeded { limit, .. }) => Some(limit),
        _ => None,
    }
}

/// Every format is made of the same pixels, so an AVIF looks as the WebP does.
#[test]
fn an_avif_shows_what_a_webp_of_the_same_original_does() {
    for (name, content_type, size) in [
        ("orientation-6.jpg", "image/jpeg", (80, 120)),
        ("orientation-6.png", "image/png", (80, 120)),
        ("display-p3.png", "image/png", (120, 80)),
        ("palette.png", "image/png", (120, 80)),
        ("gray16.png", "image/png", (120, 80)),
        ("transparent.png", "image/png", (120, 80)),
        ("still.gif", "image/gif", (120, 80)),
        ("transparent.gif", "image/gif", (120, 80)),
        ("photo.webp", "image/webp", (120, 80)),
        ("transparent.webp", "image/webp", (120, 80)),
    ] {
        let [avif, webp] = [OutputFormat::Avif, OutputFormat::WebP].map(|format| {
            let transform = Transform {
                width: NonZeroU32::new(size.0),
                ..Transform::new(format)
            };
            let made = convert(
                &original(name),
                content_type,
                &transform,
                &Limits::default(),
                &Cancellation::default(),
            )
            .unwrap_or_else(|error| panic!("{name}: {error}"));
            assert_eq!((made.width, made.height), size, "{name}");
            decode(made.content_type, &made.bytes)
        });
        assert_eq!((avif.width, avif.height), (webp.width, webp.height));
        assert!(avif.profile == webp.profile, "{name}: another profile");
        let difference = avif.difference(&webp);
        assert!(difference < 4.0, "{name}: {difference:.2}");
        let pixels = avif.rgba.iter().zip(&webp.rgba);
        let furthest = pixels.map(|(ours, theirs)| ours[3].abs_diff(theirs[3]));
        let furthest = furthest.max().expect("a pixel");
        assert!(furthest < 32, "{name}: an alpha is off by {furthest}");
        let is_transparent = avif.rgba.iter().any(|pixel| pixel[3] == 0);
        assert_eq!(is_transparent, name.starts_with("transparent"), "{name}");
        assert!(avif.rgba.iter().any(|pixel| pixel[3] == 255), "{name}");
    }
}

#[test]
fn an_animation_is_refused() {
    for (name, content_type, format) in [
        ("animation.gif", "image/gif", InputFormat::Gif),
        ("animation.png", "image/png", InputFormat::Png),
    ] {
        for output in [OutputFormat::WebP, OutputFormat::Avif] {
            let refused = convert(
                &original(name),
                content_type,
                &Transform::new(output),
                &Limits::default(),
                &Cancellation::default(),
            );
            assert_eq!(refused, Err(Error::Animated { format }), "{name}");
        }
    }
}

#[test]
fn a_type_that_is_not_what_the_bytes_hold_is_refused() {
    let jpeg = original("photo.jpg");
    for (bytes, content_type, sniffed) in [
        (&jpeg[..], "image/png", Some(InputFormat::Jpeg)),
        (&jpeg[..], "image/webp", Some(InputFormat::Jpeg)),
        (&jpeg[..], "", Some(InputFormat::Jpeg)),
        (
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            "image/svg+xml",
            None,
        ),
        (
            b"RIFF\x00\x00\x00\x00WEBPVP8 ",
            "image/png",
            Some(InputFormat::WebP),
        ),
        (b"", "image/jpeg", None),
    ] {
        let refused = to_webp(bytes, content_type, &Limits::default());
        assert_eq!(
            refused,
            Err(Error::UnsupportedFormat {
                declared: content_type.to_owned(),
                sniffed,
            })
        );
    }
    assert!(to_webp(&jpeg, "Image/JPEG; foo=bar", &Limits::default()).is_ok());
}

#[test]
fn a_truncated_image_is_malformed() {
    for (name, content_type) in ORIGINALS {
        let bytes = original(name);
        let whole = bytes.len();
        for length in [16, whole / 4, whole / 2, whole * 9 / 10] {
            let result = to_webp(&bytes[..length], content_type, &Limits::default());
            assert!(
                matches!(result, Err(Error::Malformed { .. })),
                "{name} cut to {length}: {result:?}"
            );
        }
    }
}

/// A damaged image is refused or decoded to something, and never takes the
/// process with it.
#[test]
fn a_damaged_image_returns() {
    let transform = Transform {
        width: NonZeroU32::new(40),
        ..Transform::new(OutputFormat::WebP)
    };
    // A fixed sequence, so that a failure can be repeated.
    let mut state = 0x2545_f491_4f6c_dd1d_u64;
    let mut random = |below: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        usize::try_from(state % below as u64).expect("below a usize")
    };
    let mut refused = 0;
    for (name, content_type) in ORIGINALS {
        let bytes = original(name);
        for _ in 0..200 {
            let mut damaged = bytes.clone();
            for _ in 0..=random(4) {
                // Half of the damage goes to the headers.
                let within = if random(2) == 0 { 700 } else { bytes.len() };
                let index = random(within.min(bytes.len()));
                damaged[index] ^= 1 << random(8);
            }
            refused += usize::from(
                convert(
                    &damaged,
                    content_type,
                    &transform,
                    &Limits::default(),
                    &Cancellation::default(),
                )
                .is_err(),
            );
        }
    }
    assert!(refused > 0);
}

#[test]
fn an_original_past_a_limit_is_refused() {
    let default = Limits::default();
    for (name, content_type) in ORIGINALS {
        let bytes = original(name);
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
                    width: 100,
                    ..default
                },
                Limit::Width,
            ),
            (
                Limits {
                    height: 60,
                    ..default
                },
                Limit::Height,
            ),
            (
                Limits {
                    pixels: 1000,
                    ..default
                },
                Limit::Pixels,
            ),
            (
                Limits {
                    decoded_bytes: 4000,
                    ..default
                },
                Limit::DecodedBytes,
            ),
            (
                Limits {
                    output_bytes: 20,
                    ..default
                },
                Limit::OutputBytes,
            ),
        ] {
            assert_eq!(
                exceeded(to_webp(&bytes, content_type, &limits)),
                Some(limit),
                "{name}"
            );
        }
    }

    let limits = Limits {
        output_bytes: 100,
        ..default
    };
    let avif = Transform::new(OutputFormat::Avif);
    let refused = convert(
        &original("photo.jpg"),
        "image/jpeg",
        &avif,
        &limits,
        &Cancellation::default(),
    );
    assert_eq!(exceeded(refused), Some(Limit::OutputBytes));
}

/// CMYK is held beside the RGB it is converted to, seven bytes a pixel.
#[test]
fn the_decoded_limit_counts_the_copy_cmyk_is_converted_to() {
    let cmyk = original("cmyk.jpg");
    let within = Limits {
        decoded_bytes: 240 * 160 * 7,
        ..Limits::default()
    };
    assert!(to_webp(&cmyk, "image/jpeg", &within).is_ok());
    let past = Limits {
        decoded_bytes: 240 * 160 * 7 - 1,
        ..Limits::default()
    };
    let refused = to_webp(&cmyk, "image/jpeg", &past);
    assert_eq!(exceeded(refused), Some(Limit::DecodedBytes));
}

/// A gray sample of 16 bits is held beside the three it is widened to, eight
/// bytes a pixel.
#[test]
fn the_decoded_limit_counts_both_bytes_of_a_sample() {
    let gray = original("gray16.png");
    let within = Limits {
        decoded_bytes: 240 * 160 * 8,
        ..Limits::default()
    };
    assert!(to_webp(&gray, "image/png", &within).is_ok());
    let past = Limits {
        decoded_bytes: 240 * 160 * 8 - 1,
        ..Limits::default()
    };
    let refused = to_webp(&gray, "image/png", &past);
    assert_eq!(exceeded(refused), Some(Limit::DecodedBytes));
}

#[test]
fn the_decoded_limit_counts_the_profile_a_png_holds_compressed() {
    let png = original("display-p3.png");
    let converted = to_webp(&png, "image/png", &Limits::default()).expect("a WebP");
    let profile = decode("image/webp", &converted.bytes)
        .profile
        .expect("a profile")
        .len() as u64;
    let held = u64::from(converted.width) * u64::from(converted.height) * 3 + profile * 2;
    let within = Limits {
        decoded_bytes: held,
        ..Limits::default()
    };
    assert!(to_webp(&png, "image/png", &within).is_ok());
    let past = Limits {
        decoded_bytes: held - 1,
        ..Limits::default()
    };
    let refused = to_webp(&png, "image/png", &past);
    assert_eq!(exceeded(refused), Some(Limit::DecodedBytes));
}

/// The canvas and the frame drawn on it are held together, and either may be
/// the larger.
#[test]
fn the_decoded_limit_counts_a_gif_frame_larger_than_its_canvas() {
    let mut gif = original("still.gif");
    gif[6..10].copy_from_slice(&[60, 0, 40, 0]);
    let held = (60 * 40 + 120 * 80) * 4;
    let within = Limits {
        decoded_bytes: held,
        ..Limits::default()
    };
    let converted = to_webp(&gif, "image/gif", &within).expect("a WebP");
    assert_eq!((converted.width, converted.height), (60, 40));
    let past = Limits {
        decoded_bytes: held - 1,
        ..Limits::default()
    };
    let refused = to_webp(&gif, "image/gif", &past);
    assert_eq!(exceeded(refused), Some(Limit::DecodedBytes));
}

/// A header states a size no pixels follow, so an image refused for it is
/// refused before anything of that size is allocated.
#[test]
fn a_small_file_that_states_a_large_size_is_refused() {
    let mut jpeg = original("photo.jpg");
    let frame = jpeg
        .windows(2)
        .position(|marker| marker == b"\xff\xc0")
        .expect("a baseline frame header");
    // The most libjpeg-turbo takes is 65500.
    jpeg[frame + 5..frame + 9].fill(0xf0);
    let refused = to_webp(&jpeg, "image/jpeg", &Limits::default());
    assert_eq!(exceeded(refused), Some(Limit::Pixels));

    let mut gif = original("still.gif");
    gif[6..10].fill(0xff);
    let refused = to_webp(&gif, "image/gif", &Limits::default());
    assert_eq!(exceeded(refused), Some(Limit::Pixels));

    // Its header chunk, with the checksum that goes with 60000x60000.
    let mut png = original("transparent.png");
    png[16..20].copy_from_slice(&60_000_u32.to_be_bytes());
    png[20..24].copy_from_slice(&60_000_u32.to_be_bytes());
    let checksum = crc32(&png[12..29]);
    png[29..33].copy_from_slice(&checksum.to_be_bytes());
    let refused = to_webp(&png, "image/png", &Limits::default());
    assert_eq!(exceeded(refused), Some(Limit::Pixels));
}

fn crc32(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(u32::MAX, |sum, &byte| {
        (0..8).fold(sum ^ u32::from(byte), |sum, _| {
            (sum >> 1) ^ (0xedb8_8320 * (sum & 1))
        })
    })
}

#[test]
fn an_image_too_wide_for_webp_is_refused() {
    let wide = original("wide.jpg");
    assert_eq!(
        to_webp(&wide, "image/jpeg", &Limits::default()),
        Err(Error::UnencodableSize {
            content_type: "image/webp",
            width: 20_000,
            height: 8,
        })
    );

    let scaled = Transform {
        width: NonZeroU32::new(10_000),
        ..Transform::new(OutputFormat::WebP)
    };
    let scaled = convert(
        &wide,
        "image/jpeg",
        &scaled,
        &Limits::default(),
        &Cancellation::default(),
    )
    .expect("a WebP");
    assert_eq!((scaled.width, scaled.height), (10_000, 4));

    let avif = Transform::new(OutputFormat::Avif);
    let avif = convert(
        &wide,
        "image/jpeg",
        &avif,
        &Limits::default(),
        &Cancellation::default(),
    )
    .expect("an AVIF");
    assert_eq!((avif.width, avif.height), (20_000, 8));
}

#[test]
fn a_cancelled_conversion_does_not_start() {
    let cancellation = Cancellation::default();
    cancellation.clone().cancel();
    let refused = convert(
        &original("photo.jpg"),
        "image/jpeg",
        &Transform::new(OutputFormat::WebP),
        &Limits::default(),
        &cancellation,
    );
    assert_eq!(refused, Err(Error::Cancelled));
}
