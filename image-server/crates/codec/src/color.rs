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
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(crate) struct ColorDescription {
    pub(crate) profile: Option<Arc<[u8]>>,
    /// Takes precedence over the profile, which is then for a reader that knows
    /// profiles alone.
    pub(crate) code_points: Option<CodePoints>,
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

/// Keeps `profile` when it describes RGB pixels, which is all an encoder is
/// handed: a gray original's own profile would be read against the wrong
/// number of channels.
pub(crate) fn rgb_profile(profile: Option<&[u8]>) -> Option<Arc<[u8]>> {
    let profile = profile.filter(|profile| {
        let declared = profile
            .first_chunk::<4>()
            .map(|size| u32::from_be_bytes(*size) as usize);
        profile.len() >= 128
            && declared == Some(profile.len())
            && &profile[16..20] == b"RGB "
            && &profile[36..40] == b"acsp"
    });
    profile.map(Arc::from)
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
