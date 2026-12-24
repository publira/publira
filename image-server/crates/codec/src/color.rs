use lcms2::{ColorSpaceSignature, Intent, PixelFormat, Profile, Transform};

use crate::Error;

/// The profile of a CMYK image that carries none, the one libvips falls back
/// to.
static DEFAULT_CMYK: &[u8] = include_bytes!("../profiles/cmyk.icm");

/// Keeps `profile` when it describes RGB pixels, which is all an encoder is
/// handed: a gray original's own profile would be read against the wrong
/// number of channels.
pub(crate) fn rgb_profile(profile: Option<Vec<u8>>) -> Option<Vec<u8>> {
    profile.filter(|profile| {
        let declared = profile
            .first_chunk::<4>()
            .map(|size| u32::from_be_bytes(*size) as usize);
        profile.len() >= 128
            && declared == Some(profile.len())
            && &profile[16..20] == b"RGB "
            && &profile[36..40] == b"acsp"
    })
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
