//! Reads stored samples as linear light in the primaries of sRGB, where 1 is SDR
//! white and a color outside sRGB has a component below 0 or above 1.

use lcms2::{CIExyY, CIExyYTRIPLE, Flags, Intent, PixelFormat, Profile, ToneCurve, Transform};

use crate::color::{CodePoints, ColorDescription};
use crate::raster::{Raster, Sample};
use crate::tone::{HLG, PQ, ToneMap};
use crate::{Error, InputFormat};

pub(crate) type Rgb = [f32; 3];

/// Rows of factors, by which a color is multiplied as a column.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Matrix([[f64; 3]; 3]);

impl Matrix {
    fn of_columns(columns: [[f64; 3]; 3]) -> Self {
        Self([0, 1, 2].map(|row| columns.map(|column| column[row])))
    }

    pub(crate) fn times(self, other: Self) -> Self {
        let [x, y, z] = other.0;
        Self(
            self.0.map(|[a, b, c]| {
                [0, 1, 2].map(|column| a * x[column] + b * y[column] + c * z[column])
            }),
        )
    }

    /// Nothing when the columns lie in one plane, as no three primaries do.
    pub(crate) fn inverse(self) -> Option<Self> {
        let [[a, b, c], [d, e, f], [g, h, i]] = self.0;
        let determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
        (determinant.abs() > 1e-9).then(|| {
            let adjugate = [
                [e * i - f * h, c * h - b * i, b * f - c * e],
                [f * g - d * i, a * i - c * g, c * d - a * f],
                [d * h - e * g, b * g - a * h, a * e - b * d],
            ];
            Self(adjugate.map(|row| row.map(|value| value / determinant)))
        })
    }

    #[expect(
        clippy::cast_possible_truncation,
        reason = "a sample has far fewer digits than either type"
    )]
    pub(crate) fn factors(self) -> Factors {
        Factors(self.0.map(|row| row.map(|value| value as f32)))
    }
}

/// A [`Matrix`] in the precision pixels are worked on in.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Factors(pub(crate) [[f32; 3]; 3]);

impl Factors {
    pub(crate) fn applied(&self, [red, green, blue]: Rgb) -> Rgb {
        self.0.map(|[a, b, c]| a * red + b * green + c * blue)
    }
}

/// The white point D65, which every color space below has.
const WHITE: [f64; 2] = [0.3127, 0.3290];

/// The chromaticities of the primaries that ITU-T H.273 numbers, or nothing for
/// those with another white point than D65. What is left unspecified is taken for
/// sRGB, as an image without any description is.
fn chromaticities(primaries: u8) -> Option<[[f64; 2]; 3]> {
    Some(match primaries {
        1 | 2 => [[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]],
        5 => [[0.64, 0.33], [0.29, 0.60], [0.15, 0.06]],
        6 | 7 => [[0.630, 0.340], [0.310, 0.595], [0.155, 0.070]],
        9 => [[0.708, 0.292], [0.170, 0.797], [0.131, 0.046]],
        12 => [[0.680, 0.320], [0.265, 0.690], [0.150, 0.060]],
        _ => return None,
    })
}

fn to_xyz(primaries: u8) -> Option<Matrix> {
    let xyz = |[x, y]: [f64; 2]| [x / y, 1.0, (1.0 - x - y) / y];
    let columns = chromaticities(primaries)?.map(xyz);
    let [red, green, blue] = Matrix::of_columns(columns).inverse()?.0.map(|[a, b, c]| {
        let [x, y, z] = xyz(WHITE);
        a * x + b * y + c * z
    });
    let [r, g, b] = columns;
    Some(Matrix::of_columns([
        r.map(|value| value * red),
        g.map(|value| value * green),
        b.map(|value| value * blue),
    ]))
}

/// How much each channel in `primaries` adds to the luminance.
pub(crate) fn luminance_of(primaries: u8) -> Option<Rgb> {
    to_xyz(primaries).map(|matrix| matrix.factors().0[1])
}

/// From linear light in `primaries` to that in the primaries of sRGB.
pub(crate) fn to_srgb(primaries: u8) -> Option<Matrix> {
    const SRGB: u8 = 1;
    Some(to_xyz(SRGB)?.inverse()?.times(to_xyz(primaries)?))
}

/// The light of a sample from 0 to 1, by the SDR transfer functions that ITU-T
/// H.273 numbers. That of a camera, as BT.709 has it, is undone rather than
/// shown on the display of BT.1886, as libavif and libjxl do.
fn sdr_light(transfer: u8, sample: f64) -> Option<f64> {
    Some(match transfer {
        1 | 6 | 14 | 15 => {
            const ALPHA: f64 = 1.099_296_826_809_44;
            const BETA: f64 = 0.018_053_968_510_807;
            if sample < 4.5 * BETA {
                sample / 4.5
            } else {
                ((sample + ALPHA - 1.0) / ALPHA).powf(1.0 / 0.45)
            }
        }
        4 => sample.powf(2.2),
        5 => sample.powf(2.8),
        8 => sample,
        2 | 13 => {
            if sample <= 0.040_45 {
                sample / 12.92
            } else {
                ((sample + 0.055) / 1.055).powf(2.4)
            }
        }
        _ => return None,
    })
}

/// What `light` makes of every sample there is, scaled to between 0 and 1.
#[expect(
    clippy::cast_possible_truncation,
    reason = "a sample has far fewer digits than either type"
)]
pub(crate) fn table<S: Sample>(light: impl Fn(f64) -> f64) -> Vec<f32> {
    let largest: f64 = S::MAX.into();
    (0..=index(S::MAX))
        .map(|sample| {
            #[expect(clippy::cast_precision_loss, reason = "at most 65535")]
            let sample = sample as f64;
            light(sample / largest) as f32
        })
        .collect()
}

/// Where a [`table`] has a sample.
#[expect(clippy::cast_possible_truncation, reason = "at most 65535")]
pub(crate) fn index<S: Sample>(sample: S) -> usize {
    let sample: u64 = sample.into();
    sample as usize
}

/// The code points an ICC profile states in its `cicp` tag.
fn stated_by_profile(profile: &[u8]) -> Option<CodePoints> {
    const TABLE: usize = 128;
    let long = |at: usize| {
        let bytes = profile.get(at..)?.first_chunk::<4>()?;
        usize::try_from(u32::from_be_bytes(*bytes)).ok()
    };
    let tags = profile.get(TABLE + 4..)?.as_chunks::<12>().0;
    let tag = tags
        .iter()
        .take(long(TABLE)?)
        .position(|tag| tag.starts_with(b"cicp"))?;
    let start = long(TABLE + 4 + tag * 12 + 4)?;
    let values = profile.get(start..)?.strip_prefix(b"cicp\0\0\0\0")?;
    let [primaries, transfer, matrix, range] = *values.first_chunk::<4>()?;
    Some(CodePoints {
        primaries,
        transfer,
        matrix,
        is_full_range: range == 1,
    })
}

impl ColorDescription {
    /// The code points of an image in PQ or HLG. A color profile may be what
    /// states them, and its curves are then no more than a rendering of its own
    /// for a reader that does not know them.
    pub(crate) fn hdr_points(&self) -> Option<CodePoints> {
        let stated = || stated_by_profile(self.profile.as_deref()?);
        self.code_points
            .or_else(stated)
            .filter(|points| points.are_hdr())
    }

    /// Whether it holds colors that sRGB does not, by more than the primaries of
    /// SDR video differ from its own.
    pub(crate) fn is_wide(&self, format: InputFormat) -> Result<bool, Error> {
        const MARGIN: f64 = 0.05;
        let Matrix(rows) = self.matrix(format)?;
        Ok(rows.iter().flatten().any(|value| *value < -MARGIN))
    }

    /// From its primaries to those of sRGB, in linear light.
    pub(crate) fn matrix(&self, format: InputFormat) -> Result<Matrix, Error> {
        let points = self.hdr_points().or(self.code_points);
        if points.is_none()
            && let Some(profile) = &self.profile
        {
            const PRIMARIES: [[u8; 3]; 3] = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];
            let mut columns = [[0.0; 3]; 3];
            of_profile::<u8>(profile, format)?.transform_pixels(&PRIMARIES, &mut columns);
            return Ok(Matrix::of_columns(
                columns.map(|column| column.map(f64::from)),
            ));
        }
        let primaries = points.map_or(1, |points| points.primaries);
        to_srgb(primaries).ok_or_else(|| unknown(format))
    }
}

fn unknown(format: InputFormat) -> Error {
    Error::UnsupportedFeature {
        format,
        feature: "a color space of these code points",
    }
}

/// Little CMS works in floating point when either end is, so nothing outside
/// sRGB is cut off.
fn of_profile<S: Sample>(
    profile: &[u8],
    format: InputFormat,
) -> Result<Transform<[S; 3], Rgb>, Error> {
    let malformed = |error| Error::malformed(format, format!("its color profile: {error}"));
    let [red, green, blue] = [[0.64, 0.33], [0.30, 0.60], [0.15, 0.06]].map(corner);
    let primaries = CIExyYTRIPLE {
        Red: red,
        Green: green,
        Blue: blue,
    };
    let curve = ToneCurve::new(1.0);
    let linear = Profile::new_rgb(&corner(WHITE), &primaries, &[&curve, &curve, &curve])
        .map_err(Error::processing)?;
    let samples = if size_of::<S>() == 1 {
        PixelFormat::RGB_8
    } else {
        PixelFormat::RGB_16
    };
    Transform::new_flags(
        &Profile::new_icc(profile).map_err(malformed)?,
        samples,
        &linear,
        PixelFormat::RGB_FLT,
        Intent::RelativeColorimetric,
        Flags::NO_OPTIMIZE,
    )
    .map_err(malformed)
}

fn corner([x, y]: [f64; 2]) -> CIExyY {
    CIExyY { x, y, Y: 1.0 }
}

/// How the samples of an image are read.
pub(crate) enum Light<S: Sample> {
    /// By a table of every sample, and then between primaries.
    Sdr {
        table: Vec<f32>,
        to_srgb: Factors,
    },
    /// Mapped to the range of SDR.
    Hdr {
        tones: ToneMap,
        to_srgb: Factors,
    },
    Profile(Transform<[S; 3], Rgb>),
}

impl<S: Sample> Light<S> {
    /// `samples` are those of the image, whose brightest pixel the mapping of an
    /// HDR one depends on.
    pub(crate) fn of(raster: &Raster, samples: &[S], format: InputFormat) -> Result<Self, Error> {
        let color = &raster.color;
        let points = color.hdr_points().or(color.code_points);
        if points.is_some_and(|points| !points.describe_full_range_rgb()) {
            return Err(Error::UnsupportedFeature {
                format,
                feature: "samples of a narrow range or of another matrix than RGB",
            });
        }
        if points.is_none()
            && let Some(profile) = &color.profile
        {
            return of_profile(profile, format).map(Self::Profile);
        }
        let to_srgb = color.matrix(format)?.factors();
        let transfer = points.map_or(13, |points| points.transfer);
        if let Some(points) = points.filter(|points| matches!(points.transfer, PQ | HLG)) {
            let luminance = luminance_of(points.primaries).ok_or_else(|| unknown(format))?;
            let pixels = samples.chunks_exact(raster.channels.count());
            let tones = ToneMap::of(pixels, transfer == HLG, luminance);
            return Ok(Self::Hdr { tones, to_srgb });
        }
        sdr_light(transfer, 0.0).ok_or_else(|| unknown(format))?;
        Ok(Self::Sdr {
            table: table::<S>(|sample| sdr_light(transfer, sample).unwrap_or(sample)),
            to_srgb,
        })
    }

    /// Reads a row of pixels.
    pub(crate) fn read(&self, colors: &[[S; 3]], light: &mut [Rgb]) {
        let shown = |to_srgb: &Factors, color: Rgb| {
            // Gray in any of the color spaces, and exactly so in each channel.
            if color[0] == color[1] && color[1] == color[2] {
                return color;
            }
            to_srgb.applied(color)
        };
        match self {
            Self::Profile(transform) => transform.transform_pixels(colors, light),
            Self::Sdr { table, to_srgb } => {
                for (color, light) in colors.iter().zip(light) {
                    *light = shown(to_srgb, color.map(|sample| table[index(sample)]));
                }
            }
            Self::Hdr { tones, to_srgb } => {
                for (color, light) in colors.iter().zip(light) {
                    *light = shown(to_srgb, tones.mapped(color.map(index)));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As BT.2087 states the matrix from BT.2020 to BT.709.
    #[test]
    fn the_matrix_between_two_primaries_is_the_published_one() {
        let expected = [
            [1.6605, -0.5876, -0.0728],
            [-0.1246, 1.1329, -0.0083],
            [-0.0182, -0.1006, 1.1187],
        ];
        let Matrix(rows) = to_srgb(9).expect("BT.2020");
        for (value, expected) in rows.iter().flatten().zip(expected.iter().flatten()) {
            assert!((value - expected).abs() < 1e-4, "{value}, not {expected}");
        }
    }

    #[test]
    fn a_profile_names_its_code_points() {
        let mut profile = vec![0; 128];
        profile.extend(2_u32.to_be_bytes());
        for (tag, start) in [(b"desc", 156_u32), (b"cicp", 160)] {
            profile.extend(tag);
            profile.extend(start.to_be_bytes());
            profile.extend(12_u32.to_be_bytes());
        }
        profile.resize(160, 0);
        profile.extend(b"cicp\0\0\0\0\x09\x10\x00\x01");
        let points = CodePoints::of_rgb(9, 16);
        assert_eq!(stated_by_profile(&profile), points);
        assert_eq!(stated_by_profile(&profile[..170]), None);
        assert_eq!(stated_by_profile(&profile[..150]), None);

        let color = ColorDescription {
            profile: Some(profile.into()),
            ..ColorDescription::default()
        };
        assert_eq!(color.hdr_points(), points);
    }
}
