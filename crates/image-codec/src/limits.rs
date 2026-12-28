use crate::{Error, Limit};

/// What an image may take, each checked before the memory it bounds is
/// allocated.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Limits {
    /// The size of the original as it is stored, and of the master made of one.
    pub input_bytes: u64,
    /// The original's width as it is stored, before its orientation.
    pub width: u32,
    /// The original's height as it is stored, before its orientation.
    pub height: u32,
    pub pixels: u64,
    /// What decoding holds at once: the pixels, the copy a conversion to RGB
    /// makes of them, the canvas a GIF frame is drawn on, every copy of the color
    /// profile, the coefficients a progressive JPEG is held in until its last
    /// scan, and all that libjxl allocates. A sample of more than 8 bits takes two
    /// bytes. The resize that follows holds up to three more copies of the pixels
    /// when they have transparency, two when they have none, and the rotation
    /// holds one.
    pub decoded_bytes: u64,
    /// The size of what is made of the original, all of its variants together.
    /// libheif hands over an AVIF only once it is
    /// complete, so this keeps a larger one from being copied and returned,
    /// and `pixels` is what bounds the encoder.
    pub output_bytes: u64,
}

impl Default for Limits {
    /// The upload limits of `server/internal/imageproc` for the original, and
    /// the largest rendition `server/internal/imageserver` keeps.
    fn default() -> Self {
        Self {
            input_bytes: 20 << 20,
            // The most a JPEG or a GIF can state.
            width: 65_535,
            height: 65_535,
            // As an AVIF such an image takes 1 GiB at the default quality, as
            // through libvips, and 1.5 GiB at the highest.
            pixels: 40_000_000,
            // A progressive CMYK JPEG of 40 million pixels takes 480 MB. A lossless
            // JPEG XL of that size takes more than 640 MiB, and is refused.
            decoded_bytes: 512 << 20,
            output_bytes: 20 << 20,
        }
    }
}

impl Limits {
    pub(crate) fn check(&self, limit: Limit, actual: u64) -> Result<(), Error> {
        let maximum = match limit {
            Limit::InputBytes => self.input_bytes,
            Limit::Width => self.width.into(),
            Limit::Height => self.height.into(),
            Limit::Pixels => self.pixels,
            Limit::DecodedBytes => self.decoded_bytes,
            Limit::OutputBytes => self.output_bytes,
        };
        if actual > maximum {
            return Err(Error::LimitExceeded { limit, maximum });
        }
        Ok(())
    }

    pub(crate) fn check_size(&self, width: u32, height: u32) -> Result<(), Error> {
        self.check(Limit::Width, width.into())?;
        self.check(Limit::Height, height.into())?;
        self.check(Limit::Pixels, u64::from(width) * u64::from(height))
    }
}
