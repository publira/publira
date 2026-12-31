use std::sync::Arc;

use lcms2::{ColorSpaceSignature, Intent, PixelFormat, Profile, Transform};

use crate::Error;

/// The profile of a CMYK image that carries none, the one libvips falls back
/// to.
static DEFAULT_CMYK: &[u8] = include_bytes!("../profiles/cmyk.icm");

/// What the RGB samples of an image stand for, sRGB when nothing is said.
///
/// It is carried from the decoder to the encoder as the original has it, and no
/// step between them converts the samples to another color space. The one
/// conversion there is, [`cmyk_to_srgb`], is part of decoding, since no
/// [`Raster`](crate::raster::Raster) holds ink.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct ColorDescription {
    pub(crate) profile: Option<Arc<[u8]>>,
    /// Takes precedence over the profile, which is then for a reader that knows
    /// profiles alone.
    pub(crate) code_points: Option<CodePoints>,
    pub(crate) luminance: Luminance,
    /// Whether the original has a color profile that describes no RGB samples,
    /// and is not carried.
    pub(crate) lacks_profile: bool,
    /// That profile when it describes gray samples, for an encoder that writes
    /// them.
    pub(crate) gray_profile: Option<Arc<[u8]>>,
    /// Whether the original states another gamma or other primaries than those of
    /// sRGB as bare numbers, as a PNG can, which are not carried.
    pub(crate) lacks_gamma: bool,
}

/// How bright an HDR image gets, for whoever maps it to a display. The samples
/// mean the same without it.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Luminance {
    pub(crate) content: Option<ContentLight>,
    pub(crate) mastering: Option<MasteringDisplay>,
    /// What a JPEG XL holds of it, when it is not what its transfer function
    /// implies.
    pub(crate) range: Option<LuminanceRange>,
}

/// The content light level of CTA-861.3, in units of 0.0001 cd/m².
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct ContentLight {
    pub(crate) maximum: u32,
    pub(crate) average: u32,
}

/// The tone mapping information of a JPEG XL, in cd/m² but for `linear_below`,
/// which is a part of the brightness of the display when `is_relative`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct LuminanceRange {
    pub(crate) maximum: f32,
    pub(crate) minimum: f32,
    pub(crate) linear_below: f32,
    pub(crate) is_relative: bool,
}

/// The mastering display color volume of SMPTE ST 2086: chromaticities in units
/// of 0.00002, and luminances in units of 0.0001 cd/m².
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct MasteringDisplay {
    pub(crate) red: [u16; 2],
    pub(crate) green: [u16; 2],
    pub(crate) blue: [u16; 2],
    pub(crate) white: [u16; 2],
    pub(crate) maximum: u32,
    pub(crate) minimum: u32,
}

impl ColorDescription {
    /// That of an image which has at most a color profile.
    pub(crate) fn of_profile(profile: Option<&[u8]>) -> Self {
        let rgb = profile_of(b"RGB ", profile);
        Self {
            lacks_profile: profile.is_some() && rgb.is_none(),
            gray_profile: profile_of(b"GRAY", profile),
            profile: rgb,
            ..Self::default()
        }
    }
}

/// The coding-independent code points (CICP) of a color space, numbered as
/// ITU-T H.273 has them: a transfer function of 16 is PQ, and one of 18 HLG.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct CodePoints {
    pub(crate) primaries: u8,
    pub(crate) transfer: u8,
    pub(crate) matrix: u8,
    pub(crate) is_full_range: bool,
}

impl CodePoints {
    /// Those of samples that are RGB and take their whole range, or none when
    /// both are left unspecified.
    pub(crate) fn of_rgb(primaries: u8, transfer: u8) -> Option<Self> {
        const UNSPECIFIED: u8 = 2;
        let is_specified = primaries != UNSPECIFIED || transfer != UNSPECIFIED;
        is_specified.then_some(Self {
            primaries,
            transfer,
            matrix: 0,
            is_full_range: true,
        })
    }

    /// Whether the transfer function is PQ or HLG.
    pub(crate) fn are_hdr(self) -> bool {
        matches!(self.transfer, 16 | 18)
    }

    /// Whether the samples are RGB and take their whole range, which every format
    /// but PNG has them in.
    pub(crate) fn describe_full_range_rgb(self) -> bool {
        self.matrix == 0 && self.is_full_range
    }
}

/// Keeps `profile` when it describes samples of `color_space`. RGB is what most
/// encoders are handed, and a gray original's own profile would be read against
/// the wrong number of channels there.
fn profile_of(color_space: &[u8; 4], profile: Option<&[u8]>) -> Option<Arc<[u8]>> {
    let profile = profile.filter(|profile| {
        let declared = profile
            .first_chunk::<4>()
            .map(|size| u32::from_be_bytes(*size) as usize);
        profile.len() >= 128
            && declared == Some(profile.len())
            && &profile[16..20] == color_space
            && &profile[36..40] == b"acsp"
    });
    profile.map(Arc::from)
}

/// Whether a profile an image carries describes gray samples.
pub(crate) fn describes_gray(profile: &[u8]) -> bool {
    profile.get(16..20) == Some(b"GRAY")
}

/// Converts the CMYK samples of a JPEG to sRGB. They are read as inverted ink
/// whether or not an Adobe marker says so, as libvips reads them.
pub(crate) fn cmyk_to_srgb(samples: &[u8], profile: Option<&[u8]>) -> Result<Vec<u8>, Error> {
    let embedded = profile
        .and_then(|profile| Profile::new_icc(profile).ok())
        .filter(|profile| profile.color_space() == ColorSpaceSignature::CmykData);
    let cmyk = match embedded {
        Some(profile) => profile,
        None => Profile::new_icc(DEFAULT_CMYK).map_err(Error::processing)?,
    };
    let transform = Transform::<[u8; 4], [u8; 3]>::new(
        &cmyk,
        PixelFormat::CMYK_8_REV,
        &Profile::new_srgb(),
        PixelFormat::RGB_8,
        Intent::RelativeColorimetric,
    )
    .map_err(Error::processing)?;

    let (samples, _) = samples.as_chunks::<4>();
    let mut pixels = vec![0; samples.len() * 3];
    let (output, _) = pixels.as_chunks_mut::<3>();
    transform.transform_pixels(samples, output);
    Ok(pixels)
}
