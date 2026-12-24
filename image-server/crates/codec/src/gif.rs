use std::num::NonZeroU64;

use gif::{ColorOutput, DecodeOptions, DecodingError, MemoryLimit};

use crate::orientation::Orientation;
use crate::plan::Plan;
use crate::raster::{Channels, Raster};
use crate::{Error, InputFormat, Limit, Limits, Transform};

/// Decodes the frame of a still GIF onto its canvas.
pub(crate) fn decode(
    gif: &[u8],
    transform: &Transform,
    limits: &Limits,
) -> Result<(Raster, Plan), Error> {
    let error = |error: DecodingError| match error {
        DecodingError::MemoryLimit => Error::LimitExceeded {
            limit: Limit::DecodedBytes,
            maximum: limits.decoded_bytes,
        },
        error => Error::malformed(InputFormat::Gif, error),
    };

    let mut options = DecodeOptions::new();
    options.set_color_output(ColorOutput::RGBA);
    options.set_memory_limit(MemoryLimit::Bytes(
        NonZeroU64::new(limits.decoded_bytes).unwrap_or(NonZeroU64::MIN),
    ));
    let mut decoder = options.read_info(gif).map_err(error)?;
    let (width, height) = (u32::from(decoder.width()), u32::from(decoder.height()));
    if width == 0 || height == 0 {
        return Err(Error::malformed(InputFormat::Gif, "the canvas has no size"));
    }
    limits.check_size(width, height)?;
    // The canvas and a frame as large as it.
    let canvas = u64::from(width) * u64::from(height) * 4;
    limits.check(Limit::DecodedBytes, canvas * 2)?;

    let frame = decoder
        .read_next_frame()
        .map_err(error)?
        .ok_or_else(|| Error::malformed(InputFormat::Gif, "the image has no frame"))?;
    // What a frame holds past the edge of the canvas is not displayed.
    let canvas_row = width as usize * 4;
    let left = canvas_row.min(usize::from(frame.left) * 4);
    let frame_row = usize::from(frame.width) * 4;
    let visible = frame_row.min(canvas_row - left);
    let mut pixels = vec![0; canvas_row * height as usize];
    if frame_row > 0 {
        let rows = pixels
            .chunks_exact_mut(canvas_row)
            .skip(usize::from(frame.top));
        for (row, source) in rows.zip(frame.buffer.chunks_exact(frame_row)) {
            row[left..left + visible].copy_from_slice(&source[..visible]);
        }
    }

    // What follows the only frame, damaged or not, is not displayed.
    if matches!(decoder.next_frame_info(), Ok(Some(_))) {
        return Err(Error::Animated {
            format: InputFormat::Gif,
        });
    }

    let is_opaque = pixels
        .as_chunks::<4>()
        .0
        .iter()
        .all(|pixel| pixel[3] == 255);
    let channels = if is_opaque {
        // In place, so that no third copy of the image is held.
        let count = pixels.len() / 4;
        for index in 0..count {
            pixels.copy_within(index * 4..index * 4 + 3, index * 3);
        }
        pixels.truncate(count * 3);
        Channels::Rgb
    } else {
        Channels::Rgba
    };
    let raster = Raster {
        width,
        height,
        channels,
        pixels,
        profile: None,
    };
    let plan = Plan::new(width, height, Orientation::default(), transform);
    Ok((raster, plan))
}
