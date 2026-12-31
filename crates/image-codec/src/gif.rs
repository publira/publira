use gif::{ColorOutput, DecodeOptions, DecodingError};

use crate::orientation::Orientation;
use crate::plan::{Bounds, Plan};
use crate::raster::{Channels, Raster};
use crate::{Animation, Error, InputFormat, Limit, Limits};

type Decoder<'a> = gif::Decoder<&'a [u8]>;

fn read_header<'a>(gif: &'a [u8], limits: &Limits) -> Result<(Decoder<'a>, u32, u32), Error> {
    let mut options = DecodeOptions::new();
    options.set_color_output(ColorOutput::RGBA);
    let decoder = options
        .read_info(gif)
        .map_err(|error| Error::malformed(InputFormat::Gif, error))?;
    let (width, height) = (u32::from(decoder.width()), u32::from(decoder.height()));
    if width == 0 || height == 0 {
        return Err(Error::malformed(InputFormat::Gif, "the canvas has no size"));
    }
    limits.check_size(width, height)?;
    Ok((decoder, width, height))
}

/// The size of the canvas.
pub(crate) fn size(gif: &[u8], limits: &Limits) -> Result<(u32, u32), Error> {
    read_header(gif, limits).map(|(_, width, height)| (width, height))
}

/// Whether the GIF holds more than one frame. What cannot be read as one, or
/// as the frame after it, is left for [`decode`] to refuse or to pass over.
pub(crate) fn is_animated(gif: &[u8]) -> bool {
    let mut options = DecodeOptions::new();
    options.skip_frame_decoding(true);
    let Ok(mut decoder) = options.read_info(gif) else {
        return false;
    };
    let mut has_frame = || matches!(decoder.next_frame_info(), Ok(Some(_)));
    has_frame() && has_frame()
}

/// Decodes the first frame of a GIF onto its canvas.
pub(crate) fn decode(
    gif: &[u8],
    bounds: Bounds,
    animation: Animation,
    limits: &Limits,
) -> Result<(Raster, Plan), Error> {
    let error = |error: DecodingError| Error::malformed(InputFormat::Gif, error);

    let (mut decoder, width, height) = read_header(gif, limits)?;
    let frame = decoder
        .next_frame_info()
        .map_err(error)?
        .ok_or_else(|| Error::malformed(InputFormat::Gif, "the image has no frame"))?;
    let (left, top) = (usize::from(frame.left), usize::from(frame.top));
    let (frame_width, frame_height) = (usize::from(frame.width), usize::from(frame.height));
    // A frame may be larger than the canvas it is drawn on.
    let canvas_bytes = u64::from(width) * u64::from(height) * 4;
    let frame_bytes = frame_width as u64 * frame_height as u64 * 4;
    limits.check(Limit::DecodedBytes, canvas_bytes + frame_bytes)?;
    let mut frame = vec![0; frame_width * frame_height * 4];
    decoder.read_into_buffer(&mut frame).map_err(error)?;

    // What a frame holds past the edge of the canvas is not displayed.
    let canvas_row = width as usize * 4;
    let left = canvas_row.min(left * 4);
    let frame_row = frame_width * 4;
    let visible = frame_row.min(canvas_row - left);
    let mut pixels = vec![0; canvas_row * height as usize];
    if frame_row > 0 {
        let rows = pixels.chunks_exact_mut(canvas_row).skip(top);
        for (row, source) in rows.zip(frame.chunks_exact(frame_row)) {
            row[left..left + visible].copy_from_slice(&source[..visible]);
        }
    }

    // What follows the only frame, damaged or not, is not displayed.
    if animation == Animation::Refused && matches!(decoder.next_frame_info(), Ok(Some(_))) {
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
    let raster = Raster::new(width, height, channels, pixels);
    let plan = Plan::new(width, height, Orientation::default(), bounds);
    Ok((raster, plan))
}
