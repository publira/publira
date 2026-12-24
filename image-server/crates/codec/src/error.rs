use std::fmt;

use crate::{InputFormat, OutputFormat};

/// Why [`convert`](crate::convert) made no rendition.
#[derive(Clone, Debug, Eq, PartialEq)]
#[non_exhaustive]
pub enum Error {
    /// The declared type is not one of the formats decoded, or the bytes are
    /// not in the format it names.
    UnsupportedFormat {
        declared: String,
        sniffed: Option<InputFormat>,
    },
    /// The output format is not made of an original in this format.
    UnsupportedConversion {
        input: InputFormat,
        output: OutputFormat,
    },
    /// The image is an animation. Image delivery serves one as it is stored,
    /// which is left to the caller.
    Animated { format: InputFormat },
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
        format: OutputFormat,
        width: u32,
        height: u32,
    },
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
                output.content_type()
            ),
            Self::Animated { format } => {
                write!(f, "an animated {} is not converted", format.content_type())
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
                format,
                width,
                height,
            } => write!(
                f,
                "{} cannot hold an image of {width}x{height}",
                format.content_type()
            ),
            Self::Processing { reason } => write!(f, "image processing failed: {reason}"),
            Self::Cancelled => f.write_str("the conversion was cancelled"),
        }
    }
}

impl std::error::Error for Error {}
