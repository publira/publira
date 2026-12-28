//! Decodes images, transforms them, and encodes the result, calling each native
//! codec directly.
//!
//! [`convert`] makes what image delivery serves. [`page_variants`] and [`crop`]
//! make what is stored of an upload, the [`Master`] of one in HDR included,
//! [`inspect`] checks one, and
//! [`episode_preview`] renders the preview of a page. [`transcode`] brings an
//! image of any format with HDR in it from one to another as it is, [`render`]
//! makes the renditions of one, that for SDR included, and [`render_part`] makes
//! what image delivery serves of a master. Each runs on the calling thread and
//! starts none, so a caller bounds the CPU and the memory they take by bounding how
//! many it runs at once.

mod avif;
mod blur;
mod cancellation;
mod codecs;
mod color;
mod error;
mod gain;
mod gain_map;
mod gamut;
mod gif;
mod heif;
mod jpeg;
mod jxl;
mod light;
mod limits;
mod master;
mod orientation;
mod plan;
mod png;
mod raster;
mod render;
mod sink;
mod tone;
mod transcode;
mod variant;
mod webp;

use std::num::NonZeroU32;

pub use cancellation::Cancellation;
pub use codecs::verify_codecs;
pub use error::{Error, Limit};
pub use limits::Limits;
pub use master::Master;
pub use render::{Cut, RENDITION_POLICY_VERSION, Rendition, render, render_part};
pub use transcode::{TranscodeFormat, Transcoded, transcode};
pub use variant::{
    Inspected, Made, Rect, Shape, Variant, VariantFormat, crop, episode_preview, inspect,
    page_variants,
};

use orientation::Orientation;
use plan::{Bounds, Plan};
use raster::Raster;

/// A format an image is decoded from.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum InputFormat {
    Jpeg,
    Png,
    Gif,
    /// Not taken by [`convert`].
    WebP,
    /// Not taken by [`convert`], as are the two after it.
    Heic,
    Avif,
    Jxl,
}

impl InputFormat {
    #[must_use]
    pub fn content_type(self) -> &'static str {
        match self {
            Self::Jpeg => "image/jpeg",
            Self::Png => "image/png",
            Self::Gif => "image/gif",
            Self::WebP => "image/webp",
            Self::Heic => "image/heic",
            Self::Avif => "image/avif",
            Self::Jxl => "image/jxl",
        }
    }

    /// The format [`convert`] takes `content_type` for.
    fn declared(content_type: &str) -> Option<Self> {
        Self::among(&[Self::Jpeg, Self::Png, Self::Gif], content_type)
    }

    /// The one of `formats` that `content_type` names.
    fn among(formats: &[Self], content_type: &str) -> Option<Self> {
        let essence = content_type.split(';').next().unwrap_or_default().trim();
        formats
            .iter()
            .copied()
            .find(|format| essence.eq_ignore_ascii_case(format.content_type()))
    }

    fn sniffed(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(b"\xff\xd8\xff") {
            Some(Self::Jpeg)
        } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
            Some(Self::Gif)
        } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
            Some(Self::WebP)
        } else if bytes.starts_with(b"\xff\x0a") || bytes.starts_with(b"\0\0\0\x0cJXL \r\n\x87\n") {
            Some(Self::Jxl)
        } else {
            Self::branded(bytes)
        }
    }

    /// The format an ISO base media file names among its brands. The major one
    /// may only say that it holds an image, or a sequence of them.
    fn branded(bytes: &[u8]) -> Option<Self> {
        let (size, rest) = bytes.split_first_chunk::<4>()?;
        let contents = rest.strip_prefix(b"ftyp")?;
        let length = usize::try_from(u32::from_be_bytes(*size))
            .ok()?
            .checked_sub(8)?;
        let (brands, _) = contents.get(..length)?.as_chunks::<4>();
        let (major, others) = brands.split_first()?;
        // After the major brand comes its version.
        [major]
            .into_iter()
            .chain(others.iter().skip(1))
            .find_map(|brand| match brand {
                b"heic" | b"heix" | b"heim" | b"heis" | b"hevc" | b"hevx" => Some(Self::Heic),
                b"avif" | b"avis" => Some(Self::Avif),
                _ => None,
            })
    }

    /// The refusal of a format that [`convert`] and [`episode_preview`] do not take.
    fn refused(self) -> Error {
        Error::UnsupportedFormat {
            declared: self.content_type().to_owned(),
            sniffed: Some(self),
        }
    }
}

/// A format [`convert`] encodes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OutputFormat {
    /// Made of every [`InputFormat`] that [`convert`] takes.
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

    /// What a request that names no quality gets: Manael's defaults. In `pnpm
    /// bench:image-delivery` they bring a page of a manga or in color as close to
    /// its original as Manael's, at the same size. A large photograph as an AVIF
    /// is half the size instead, with an SSIM 0.002 lower: 67 makes up for that,
    /// and makes a page in color a third larger.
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

    /// Whether the chroma is kept at the resolution of the image: from where
    /// libvips stops subsampling it.
    fn keeps_chroma(self) -> bool {
        self.0 >= 90
    }

    /// Whether a format that can keeps every sample as it is.
    fn is_lossless(self) -> bool {
        self.0 == 100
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

/// What becomes of an image that holds several.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Animation {
    Refused,
    /// The first image is read, and the others are not.
    FirstImage,
}

/// Decodes an image, scaled down as far as its decoder does it on the way to
/// fitting `bounds`, and plans the resize that is left.
fn decode(
    image: &[u8],
    input: InputFormat,
    orientation: Orientation,
    bounds: Bounds,
    animation: Animation,
    limits: &Limits,
) -> Result<(Raster, Plan), Error> {
    match input {
        InputFormat::Jpeg => jpeg::decode(image, orientation, bounds, limits),
        InputFormat::Png => png::decode(image, orientation, bounds, animation, limits),
        InputFormat::Gif => gif::decode(image, bounds, animation, limits),
        InputFormat::WebP => {
            let raster = webp::decode(image, limits)?;
            let plan = Plan::new(raster.width, raster.height, orientation, bounds);
            Ok((raster, plan))
        }
        InputFormat::Heic | InputFormat::Avif | InputFormat::Jxl => Err(input.refused()),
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
        InputFormat::Jpeg | InputFormat::Png => Orientation::read(original),
        _ => Orientation::default(),
    };
    let (raster, plan) = decode(
        original,
        input,
        orientation,
        transform.into(),
        Animation::Refused,
        limits,
    )?;
    cancellation.check()?;
    let raster = raster.resized(plan.width, plan.height)?;
    cancellation.check()?;
    let raster = raster.oriented(orientation);
    cancellation.check()?;

    let quality = transform
        .quality
        .unwrap_or_else(|| transform.format.default_quality());
    let rendition = raster.to_eight_bit();
    let bytes = match transform.format {
        OutputFormat::WebP => webp::encode(&rendition, quality, limits, cancellation)?,
        OutputFormat::Avif => avif::encode(&rendition, quality, limits)?,
    };
    cancellation.check()?;
    Ok(Converted {
        bytes,
        format: transform.format,
        width: raster.width,
        height: raster.height,
    })
}
