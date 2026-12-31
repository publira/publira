//! The policy by which the renditions of an HDR or a wide-gamut image are made.
//!
//! An image has two at most. The full one keeps the range and the colors it has.
//! The SDR one is in sRGB with 8 bits a channel and no color description, so that
//! it looks right wherever it is shown.
//!
//! | Image | [`Rendition::Full`] | [`Rendition::Sdr`] |
//! | --- | --- | --- |
//! | In PQ or HLG | As it is | Tone-mapped, then brought into sRGB |
//! | SDR with a gain map | With the map, or with the map applied, in PQ | Without the map, brought into sRGB |
//! | SDR with colors outside sRGB | As it is | Brought into sRGB |
//! | Any other | None | In sRGB |
//!
//! - Tone mapping takes 203 cd/m² for SDR white, as BT.2408 does. The curve of
//!   BT.2390 goes from the brightest channel of the image itself to that, not from
//!   the light levels it states, which are often wrong. An image that is no
//!   brighter only changes its transfer function. The curve is applied to the
//!   largest channel of a color, and the others follow in proportion. HLG is
//!   mapped as a display of 1000 cd/m² shows it.
//! - Colors are brought into sRGB by the binary search with local MINDE of CSS
//!   Color 4: the chroma is reduced in Oklch, at the same lightness and hue, until
//!   what is left to cut off is a difference of less than 0.02 in Oklab.
//! - A gain map is applied in full, as ISO 21496-1 has it, on SDR white at 203
//!   cd/m². The result is in PQ with the primaries of BT.2020 and 10 bits a
//!   channel, or 12 for an image of more than 10.

use std::num::NonZeroU32;

use crate::color::{CodePoints, ColorDescription, Luminance};
use crate::gain::{self, Gain, Parameters};
use crate::light::{Light, Rgb, index, table};
use crate::raster::{Channels, GainMap, Raster, Sample, Samples, narrowed, widened};
use crate::tone::{PQ, PQ_PEAK, SDR_WHITE, pq_sample};
use crate::{
    AVIF_QUALITY, Cancellation, Converted, Error, InputFormat, Limit, Limits, Puzzle, Quality,
    Rect, TranscodeFormat, Transcoded, gamut, master, transcode,
};

/// Which policy [`render`] follows. It is raised with every change that makes
/// another rendition of the same image, so a cache that has it in its keys never
/// answers with one of the policy before. `RenditionPolicyVersion` in
/// `server/internal/imageprocessor` is raised with it.
pub const RENDITION_POLICY_VERSION: u32 = 1;

/// A rendition [`render`] makes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Rendition {
    /// With the range and the colors of the image, for a client that shows them.
    Full,
    /// In sRGB, for every client.
    Sdr,
}

/// Makes a rendition of `original`, stored as `content_type`, at its own size, by
/// the policy of [`RENDITION_POLICY_VERSION`].
///
/// The originals taken are those of [`transcode`](crate::transcode), and the
/// image comes out upright. A full rendition has to be of a format that holds it.
/// Its light levels are left out where the format has no place for them, and an
/// AVIF of an image of more than 12 bits has 12. In a JPEG and a JPEG XL it keeps
/// its gain map, and in the other formats the map is applied.
///
/// # Errors
///
/// Those of [`transcode`](crate::transcode). [`Error::NoFullRendition`] is an
/// image that the SDR rendition has all of, and [`Error::UnsupportedFeature`] also
/// one in a color space the policy does not say how to map, or with a gain map
/// that does not add range to it.
pub fn render(
    original: &[u8],
    content_type: &str,
    rendition: Rendition,
    format: TranscodeFormat,
    quality: Quality,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Transcoded, Error> {
    cancellation.check()?;
    limits.check(Limit::InputBytes, original.len() as u64)?;
    let input = transcode::input(original, content_type)?;
    let raster = transcode::decode(original, input, limits)?;
    cancellation.check()?;
    let source = Source::of(raster, input)?;
    let raster = match rendition {
        Rendition::Full => source.full(format, cancellation)?,
        Rendition::Sdr => source.sdr(cancellation)?,
    };
    transcode::encode(raster, format, quality, limits, cancellation)
}

/// What [`render_part`] makes of a master.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Cut {
    /// The part of the master to show.
    pub part: Rect,
    /// The size the part is scaled to.
    pub width: NonZeroU32,
    pub height: NonZeroU32,
    /// That of a [`convert`](crate::convert) to AVIF when left out.
    pub quality: Option<Quality>,
    /// What the tiles of the rendition are shuffled by, for a [`Puzzle`]. Left out,
    /// the image stays whole.
    pub puzzle_seed: Option<u64>,
}

/// Makes the full rendition of a part of `master`, stored as `content_type`, as an
/// AVIF, by the policy of [`RENDITION_POLICY_VERSION`].
///
/// # Errors
///
/// Those of [`render`], [`Error::InvalidCrop`] when the part is empty or reaches
/// outside the master, and [`Error::LimitExceeded`] for a rendition, or the atlas of
/// one, of more pixels than an AVIF of high bit depth is encoded of.
pub fn render_part(
    master: &[u8],
    content_type: &str,
    cut: &Cut,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Converted, Error> {
    const FORMAT: TranscodeFormat = TranscodeFormat::Avif;
    cancellation.check()?;
    limits.check(Limit::InputBytes, master.len() as u64)?;
    let (width, height) = (cut.width.get(), cut.height.get());
    let encoded = Limits {
        pixels: limits.pixels.min(master::AVIF_PIXELS),
        ..*limits
    };
    encoded.check_size(width, height)?;
    let puzzle = cut.puzzle_seed.map(|seed| Puzzle::new(width, height, seed));
    if let Some(puzzle) = &puzzle {
        encoded.check(Limit::Pixels, puzzle.atlas_pixels())?;
    }

    let input = transcode::input(master, content_type)?;
    let raster = transcode::decode(master, input, limits)?;
    cancellation.check()?;
    let whole = raster.bounds();
    if !cut.part.lies_within(whole) {
        return Err(Error::InvalidCrop {
            crop: cut.part,
            width: whole.width,
            height: whole.height,
        });
    }
    let full = Source::of(raster, input)?.full(FORMAT, cancellation)?;
    let mut part = full.cut(cut.part, width, height)?;
    drop(full);
    cancellation.check()?;
    if let Some(puzzle) = &puzzle {
        part = part.scrambled(puzzle);
        cancellation.check()?;
    }
    let quality = cut.quality.unwrap_or(AVIF_QUALITY);
    let Transcoded {
        bytes,
        width,
        height,
    } = transcode::encode(part, FORMAT, quality, limits, cancellation)?;
    Ok(Converted {
        bytes,
        content_type: FORMAT.content_type(),
        width,
        height,
        puzzle,
    })
}

/// Whether the image has more than its SDR rendition: range, or colors outside
/// sRGB.
///
/// # Errors
///
/// That of an image the policy does not say how to map.
pub(crate) fn exceeds_sdr(raster: &Raster, format: InputFormat) -> Result<bool, Error> {
    let gain = gain_of(raster, format)?;
    Light::<u8>::of(raster, &[], format)?;
    let color = &raster.color;
    Ok(gain.is_some() || color.hdr_points().is_some() || color.is_wide(format)?)
}

/// How the gain map of an image is applied, or nothing when it has none.
pub(crate) fn gain_of(raster: &Raster, format: InputFormat) -> Result<Option<Parameters>, Error> {
    /// What a JPEG XL in SDR states, in cd/m².
    const SDR_RANGE: f32 = 255.0;
    let unsupported = |feature| Err(Error::UnsupportedFeature { format, feature });
    let color = &raster.color;
    let is_hdr = color.hdr_points().is_some();
    let range = color.luminance.range;
    if !is_hdr && range.is_some_and(|range| range.maximum > SDR_RANGE) {
        return unsupported("an HDR range without PQ or HLG");
    }
    let gain = raster.gain_map.as_ref();
    let gain = gain.map(|map| Parameters::read(&map.metadata, format));
    let gain = gain.transpose()?;
    if gain.is_some_and(|gain| is_hdr || !gain.add_range()) {
        return unsupported("a gain map that adds no range to its image");
    }
    Ok(gain)
}

/// A decoded image that the policy says how to map.
pub(crate) struct Source {
    raster: Raster,
    /// How its gain map is applied.
    gain: Option<Parameters>,
    format: InputFormat,
}

impl Source {
    pub(crate) fn of(raster: Raster, format: InputFormat) -> Result<Self, Error> {
        Ok(Self {
            gain: gain_of(&raster, format)?,
            raster,
            format,
        })
    }

    fn full(self, format: TranscodeFormat, cancellation: &Cancellation) -> Result<Raster, Error> {
        let color = &self.raster.color;
        let mut raster = match (self.gain, &self.raster.gain_map) {
            (Some(parameters), Some(map)) if !format.holds_gain_maps() => {
                self.with_gain(map, parameters, cancellation)?
            }
            (Some(_), _) => self.raster,
            _ if color.hdr_points().is_some() || color.is_wide(self.format)? => self.raster,
            _ => {
                return Err(Error::NoFullRendition {
                    format: self.format,
                });
            }
        };
        let light = &mut raster.color.luminance;
        *light = match format {
            TranscodeFormat::Avif | TranscodeFormat::Png => Luminance {
                range: None,
                ..*light
            },
            TranscodeFormat::Jxl => Luminance {
                range: light.range,
                ..Luminance::default()
            },
            TranscodeFormat::Jpeg | TranscodeFormat::WebP => Luminance::default(),
        };
        if format == TranscodeFormat::Avif {
            raster.depth = match raster.depth {
                9 => 10,
                11.. => 12,
                depth => depth,
            };
        }
        Ok(raster)
    }

    fn with_gain(
        &self,
        map: &GainMap,
        parameters: Parameters,
        cancellation: &Cancellation,
    ) -> Result<Raster, Error> {
        let gain = Gain::of(&self.raster, map, parameters, self.format)?;
        let depth = if self.raster.depth > 10 { 12 } else { 10 };
        let samples = match &self.raster.samples {
            Samples::U8(samples) => self.brightened(samples, &gain, depth, cancellation)?,
            Samples::U16(samples) => self.brightened(samples, &gain, depth, cancellation)?,
        };
        let Raster {
            width,
            height,
            channels,
            ..
        } = self.raster;
        Ok(Raster {
            depth,
            color: ColorDescription {
                code_points: CodePoints::of_rgb(gain::PRIMARIES, PQ),
                ..ColorDescription::default()
            },
            ..Raster::new(width, height, channels, samples)
        })
    }

    /// The samples in PQ with a gain map applied.
    fn brightened<S: Sample>(
        &self,
        samples: &[S],
        gain: &Gain<'_>,
        depth: u8,
        cancellation: &Cancellation,
    ) -> Result<Vec<u16>, Error> {
        let quantized = |part: f64| widened(narrowed(nearest(part), depth), depth);
        let alphas = table::<S>(|alpha| alpha);
        let mut made = Vec::with_capacity(samples.len());
        self.each_row(samples, cancellation, |y, light, row| {
            gain.apply(y, light);
            for (light, pixel) in light.iter().zip(row) {
                made.extend(light.map(|light| {
                    let light = f64::from(light) * SDR_WHITE;
                    quantized(pq_sample(light.clamp(0.0, PQ_PEAK)))
                }));
                let alpha = pixel.get(3);
                made.extend(alpha.map(|alpha| quantized(alphas[index(*alpha)].into())));
            }
        })?;
        Ok(made)
    }

    pub(crate) fn sdr(self, cancellation: &Cancellation) -> Result<Raster, Error> {
        let samples = match &self.raster.samples {
            Samples::U8(samples) => self.in_srgb(samples, cancellation)?,
            Samples::U16(samples) => self.in_srgb(samples, cancellation)?,
        };
        let Raster {
            width,
            height,
            channels,
            ..
        } = self.raster;
        Ok(Raster::new(width, height, channels, samples))
    }

    /// The samples in sRGB with 8 bits.
    fn in_srgb<S: Sample>(
        &self,
        samples: &[S],
        cancellation: &Cancellation,
    ) -> Result<Vec<u8>, Error> {
        let encoded = table::<u16>(srgb_sample);
        let encoded: Vec<u8> = encoded
            .into_iter()
            .map(|part| u8::nearest(f64::from(part) * f64::from(u8::MAX)))
            .collect();
        let alphas = table::<S>(|alpha| alpha * f64::from(u8::MAX));
        let mut made = Vec::with_capacity(samples.len());
        // The last color outside sRGB, which its neighbors often share.
        let mut last = ([0.0; 3], [0.0; 3]);
        self.each_row(samples, cancellation, |_, light, row| {
            for (light, pixel) in light.iter().zip(row) {
                if last.0 != *light {
                    last = (*light, gamut::mapped(*light));
                }
                made.extend(last.1.map(|light| encoded[index(nearest(light.into()))]));
                let alpha = pixel.get(3);
                made.extend(alpha.map(|alpha| u8::nearest(alphas[index(*alpha)].into())));
            }
        })?;
        Ok(made)
    }

    /// Calls `map` with each row in linear light, and with its pixels.
    fn each_row<S: Sample>(
        &self,
        samples: &[S],
        cancellation: &Cancellation,
        mut map: impl FnMut(u32, &mut [Rgb], std::slice::ChunksExact<'_, S>),
    ) -> Result<(), Error> {
        let light = Light::of(&self.raster, samples, self.format)?;
        let count = self.raster.channels.count();
        let width = self.raster.width as usize;
        let mut colors = vec![[S::zeroed(); 3]; width];
        let mut row_light = vec![[0.0; 3]; width];
        for (y, row) in (0..).zip(samples.chunks_exact(width * count)) {
            cancellation.check()?;
            for (color, pixel) in colors.iter_mut().zip(row.chunks_exact(count)) {
                color.copy_from_slice(&pixel[..Channels::Rgb.count()]);
            }
            light.read(&colors, &mut row_light);
            map(y, &mut row_light, row.chunks_exact(count));
        }
        Ok(())
    }
}

/// The sample of 16 bits nearest to a part of its range.
fn nearest(part: f64) -> u16 {
    u16::nearest(part * f64::from(u16::MAX))
}

/// The sRGB sample of a linear one, both from 0 to 1.
fn srgb_sample(light: f64) -> f64 {
    if light <= 0.003_130_8 {
        light * 12.92
    } else {
        1.055 * light.powf(1.0 / 2.4) - 0.055
    }
}
