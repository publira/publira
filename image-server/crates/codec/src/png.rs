use std::io::Cursor;

use png::{ColorType, DecodingError, Transformations};

use crate::color::rgb_profile;
use crate::orientation::Orientation;
use crate::plan::Plan;
use crate::raster::{Channels, Raster};
use crate::{Error, InputFormat, Limit, Limits, Transform};

pub(crate) fn decode(
    png: &[u8],
    orientation: Orientation,
    transform: &Transform,
    limits: &Limits,
) -> Result<(Raster, Plan), Error> {
    let memory = usize::try_from(limits.decoded_bytes).unwrap_or(usize::MAX);
    let error = |error: DecodingError| match error {
        DecodingError::LimitsExceeded => Error::LimitExceeded {
            limit: Limit::DecodedBytes,
            maximum: limits.decoded_bytes,
        },
        error => Error::malformed(InputFormat::Png, error),
    };

    let mut decoder =
        png::Decoder::new_with_limits(Cursor::new(png), png::Limits { bytes: memory });
    decoder.set_ignore_text_chunk(true);
    // Palettes, small gray depths, and tRNS come out as 8-bit samples, and
    // 16-bit ones keep their high byte.
    decoder.set_transformations(Transformations::EXPAND | Transformations::STRIP_16);
    let header = decoder.read_header_info().map_err(error)?;
    let (width, height) = (header.width, header.height);
    limits.check_size(width, height)?;

    let mut reader = decoder.read_info().map_err(error)?;
    if reader.info().animation_control.is_some() {
        return Err(Error::Animated {
            format: InputFormat::Png,
        });
    }
    let size = reader
        .output_buffer_size()
        .ok_or(DecodingError::LimitsExceeded)
        .map_err(error)?;
    let (color, _) = reader.output_color_type();
    let pixels = u64::from(width) * u64::from(height);
    let widened = match color {
        ColorType::Grayscale => pixels * 3,
        ColorType::GrayscaleAlpha => pixels * 4,
        ColorType::Rgb | ColorType::Rgba | ColorType::Indexed => 0,
    };
    // The profile is stored compressed, and held by the reader and as a copy.
    let profile = reader
        .info()
        .icc_profile
        .as_ref()
        .map_or(0, |profile| profile.len() as u64 * 2);
    limits.check(Limit::DecodedBytes, size as u64 + widened + profile)?;

    let mut samples = vec![0; size];
    reader.next_frame(&mut samples).map_err(error)?;
    let (channels, pixels) = match color {
        ColorType::Rgb => (Channels::Rgb, samples),
        ColorType::Rgba => (Channels::Rgba, samples),
        ColorType::Grayscale => (
            Channels::Rgb,
            samples.iter().flat_map(|&gray| [gray; 3]).collect(),
        ),
        ColorType::GrayscaleAlpha => (
            Channels::Rgba,
            samples
                .as_chunks::<2>()
                .0
                .iter()
                .flat_map(|&[gray, alpha]| [gray, gray, gray, alpha])
                .collect(),
        ),
        ColorType::Indexed => return Err(Error::processing("the palette was not expanded")),
    };

    let profile = reader.info().icc_profile.as_deref().map(<[u8]>::to_vec);
    let raster = Raster {
        width,
        height,
        channels,
        pixels,
        profile: rgb_profile(profile),
    };
    Ok((raster, Plan::new(width, height, orientation, transform)))
}
