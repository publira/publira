//! What is kept of an upload that its variants, in sRGB with 8 bits a channel,
//! have less than all of.

use crate::raster::Raster;
use crate::{Cancellation, Error, InputFormat, Limit, Limits, Quality, TranscodeFormat, transcode};

/// The most a master takes, which is what an upload may take by default. A service
/// that takes larger ones answers with no larger a master, because its callers
/// allow for this much.
const MASTER_BYTES: u64 = 20 << 20;

/// What a master is encoded at when its upload was compressed with loss already.
const QUALITY: Quality = Quality(95);
const LOSSLESS: Quality = Quality(100);

/// The most pixels encoded without loss. Without it 40 million of 10-bit PQ make a
/// JPEG XL larger than an upload may be, which libjxl does not decode within the
/// default limit on memory either.
const LOSSLESS_PIXELS: u64 = 24_000_000;

/// The most pixels of an AVIF of more than 8 bits a channel, or with transparency,
/// which libheif encodes as a second image while it holds the first. Encoding
/// these takes 1.3 GiB, and 40 million more than 2 GiB.
pub(crate) const AVIF_PIXELS: u64 = 24_000_000;

/// An upload with its bit depth, its color space and transfer function, its
/// transparency, and its gain map, and nothing else it carried.
///
/// Its light levels are kept as well where a format that has a place for them holds
/// the image within the limits.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Master {
    pub bytes: Vec<u8>,
    /// A JPEG XL, or an AVIF or a PNG of what that does not hold, such as light
    /// levels.
    pub format: TranscodeFormat,
    /// The size of the upload, upright.
    pub width: u32,
    pub height: u32,
}

/// Encodes the master of an upload in the format of `input`, and decodes it again,
/// so that what is made of the upload is made of what is kept of it.
///
/// It is no larger than an original may be, so it is taken wherever the upload
/// was. There is none when no format holds the image within the limits.
pub(crate) fn make(
    raster: &mut Raster,
    input: InputFormat,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Option<(Master, Raster)>, Error> {
    let own = Limits {
        output_bytes: limits.input_bytes.min(MASTER_BYTES),
        ..*limits
    };
    let made = encoded(raster, input, limits, &own, cancellation)?;
    let light = &mut raster.color.luminance;
    if made.is_some() || (light.content.is_none() && light.mastering.is_none()) {
        return Ok(made);
    }
    // Neither decides how the samples are read.
    (light.content, light.mastering) = (None, None);
    encoded(raster, input, limits, &own, cancellation)
}

/// The master in the first format that holds the image within `own`, the limits on
/// one, and `limits`, those on decoding it.
fn encoded(
    raster: &Raster,
    input: InputFormat,
    limits: &Limits,
    own: &Limits,
    cancellation: &Cancellation,
) -> Result<Option<(Master, Raster)>, Error> {
    use TranscodeFormat::{Avif, Jxl, Png};
    let pixels = u64::from(raster.width) * u64::from(raster.height);
    let without_loss = [(Jxl, LOSSLESS), (Avif, LOSSLESS), (Png, LOSSLESS)];
    let with_loss = [(Jxl, QUALITY), (Avif, QUALITY)];
    let choices = if input == InputFormat::Png && pixels <= LOSSLESS_PIXELS {
        [&without_loss[..], &with_loss]
    } else {
        [&with_loss[..], &without_loss[2..]]
    };

    for (format, quality) in choices.concat() {
        if transcode::check_held(raster, format).is_err()
            || (format == Avif && pixels > AVIF_PIXELS)
        {
            continue;
        }
        let made = transcode::encode_held(raster, format, quality, own, cancellation);
        let made = made.and_then(|bytes| {
            let kept = transcode::decode(&bytes, format.input(), limits)?;
            Ok((bytes, kept))
        });
        cancellation.check()?;
        match made {
            Ok((bytes, kept)) => {
                let master = Master {
                    bytes,
                    format,
                    width: raster.width,
                    height: raster.height,
                };
                return Ok(Some((master, kept)));
            }
            Err(Error::LimitExceeded {
                limit: Limit::OutputBytes | Limit::DecodedBytes,
                ..
            }) => {}
            Err(error) => return Err(error),
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::color::{CodePoints, ColorDescription, ContentLight, Luminance};
    use crate::raster::{Channels, widened};

    /// Noise in PQ of 10 bits, which takes far more room without loss.
    fn noise(luminance: Luminance) -> Raster {
        const SIDE: u32 = 96;
        let mut state = 1_u32;
        let samples: Vec<u16> = (0..SIDE * SIDE * 3)
            .map(|_| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                widened(u16::from(state.to_be_bytes()[0]) + 300, 10)
            })
            .collect();
        Raster {
            depth: 10,
            color: ColorDescription {
                code_points: CodePoints::of_rgb(9, 16),
                luminance,
                ..ColorDescription::default()
            },
            ..Raster::new(SIDE, SIDE, Channels::Rgb, samples)
        }
    }

    fn kept(raster: &Raster, input: InputFormat, room: usize) -> Option<(Master, Raster)> {
        let limits = Limits {
            input_bytes: room as u64,
            ..Limits::default()
        };
        let made = make(
            &mut raster.clone(),
            input,
            &limits,
            &Cancellation::default(),
        );
        made.expect("no failure")
    }

    #[test]
    fn a_master_is_no_larger_than_an_upload_may_be() {
        const ROOM: usize = 20 << 20;
        let raster = noise(Luminance::default());
        let (whole, back) = kept(&raster, InputFormat::Png, ROOM).expect("a master");
        assert_eq!(back.samples, raster.samples);

        let (lossy, back) =
            kept(&raster, InputFormat::Png, whole.bytes.len() - 1).expect("a master");
        assert!(lossy.bytes.len() < whole.bytes.len());
        assert_eq!((back.depth, &back.color), (raster.depth, &raster.color));
        // An upload that was compressed with loss already starts there.
        let (first, _) = kept(&raster, InputFormat::Heic, ROOM).expect("a master");
        assert_eq!(first, lossy);
        assert_eq!(kept(&raster, InputFormat::Png, 100), None);
    }

    /// They say how to show the image, and not what its samples mean.
    #[test]
    fn a_master_without_room_for_its_light_levels_has_none() {
        let raster = noise(Luminance {
            content: Some(ContentLight {
                maximum: 10_000_000,
                average: 4_000_000,
            }),
            ..Luminance::default()
        });
        let (whole, back) = kept(&raster, InputFormat::Heic, 20 << 20).expect("a master");
        assert_eq!(whole.format, TranscodeFormat::Avif);
        assert_eq!(back.color, raster.color);

        let without = noise(Luminance::default());
        let (expected, _) = kept(&without, InputFormat::Heic, 20 << 20).expect("a master");
        assert!(expected.bytes.len() < whole.bytes.len());
        let least = kept(&raster, InputFormat::Heic, expected.bytes.len());
        let (least, back) = least.expect("a master");
        assert_eq!(least, expected);
        assert_eq!(back.color, without.color);
    }
}
