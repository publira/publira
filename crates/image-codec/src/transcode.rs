use crate::color::CodePoints;
use crate::heif::CANDELA;
use crate::orientation::Orientation;
use crate::plan::Bounds;
use crate::raster::{Channels, Raster, Sample, Samples, each_depth};
use crate::{
    Animation, Cancellation, Error, InputFormat, Limit, Limits, Quality, avif, gain_map, heif, jxl,
    png, webp,
};

/// A format [`transcode`] encodes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TranscodeFormat {
    /// Holds up to 12 bits a channel, and no gain map.
    Avif,
    /// Holds up to 16 bits a channel and a gain map, and no light levels of the
    /// content or the mastering display.
    Jxl,
    /// Holds up to 16 bits a channel, without loss, and no gain map.
    Png,
    /// Holds 8 bits a channel, without transparency, and a gain map.
    Jpeg,
    /// Holds 8 bits a channel, and no gain map.
    WebP,
}

impl TranscodeFormat {
    #[must_use]
    pub fn content_type(self) -> &'static str {
        match self {
            Self::Avif => InputFormat::Avif.content_type(),
            Self::Jxl => InputFormat::Jxl.content_type(),
            Self::Png => InputFormat::Png.content_type(),
            Self::Jpeg => InputFormat::Jpeg.content_type(),
            Self::WebP => InputFormat::WebP.content_type(),
        }
    }

    pub(crate) fn holds_gain_maps(self) -> bool {
        matches!(self, Self::Jxl | Self::Jpeg)
    }
}

/// What [`transcode`] made.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Transcoded {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// Encodes `original`, stored as `content_type`, in another format or again in
/// its own, at its own size.
///
/// The original is a JPEG, a PNG, a HEIC, an AVIF, or a JPEG XL, and its bytes
/// are in the format that `content_type` names. The image comes out upright, and
/// keeps its bit depth, its color space and transfer function, its light levels,
/// its transparency, and its gain map. One that `format` does not hold is
/// refused rather than converted. Of an original in CMYK, the conversion to sRGB
/// is what is kept.
///
/// `quality` says how much of the detail is kept. The highest keeps every sample
/// of an AVIF and a JPEG XL, as a PNG does at any.
///
/// A conversion `cancellation` stops ends with [`Error::Cancelled`] once the
/// step it is in is over.
///
/// # Errors
///
/// Every refusal and failure is an [`Error`]: [`Error::Unrepresentable`] when
/// `format` cannot hold the image, [`Error::UnsupportedFeature`] when a part of
/// the original that decides how it looks is not read.
pub fn transcode(
    original: &[u8],
    content_type: &str,
    format: TranscodeFormat,
    quality: Quality,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Transcoded, Error> {
    cancellation.check()?;
    limits.check(Limit::InputBytes, original.len() as u64)?;
    let input = input(original, content_type)?;

    let raster = decode(original, input, limits)?;
    cancellation.check()?;
    encode(raster, format, quality, limits, cancellation)
}

/// Encodes an image, or says what of it `format` does not hold.
pub(crate) fn encode(
    raster: Raster,
    format: TranscodeFormat,
    quality: Quality,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Transcoded, Error> {
    let raster = held(raster, format)?;
    let bytes = match format {
        TranscodeFormat::Avif => avif::encode_whole(&raster, quality, limits)?,
        TranscodeFormat::Jxl => jxl::encode(&raster, quality, limits)?,
        TranscodeFormat::Png => png::encode_whole(&raster, limits, cancellation)?,
        TranscodeFormat::Jpeg => gain_map::encode(&raster, quality, limits)?,
        TranscodeFormat::WebP => {
            webp::encode(&raster.to_eight_bit(), quality, limits, cancellation)?
        }
    };
    cancellation.check()?;
    Ok(Transcoded {
        bytes,
        width: raster.width,
        height: raster.height,
    })
}

pub(crate) fn input(original: &[u8], content_type: &str) -> Result<InputFormat, Error> {
    const TAKEN: [InputFormat; 5] = [
        InputFormat::Jpeg,
        InputFormat::Png,
        InputFormat::Heic,
        InputFormat::Avif,
        InputFormat::Jxl,
    ];
    let sniffed = InputFormat::sniffed(original);
    InputFormat::among(&TAKEN, content_type)
        .filter(|declared| Some(*declared) == sniffed)
        .ok_or_else(|| Error::UnsupportedFormat {
            declared: content_type.to_owned(),
            sniffed,
        })
}

/// Decodes the whole of an image, upright.
pub(crate) fn decode(
    original: &[u8],
    input: InputFormat,
    limits: &Limits,
) -> Result<Raster, Error> {
    let raster = match input {
        InputFormat::Heic | InputFormat::Avif => heif::decode(original, input, limits)?,
        InputFormat::Jxl => jxl::decode(original, limits)?,
        _ => {
            let orientation = Orientation::read(original);
            let (mut raster, _) = crate::decode(
                original,
                input,
                orientation,
                Bounds::default(),
                Animation::Refused,
                limits,
            )?;
            if input == InputFormat::Jpeg {
                let left = limits.decoded_bytes.saturating_sub(raster.byte_len());
                let limits = Limits {
                    decoded_bytes: left,
                    ..*limits
                };
                raster.gain_map = gain_map::read(original, &limits)?;
            }
            raster.oriented(orientation)
        }
    };
    let map = raster.gain_map.as_ref().map(|map| &map.image.color);
    if raster.color.lacks_profile || map.is_some_and(|color| color.lacks_profile) {
        return Err(Error::UnsupportedFeature {
            format: input,
            feature: "a color profile that is not of RGB",
        });
    }
    if raster.color.lacks_gamma {
        return Err(Error::UnsupportedFeature {
            format: input,
            feature: "a gamma or primaries without a color profile",
        });
    }
    Ok(raster)
}

/// The image as `format` holds it, or what of it `format` does not hold.
fn held(raster: Raster, format: TranscodeFormat) -> Result<Raster, Error> {
    let refused = |feature| {
        Err(Error::Unrepresentable {
            content_type: format.content_type(),
            feature,
        })
    };
    let color = &raster.color;
    let points = color.code_points;
    if format != TranscodeFormat::Png
        && points.is_some_and(|points| !points.describe_full_range_rgb())
    {
        return refused("samples of a narrow range or of another matrix than RGB");
    }
    if format != TranscodeFormat::Jxl && color.luminance.range.is_some() {
        return refused("the tone mapping information of a JPEG XL");
    }
    if !matches!(format, TranscodeFormat::Avif | TranscodeFormat::Png)
        && (color.luminance.content.is_some() || color.luminance.mastering.is_some())
    {
        return refused("the light levels of the content and the mastering display");
    }
    if !format.holds_gain_maps() && raster.gain_map.is_some() {
        return refused("a gain map");
    }

    match format {
        TranscodeFormat::Avif => {
            if !matches!(raster.depth, 8 | 10 | 12) {
                return refused("a depth other than 8, 10, or 12 bits");
            }
            if points.is_some_and(|points| !points.are_assigned()) {
                return refused("code points that stand for no color space");
            }
            let light = color.luminance.content;
            let mut levels = light
                .iter()
                .flat_map(|light| [light.maximum, light.average]);
            let largest = u32::from(u16::MAX) * CANDELA;
            if levels.any(|level| level % CANDELA != 0 || level > largest) {
                return refused("a light level other than a whole number of cd/m²");
            }
            Ok(raster)
        }
        TranscodeFormat::Jxl => {
            let map = raster.gain_map.as_ref();
            let map = map.and_then(|map| map.image.color.code_points);
            if [points, map]
                .into_iter()
                .flatten()
                .any(|points| !jxl::holds(points))
            {
                return refused("the color space of the image");
            }
            Ok(raster)
        }
        TranscodeFormat::Png => Ok(raster),
        TranscodeFormat::Jpeg | TranscodeFormat::WebP => {
            let mut raster = raster;
            if raster.is_opaque() {
                raster = raster.without_transparency();
            }
            let map = raster.gain_map.as_ref().map(|map| &*map.image);
            for image in [Some(&raster), map].into_iter().flatten() {
                if image.depth > 8 {
                    return refused("more than 8 bits a channel");
                }
                if format == TranscodeFormat::Jpeg && image.channels == Channels::Rgba {
                    return refused("transparency");
                }
                if image
                    .color
                    .code_points
                    .is_some_and(|points| !points.are_srgb())
                {
                    return refused("a color space without a color profile");
                }
            }
            Ok(raster)
        }
    }
}

impl CodePoints {
    fn are_srgb(self) -> bool {
        (self.primaries, self.transfer) == (1, 13)
    }

    /// Whether ITU-T H.273 gives each a meaning.
    fn are_assigned(self) -> bool {
        matches!(self.primaries, 1 | 2 | 4..=12 | 22) && matches!(self.transfer, 1 | 2 | 4..=18)
    }
}

impl Raster {
    /// What its samples and its color profile take.
    pub(crate) fn byte_len(&self) -> u64 {
        let samples = match &self.samples {
            Samples::U8(samples) => samples.len(),
            Samples::U16(samples) => samples.len() * 2,
        };
        let profile = self
            .color
            .profile
            .as_ref()
            .map_or(0, |profile| profile.len());
        (samples + profile) as u64
    }

    /// The same pixels without the channel that says they are opaque.
    fn without_transparency(self) -> Self {
        let samples = each_depth!(self.samples, samples => {
            let (pixels, _) = samples.as_chunks::<4>();
            let colors = pixels.iter().flat_map(|[red, green, blue, _]| [*red, *green, *blue]);
            colors.collect::<Vec<_>>()
        });
        Self {
            channels: Channels::Rgb,
            samples,
            ..self
        }
    }

    fn is_opaque(&self) -> bool {
        fn are_opaque<S: Sample + PartialEq>(samples: &[S]) -> bool {
            let (pixels, _) = samples.as_chunks::<4>();
            pixels.iter().all(|[.., alpha]| *alpha == S::MAX)
        }
        self.channels == Channels::Rgba
            && match &self.samples {
                Samples::U8(samples) => are_opaque(samples),
                Samples::U16(samples) => are_opaque(samples),
            }
    }
}
