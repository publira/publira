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
mod puzzle;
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
pub use puzzle::{PUZZLE_VERSION, Puzzle};
pub use render::{Cut, RENDITION_POLICY_VERSION, Rendition, render, render_part};
pub use transcode::{TranscodeFormat, Transcoded, transcode};
pub use variant::{
    Inspected, Made, Rect, Shape, Variant, VariantFormat, crop, episode_preview, inspect,
    page_variants,
};

use color::CodePoints;
use orientation::Orientation;
use plan::{Bounds, Plan};
use raster::{Channels, Raster};

/// A format an image is decoded from.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum InputFormat {
    Jpeg,
    Png,
    Gif,
    WebP,
    /// Not taken by [`convert`].
    Heic,
    Avif,
    /// Not taken by [`convert`].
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
        Self::among(
            &[Self::Jpeg, Self::Png, Self::Gif, Self::WebP, Self::Avif],
            content_type,
        )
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

    /// The refusal of a format that [`decode`] does not read.
    fn refused(self) -> Error {
        Error::UnsupportedFormat {
            declared: self.content_type().to_owned(),
            sniffed: Some(self),
        }
    }
}

/// The quality of an AVIF of a JPEG, of an AVIF, and of a master that no other is
/// asked for. In `pnpm bench:image-delivery`, one of 67 brings a large photograph
/// closer to its original, by an SSIM of 0.002, and makes a page in color a third
/// larger.
const AVIF_QUALITY: Quality = Quality(60);

/// A format [`convert`] encodes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OutputFormat {
    /// Made of every [`InputFormat`] that [`convert`] takes.
    WebP,
    /// Made of every [`InputFormat`] that [`convert`] takes, but at no more than 24
    /// million pixels when it has transparency.
    Avif,
    /// What every client shows: a JPEG of a JPEG, a PNG of a PNG or a GIF, and of a
    /// WebP or an AVIF a PNG when it has transparency and a JPEG otherwise.
    JpegOrPng,
}

impl OutputFormat {
    /// The content types a rendition in this format can have, for a message.
    fn content_types(self) -> &'static str {
        match self {
            Self::WebP => "image/webp",
            Self::Avif => "image/avif",
            Self::JpegOrPng => "image/jpeg or image/png",
        }
    }

    /// What a request that names no quality gets of an original in `input`.
    ///
    /// In `pnpm bench:image-delivery`, 80 is the highest at which an AVIF of
    /// lettering, line art, or screentone in a PNG takes no more bytes than the
    /// WebP. It is as close to the original as the WebP by PSNR, where 60 is 2 to
    /// 6 dB further from it.
    fn default_quality(self, input: InputFormat) -> Quality {
        match self {
            Self::WebP => Quality(90),
            Self::Avif if matches!(input, InputFormat::Jpeg | InputFormat::Avif) => AVIF_QUALITY,
            Self::Avif => Quality(80),
            Self::JpegOrPng => variant::JPEG_QUALITY,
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
    /// What the tiles of the rendition are shuffled by, for a [`Puzzle`]. Left out,
    /// the image stays whole.
    pub puzzle_seed: Option<u64>,
}

impl Transform {
    #[must_use]
    pub fn new(format: OutputFormat) -> Self {
        Self {
            format,
            width: None,
            height: None,
            quality: None,
            puzzle_seed: None,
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

/// A rendition [`convert`] or [`render_part`] made.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Converted {
    pub bytes: Vec<u8>,
    pub content_type: &'static str,
    /// The size of the image in `bytes`, which is the atlas of a `puzzle`.
    pub width: u32,
    pub height: u32,
    /// How `bytes` is composed into the rendition, when a seed was given.
    pub puzzle: Option<Puzzle>,
}

/// Converts `original`, stored as `content_type`, into the rendition
/// `transform` describes.
///
/// The decoder is the one `content_type` names, and only when the bytes are in
/// that format too. The image comes out upright, with its orientation applied
/// to the pixels. An RGB color profile is carried over; CMYK is converted to
/// sRGB. An animation is not converted: [`Error::Animated`].
///
/// A WebP, an AVIF asked for as one, and any original but an AVIF asked for as
/// [`OutputFormat::JpegOrPng`], is only scaled down. Whoever cannot be sent a
/// smaller one that looks the same is better served the original, which is
/// [`Error::DeliverAsStored`]: one that fits the box already, one in CMYK or HDR,
/// one with a gray profile that is not opaque and gray, and a WebP that records an
/// orientation.
///
/// An AVIF asked for in another format is converted at any size, because the
/// client may not show it. It is brought into sRGB by the policy of [`render`],
/// so one in HDR or with colors outside sRGB looks right in every format, and one
/// the policy does not say how to map is [`Error::UnsupportedFeature`].
///
/// With a seed, the rendition comes out as the atlas of a [`Puzzle`], and an
/// original that fits the box is converted as well, since as it is stored it is
/// whole. The limit on pixels, and that on an AVIF with transparency, hold for the
/// atlas too, which is larger than the rendition.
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

    let orientation = match input {
        InputFormat::Jpeg | InputFormat::Png => Orientation::read(original),
        InputFormat::WebP => webp::orientation(original),
        _ => Orientation::default(),
    };
    let is_only_scaled = match input {
        InputFormat::WebP => true,
        InputFormat::Avif => transform.format == OutputFormat::Avif,
        _ => transform.format == OutputFormat::JpegOrPng,
    };
    if is_only_scaled {
        check_header(original, input, orientation, transform, limits)?;
    }
    let bounds = transform.into();
    let whole = match input {
        // `decode` leaves the color profile out, as an upload is read.
        InputFormat::WebP => Some(webp::decode_with_profile(original, limits)?),
        InputFormat::Avif => {
            let raster = transcode::decode(original, input, limits)?;
            cancellation.check()?;
            Some(render::Source::of(raster, input)?.sdr(cancellation)?)
        }
        _ => None,
    };
    let (mut raster, plan) = if let Some(raster) = whole {
        let plan = Plan::new(raster.width, raster.height, orientation, bounds);
        (raster, plan)
    } else {
        decode(
            original,
            input,
            orientation,
            bounds,
            Animation::Refused,
            limits,
        )?
    };
    if is_only_scaled {
        check_colors(&raster, transform.format)?;
    }
    let is_png = matches!(input, InputFormat::Png | InputFormat::Gif);
    let is_decided_by_alpha = transform.format == OutputFormat::JpegOrPng && !is_png;
    // An AVIF holds its transparency as a second image, which takes time and bytes
    // also where it is opaque throughout. libwebp leaves it out by itself.
    if is_decided_by_alpha || transform.format == OutputFormat::Avif {
        raster = raster.without_unused_alpha();
    }
    let is_limited = transform.format == OutputFormat::Avif && raster.channels == Channels::Rgba;
    let check_pixels = |pixels| {
        if is_limited && pixels > master::AVIF_PIXELS {
            return Err(Error::UnsupportedConversion {
                input,
                output: transform.format,
            });
        }
        limits.check(Limit::Pixels, pixels)
    };
    check_pixels(u64::from(plan.width) * u64::from(plan.height))?;
    cancellation.check()?;
    let raster = raster.resized(plan.width, plan.height)?;
    cancellation.check()?;
    let mut raster = raster.oriented(orientation);
    cancellation.check()?;
    let puzzle = transform
        .puzzle_seed
        .map(|seed| Puzzle::new(raster.width, raster.height, seed));
    if let Some(puzzle) = &puzzle {
        check_pixels(puzzle.atlas_pixels())?;
        raster = raster.scrambled(puzzle);
        cancellation.check()?;
    }

    let quality = transform
        .quality
        .unwrap_or_else(|| transform.format.default_quality(input));
    let mut rendition = raster.to_eight_bit();
    let (bytes, output) = match transform.format {
        OutputFormat::WebP => (
            webp::encode(&rendition, quality, limits, cancellation)?,
            InputFormat::WebP,
        ),
        OutputFormat::Avif => (
            avif::encode(&rendition, quality, limits)?,
            InputFormat::Avif,
        ),
        OutputFormat::JpegOrPng => {
            let gray_profile = raster.color.gray_profile.as_deref();
            rendition.profile = rendition.profile.or(gray_profile);
            if is_png || rendition.channels == Channels::Rgba {
                let color = if input == InputFormat::Png {
                    png::stored_color(original)
                } else {
                    Vec::new()
                };
                let png = png::encode_with_color(&rendition, &color, limits, cancellation)?;
                (png, InputFormat::Png)
            } else {
                let jpeg = jpeg::encode_whole(&rendition, quality, limits)?;
                (jpeg, InputFormat::Jpeg)
            }
        }
    };
    cancellation.check()?;
    Ok(Converted {
        bytes,
        content_type: output.content_type(),
        width: raster.width,
        height: raster.height,
        puzzle,
    })
}

/// Refuses an original that is only to be scaled down when its header tells that
/// it is better served as it is stored.
fn check_header(
    original: &[u8],
    input: InputFormat,
    orientation: Orientation,
    transform: &Transform,
    limits: &Limits,
) -> Result<(), Error> {
    let as_stored = |reason| Err(Error::DeliverAsStored { reason });
    let (width, height) = match input {
        InputFormat::Jpeg => jpeg::size(original, limits)?,
        InputFormat::Png => png::size(original, limits)?,
        InputFormat::Gif => gif::size(original, limits)?,
        InputFormat::WebP => webp::size(original, limits)?,
        InputFormat::Avif => heif::size(original, input, limits)?,
        InputFormat::Heic | InputFormat::Jxl => return Err(input.refused()),
    };
    let is_whole = transform.puzzle_seed.is_none();
    if is_whole && Plan::new(width, height, orientation, transform.into()).factor <= 1.0 {
        return as_stored("it is within the size asked for");
    }
    if input == InputFormat::WebP && !orientation.is_upright() {
        // Not everything that shows a WebP turns it.
        return as_stored("it is a WebP that records an orientation");
    }
    if input == InputFormat::Jpeg && jpeg::is_cmyk(original, limits)? {
        return as_stored("it is in CMYK");
    }
    Ok(())
}

/// [`check_header`] for what the decoded image tells.
fn check_colors(raster: &Raster, format: OutputFormat) -> Result<(), Error> {
    let as_stored = |reason| Err(Error::DeliverAsStored { reason });
    if raster.color.code_points.is_some_and(CodePoints::are_hdr) {
        return as_stored("it is in HDR");
    }
    let is_written_gray = || {
        format == OutputFormat::JpegOrPng
            && raster.channels == Channels::Rgb
            && raster.to_eight_bit().is_gray()
    };
    if raster.color.gray_profile.is_some() && !is_written_gray() {
        return as_stored("its color profile describes gray samples alone");
    }
    Ok(())
}
