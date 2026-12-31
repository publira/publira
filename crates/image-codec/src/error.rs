use std::fmt;

use crate::{InputFormat, OutputFormat, Rect};

/// Why an image was refused, or nothing was made of it.
#[derive(Clone, Debug, Eq, PartialEq)]
#[non_exhaustive]
pub enum Error {
    /// The bytes are not in a format that is decoded, or not in one the declared
    /// type allows.
    UnsupportedFormat {
        declared: String,
        sniffed: Option<InputFormat>,
    },
    /// The output format is not made of an original in this format, or, for an AVIF
    /// by [`convert`](crate::convert), not of one with transparency at the size
    /// asked for.
    UnsupportedConversion {
        input: InputFormat,
        output: OutputFormat,
    },
    /// The image is an animation, which [`convert`](crate::convert) leaves to
    /// the caller to serve as it is stored, and which is not taken as an upload.
    /// [`episode_preview`](crate::episode_preview) alone reads the first image of
    /// a GIF or a PNG, which an earlier release may have stored.
    Animated { format: InputFormat },
    /// [`convert`](crate::convert) makes nothing of the image that is better to
    /// serve than the image as it is stored.
    DeliverAsStored { reason: &'static str },
    /// The image is valid, and uses a part of its format that is not decoded.
    UnsupportedFeature {
        format: InputFormat,
        feature: &'static str,
    },
    /// The image is damaged or cut short.
    Malformed { format: InputFormat, reason: String },
    /// The image, or what would be made of it, is past one of the
    /// [`Limits`](crate::Limits).
    LimitExceeded { limit: Limit, maximum: u64 },
    /// The output format cannot hold an image of this size.
    UnencodableSize {
        content_type: &'static str,
        width: u32,
        height: u32,
    },
    /// The output format cannot hold a part of what decides how the image looks.
    Unrepresentable {
        content_type: &'static str,
        feature: &'static str,
    },
    /// The image is in SDR with no color outside sRGB, so its SDR rendition has all
    /// of it.
    NoFullRendition { format: InputFormat },
    /// The part of the image to keep is empty, or reaches outside the image.
    InvalidCrop { crop: Rect, width: u32, height: u32 },
    /// The encoder, the resizer, or the color conversion failed.
    Processing { reason: String },
    /// The [`Cancellation`](crate::Cancellation) stopped the conversion.
    Cancelled,
}

/// The bound an [`Error::LimitExceeded`] names.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[non_exhaustive]
pub enum Limit {
    InputBytes,
    Width,
    Height,
    Pixels,
    DecodedBytes,
    OutputBytes,
}

impl Error {
    pub(crate) fn malformed(format: InputFormat, reason: impl fmt::Display) -> Self {
        Self::Malformed {
            format,
            reason: reason.to_string(),
        }
    }

    pub(crate) fn processing(reason: impl fmt::Display) -> Self {
        Self::Processing {
            reason: reason.to_string(),
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnsupportedFormat { declared, sniffed } => match sniffed {
                Some(sniffed) => write!(
                    f,
                    "unsupported image: declared as {declared:?}, holds {}",
                    sniffed.content_type()
                ),
                None => write!(f, "unsupported image: declared as {declared:?}"),
            },
            Self::UnsupportedConversion { input, output } => write!(
                f,
                "{} is not converted to {}",
                input.content_type(),
                output.content_types()
            ),
            Self::Animated { format } => {
                write!(f, "an animated {} is not converted", format.content_type())
            }
            Self::DeliverAsStored { reason } => {
                write!(f, "the image is delivered as it is stored: {reason}")
            }
            Self::UnsupportedFeature { format, feature } => {
                write!(f, "unsupported {}: {feature}", format.content_type())
            }
            Self::Malformed { format, reason } => {
                write!(f, "malformed {}: {reason}", format.content_type())
            }
            Self::LimitExceeded { limit, maximum } => {
                let name = match limit {
                    Limit::InputBytes => "input bytes",
                    Limit::Width => "width",
                    Limit::Height => "height",
                    Limit::Pixels => "pixels",
                    Limit::DecodedBytes => "decoded bytes",
                    Limit::OutputBytes => "output bytes",
                };
                write!(f, "the image exceeds the limit of {maximum} {name}")
            }
            Self::UnencodableSize {
                content_type,
                width,
                height,
            } => write!(f, "{content_type} cannot hold an image of {width}x{height}"),
            Self::Unrepresentable {
                content_type,
                feature,
            } => write!(f, "{content_type} cannot hold {feature}"),
            Self::NoFullRendition { format } => write!(
                f,
                "the {} holds nothing its SDR rendition does not",
                format.content_type()
            ),
            Self::InvalidCrop {
                crop,
                width,
                height,
            } => write!(
                f,
                "the crop of {}x{} at ({}, {}) is not a part of the {width}x{height} image",
                crop.width, crop.height, crop.x, crop.y
            ),
            Self::Processing { reason } => write!(f, "image processing failed: {reason}"),
            Self::Cancelled => f.write_str("the conversion was cancelled"),
        }
    }
}

impl std::error::Error for Error {}
