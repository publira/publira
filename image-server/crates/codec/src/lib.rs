//! Decodes the originals image delivery converts, applies its transform, and
//! encodes the rendition, calling each native codec directly.
//!
//! [`convert`] is the whole API. It runs on the calling thread and starts
//! none, so a caller bounds the CPU and the memory conversions take by
//! bounding how many it runs at once.

mod avif;
mod cancellation;
mod color;
mod error;
mod gif;
mod jpeg;
mod limits;
mod orientation;
mod plan;
mod png;
mod raster;
mod sink;
mod webp;

use std::num::NonZeroU32;

pub use cancellation::Cancellation;
pub use error::{Error, Limit};
pub use limits::Limits;

use orientation::Orientation;

/// A format [`convert`] decodes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum InputFormat {
    Jpeg,
    Png,
    Gif,
}

impl InputFormat {
    #[must_use]
    pub fn content_type(self) -> &'static str {
        match self {
            Self::Jpeg => "image/jpeg",
            Self::Png => "image/png",
            Self::Gif => "image/gif",
        }
    }

    fn declared(content_type: &str) -> Option<Self> {
        let essence = content_type.split(';').next().unwrap_or_default().trim();
        [Self::Jpeg, Self::Png, Self::Gif]
            .into_iter()
            .find(|format| essence.eq_ignore_ascii_case(format.content_type()))
    }

    fn sniffed(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(b"\xff\xd8\xff") {
            Some(Self::Jpeg)
        } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
            Some(Self::Gif)
        } else {
            None
        }
    }
}

/// A format [`convert`] encodes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OutputFormat {
    /// Made of every [`InputFormat`].
    WebP,
    /// Made of a JPEG only.
    Avif,
}

impl OutputFormat {
    #[must_use]
    pub fn content_type(self) -> &'static str {
        match self {
            Self::WebP => "image/webp",
            Self::Avif => "image/avif",
        }
    }

    /// What Manael encodes at when a request names no quality.
    fn default_quality(self) -> Quality {
        match self {
            Self::WebP => Quality(90),
            Self::Avif => Quality(60),
        }
    }
}

/// An encoder quality from 1 to 100.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Quality(u8);

impl Quality {
    #[must_use]
    pub fn new(value: u8) -> Option<Self> {
        (1..=100).contains(&value).then_some(Self(value))
    }

    #[must_use]
    pub fn get(self) -> u8 {
        self.0
    }
}

/// What [`convert`] makes of an original.
///
/// `width` and `height` are the box the image is scaled down to fit, as it is
/// displayed, keeping its aspect ratio. A side left out does not limit the
/// image, and an image that fits already keeps its size: nothing is enlarged.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Transform {
    pub format: OutputFormat,
    pub width: Option<NonZeroU32>,
    pub height: Option<NonZeroU32>,
    pub quality: Option<Quality>,
}

impl Transform {
    #[must_use]
    pub fn new(format: OutputFormat) -> Self {
        Self {
            format,
            width: None,
            height: None,
            quality: None,
        }
    }
}

/// A rendition [`convert`] made.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Converted {
    pub bytes: Vec<u8>,
    pub format: OutputFormat,
    pub width: u32,
    pub height: u32,
}

/// Converts `original`, stored as `content_type`, into the rendition
/// `transform` describes.
///
/// The decoder is the one `content_type` names, and only when the bytes are in
/// that format too. The image comes out upright, with its orientation applied
/// to the pixels. An RGB color profile is carried over; CMYK is converted to
/// sRGB. An animation is not converted: [`Error::Animated`].
///
/// A conversion `cancellation` stops ends with [`Error::Cancelled`] once the
/// step it is in is over. Encoding a WebP stops partway; decoding, resizing,
/// and encoding an AVIF each run to their end, because the libraries offer no
/// way to interrupt them.
///
/// # Errors
///
/// Every refusal and failure is an [`Error`], and none of them leaves memory
/// or a native handle behind.
pub fn convert(
    original: &[u8],
    content_type: &str,
    transform: &Transform,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Converted, Error> {
    cancellation.check()?;
    limits.check(Limit::InputBytes, original.len() as u64)?;

    let sniffed = InputFormat::sniffed(original);
    let input = InputFormat::declared(content_type)
        .filter(|declared| Some(*declared) == sniffed)
        .ok_or_else(|| Error::UnsupportedFormat {
            declared: content_type.to_owned(),
            sniffed,
        })?;
    if transform.format == OutputFormat::Avif && input != InputFormat::Jpeg {
        return Err(Error::UnsupportedConversion {
            input,
            output: transform.format,
        });
    }

    let orientation = match input {
        InputFormat::Gif => Orientation::default(),
        InputFormat::Jpeg | InputFormat::Png => Orientation::read(original),
    };
    let (raster, plan) = match input {
        InputFormat::Jpeg => jpeg::decode(original, orientation, transform, limits)?,
        InputFormat::Png => png::decode(original, orientation, transform, limits)?,
        InputFormat::Gif => gif::decode(original, transform, limits)?,
    };
    cancellation.check()?;
    let raster = raster.resized(plan.width, plan.height)?;
    cancellation.check()?;
    let raster = raster.oriented(orientation);
    cancellation.check()?;

    let quality = transform
        .quality
        .unwrap_or_else(|| transform.format.default_quality());
    let bytes = match transform.format {
        OutputFormat::WebP => webp::encode(&raster, quality, limits, cancellation)?,
        OutputFormat::Avif => avif::encode(&raster, quality, limits)?,
    };
    Ok(Converted {
        bytes,
        format: transform.format,
        width: raster.width,
        height: raster.height,
    })
}
