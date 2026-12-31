//! Holds the conversions to what image delivery makes of the same originals
//! today, the renditions under `fixtures/delivered/`.

use std::num::NonZeroU32;

use crate::support::{decode, fixture};
use publira_image_codec::{Cancellation, Limits, OutputFormat, Quality, Transform, convert};
use serde_json::Value;

/// The mean difference a channel may have from the delivered rendition, of 255.
/// The two resize by different arithmetic, and convert CMYK through different
/// intermediate spaces; `photo.jpg` scaled down and shifted by one pixel is off by more than 5.
const TOLERANCE: f64 = 2.5;

fn number(row: &Value, name: &str) -> Option<u32> {
    let value = row.get(name)?.as_u64().expect("a number");
    Some(u32::try_from(value).expect("a u32"))
}

#[test]
fn conversions_match_what_image_delivery_makes() {
    let rows: Vec<Value> =
        serde_json::from_slice(&fixture("conversions.json")).expect("conversions.json");
    assert!(!rows.is_empty());

    let mut failures = Vec::new();
    for row in &rows {
        let text = |name: &str| row[name].as_str().expect("a string");
        let (delivered, format) = (text("delivered"), text("format"));
        let transform = Transform {
            format: match format {
                "image/webp" => OutputFormat::WebP,
                "image/avif" => OutputFormat::Avif,
                other => panic!("{other} is not encoded"),
            },
            width: number(row, "width").and_then(NonZeroU32::new),
            height: number(row, "height").and_then(NonZeroU32::new),
            quality: number(row, "quality")
                .map(|quality| Quality::new(quality.try_into().expect("a u8")).expect("1 to 100")),
            puzzle_seed: None,
        };
        let original = fixture(&format!("originals/{}", text("original")));
        let converted = convert(
            &original,
            text("contentType"),
            &transform,
            &Limits::default(),
            &Cancellation::default(),
        )
        .unwrap_or_else(|error| panic!("{delivered}: {error}"));

        let size = [&row["size"][0], &row["size"][1]].map(|side| side.as_u64().expect("a side"));
        assert_eq!(
            [converted.width, converted.height].map(u64::from),
            size,
            "{delivered}"
        );
        let ours = decode(format, &converted.bytes);
        let theirs = decode(format, &fixture(&format!("delivered/{delivered}")));
        assert_eq!(
            (ours.width, ours.height),
            (theirs.width, theirs.height),
            "{delivered}"
        );
        assert!(
            ours.profile == theirs.profile,
            "{delivered}: another color profile"
        );
        let difference = ours.difference(&theirs);
        println!("{delivered}: {difference:.2}");
        if difference > TOLERANCE {
            failures.push(format!("{delivered}: {difference:.2}"));
        }
    }
    assert!(failures.is_empty(), "too far from delivery: {failures:#?}");
}
