//! Applies a gain map, as ISO 21496-1 describes it.

use crate::light::{Factors, Matrix, Rgb, to_srgb};
use crate::raster::{GainMap, Raster, Sample, Samples};
use crate::{Error, InputFormat, gain_map};

/// The primaries of the HDR rendition that is made: BT.2020, as BT.2100 has it.
pub(crate) const PRIMARIES: u8 = 9;

/// The numbers a gain map is applied by, with one for each channel.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Parameters {
    /// How much brighter than SDR white each rendition gets, as a power of two.
    base_headroom: f32,
    alternate_headroom: f32,
    minimum: Rgb,
    maximum: Rgb,
    gamma: Rgb,
    base_offset: Rgb,
    alternate_offset: Rgb,
    uses_base_color_space: bool,
}

impl Parameters {
    /// Reads metadata that [`gain_map::check`] has passed.
    pub(crate) fn read(metadata: &[u8], format: InputFormat) -> Result<Self, Error> {
        let failure = || Error::malformed(format, "the metadata of its gain map");
        let (header, values) = metadata.split_first_chunk::<5>().ok_or_else(failure)?;
        let flags = header[4];
        let mut words = values.as_chunks::<4>().0.iter().copied();
        let mut word = || words.next().ok_or_else(failure);
        let common = if flags & gain_map::HAS_ONE_DENOMINATOR == 0 {
            None
        } else {
            Some(u32::from_be_bytes(word()?))
        };
        #[expect(
            clippy::cast_possible_truncation,
            reason = "a sample has far fewer digits than either type"
        )]
        let mut fraction = |is_signed: bool| {
            let numerator = word()?;
            let numerator = if is_signed {
                f64::from(i32::from_be_bytes(numerator))
            } else {
                f64::from(u32::from_be_bytes(numerator))
            };
            let denominator = match common {
                Some(denominator) => denominator,
                None => u32::from_be_bytes(word()?),
            };
            if denominator == 0 {
                return Err(failure());
            }
            Ok((numerator / f64::from(denominator)) as f32)
        };

        let (base_headroom, alternate_headroom) = (fraction(false)?, fraction(false)?);
        let mut channel = || {
            Ok::<_, Error>([
                fraction(true)?,
                fraction(true)?,
                fraction(false)?,
                fraction(true)?,
                fraction(true)?,
            ])
        };
        let red = channel()?;
        let channels = if flags & gain_map::HAS_THREE_CHANNELS == 0 {
            [red; 3]
        } else {
            [red, channel()?, channel()?]
        };
        let [minimum, maximum, gamma, base_offset, alternate_offset] =
            [0, 1, 2, 3, 4].map(|value| channels.map(|channel| channel[value]));
        if gamma.contains(&0.0) {
            return Err(failure());
        }
        Ok(Self {
            base_headroom,
            alternate_headroom,
            minimum,
            maximum,
            gamma,
            base_offset,
            alternate_offset,
            uses_base_color_space: flags & gain_map::USES_BASE_COLOR_SPACE != 0,
        })
    }

    /// Whether the image is the SDR rendition, and the map makes the HDR one.
    pub(crate) fn add_range(&self) -> bool {
        self.alternate_headroom > self.base_headroom
    }
}

/// A gain map on its image.
pub(crate) struct Gain<'a> {
    map: &'a Raster,
    parameters: Parameters,
    /// How many pixels of the map one of the image takes.
    across: f32,
    down: f32,
    /// From sRGB to the primaries the map applies in, and from those to
    /// [`PRIMARIES`].
    before: Factors,
    after: Factors,
}

impl<'a> Gain<'a> {
    pub(crate) fn of(
        base: &Raster,
        map: &'a GainMap,
        parameters: Parameters,
        format: InputFormat,
    ) -> Result<Self, Error> {
        let color = &map.image.color;
        // Without a color space of its own, the HDR rendition has that of the
        // image.
        let has_color = color.code_points.is_some() || color.profile.is_some();
        let applied_in = if parameters.uses_base_color_space || !has_color {
            base.color.matrix(format)?
        } else {
            color.matrix(format)?
        };
        let failure = || Error::malformed(format, "the primaries of its gain map");
        let output = to_srgb(PRIMARIES).and_then(Matrix::inverse);
        let output = output.ok_or_else(failure)?;
        #[expect(clippy::cast_precision_loss, reason = "far below 2 to the 24")]
        let ratio = |map: u32, base: u32| map as f32 / base as f32;
        Ok(Self {
            across: ratio(map.image.width, base.width),
            down: ratio(map.image.height, base.height),
            before: applied_in.inverse().ok_or_else(failure)?.factors(),
            after: output.times(applied_in).factors(),
            map: &map.image,
            parameters,
        })
    }

    /// Makes a row of the image, in linear light as [`Light`](crate::light::Light)
    /// has it, that of the HDR rendition in [`PRIMARIES`], with SDR white still 1.
    pub(crate) fn apply(&self, y: u32, row: &mut [Rgb]) {
        match &self.map.samples {
            Samples::U8(samples) => self.apply_with(samples, y, row),
            Samples::U16(samples) => self.apply_with(samples, y, row),
        }
    }

    fn apply_with<S: Sample>(&self, samples: &[S], y: u32, row: &mut [Rgb]) {
        let map = Interpolated::row(self.map, samples, y, self.down);
        for (x, pixel) in (0_u32..).zip(row) {
            let map = map.at(x, self.across);
            let mut color = self.before.applied(*pixel);
            let to = &self.parameters;
            for (channel, light) in color.iter_mut().enumerate() {
                let part = match to.gamma[channel] {
                    1.0 => map[channel],
                    gamma => map[channel].powf(1.0 / gamma),
                };
                let gain = to.minimum[channel] * (1.0 - part) + to.maximum[channel] * part;
                *light =
                    (*light + to.base_offset[channel]) * gain.exp2() - to.alternate_offset[channel];
            }
            *pixel = self.after.applied(color);
        }
    }
}

/// The two rows of a map that a row of its image lies between.
struct Interpolated<'a, S> {
    upper: &'a [S],
    lower: &'a [S],
    /// How far down from the one to the other.
    part: f32,
    count: usize,
}

impl<'a, S: Sample> Interpolated<'a, S> {
    fn row(map: &Raster, samples: &'a [S], y: u32, scale: f32) -> Self {
        let count = map.channels.count();
        let length = map.width as usize * count;
        let (upper, lower, part) = between(y, scale, map.height as usize);
        Self {
            upper: &samples[upper * length..][..length],
            lower: &samples[lower * length..][..length],
            part,
            count,
        }
    }

    /// The values of the map, from 0 to 1.
    fn at(&self, x: u32, scale: f32) -> Rgb {
        let (left, right, part) = between(x, scale, self.upper.len() / self.count);
        #[expect(clippy::cast_possible_truncation, reason = "at most 65535")]
        let value = |row: &[S], x: usize, channel: usize| {
            let sample: f64 = row[x * self.count + channel].into();
            sample as f32
        };
        #[expect(clippy::cast_possible_truncation, reason = "at most 65535")]
        let largest = Into::<f64>::into(S::MAX) as f32;
        [0, 1, 2].map(|channel| {
            let [upper, lower] = [self.upper, self.lower].map(|row| {
                value(row, left, channel) * (1.0 - part) + value(row, right, channel) * part
            });
            (upper * (1.0 - self.part) + lower * self.part) / largest
        })
    }
}

/// The two pixels of a side of the map whose centres that of a pixel of the image
/// lies between, and how far it is from the first to the second.
fn between(position: u32, scale: f32, length: usize) -> (usize, usize, f32) {
    #[expect(clippy::cast_precision_loss, reason = "far below 2 to the 24")]
    let place = ((position as f32 + 0.5) * scale - 0.5).max(0.0);
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a positive number, cut off on purpose"
    )]
    let first = (place as usize).min(length - 1);
    #[expect(clippy::cast_precision_loss, reason = "far below 2 to the 24")]
    let part = (place - first as f32).min(1.0);
    (first, (first + 1).min(length - 1), part)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FORMAT: InputFormat = InputFormat::Jpeg;

    fn metadata(flags: u8, words: &[i32]) -> Vec<u8> {
        let words = words.iter().flat_map(|word| word.to_be_bytes());
        [0, 0, 0, 0, flags].into_iter().chain(words).collect()
    }

    #[test]
    fn one_denominator_for_all_says_the_same() {
        let each = [0, 8, 24, 8, -4, 8, 20, 8, 8, 8, 1, 8, 2, 8];
        let one = [8, 0, 24, -4, 20, 8, 1, 2];
        let read = |flags, words: &[i32]| Parameters::read(&metadata(flags, words), FORMAT);
        let expected = read(0, &each).expect("parameters");
        assert!(expected.add_range());
        assert_eq!(expected.minimum, [-0.5; 3]);
        assert_eq!(expected.maximum, [2.5; 3]);
        assert_eq!(expected.alternate_offset, [0.25; 3]);
        assert_eq!(read(gain_map::HAS_ONE_DENOMINATOR, &one), Ok(expected));

        for at in [1, 3, 9] {
            let mut damaged = each;
            damaged[at] = 0;
            assert!(matches!(read(0, &damaged), Err(Error::Malformed { .. })));
        }
        let mut no_gamma = each;
        no_gamma[8] = 0;
        assert!(matches!(read(0, &no_gamma), Err(Error::Malformed { .. })));
    }

    #[test]
    fn a_pixel_lies_between_those_of_the_map() {
        assert_eq!(between(0, 0.25, 16), (0, 1, 0.0));
        assert_eq!(between(2, 0.25, 16), (0, 1, 0.125));
        assert_eq!(between(63, 0.25, 16), (15, 15, 0.375));
        assert_eq!(between(5, 1.0, 16), (5, 6, 0.0));
        assert_eq!(between(9, 0.1, 1), (0, 0, 0.45));
    }
}
