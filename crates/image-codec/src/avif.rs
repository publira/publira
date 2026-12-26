//! AVIF encoding through libheif and the libaom built into it.
#![allow(unsafe_code)]

use std::ffi::{CStr, c_int, c_void};
use std::ptr;
use std::slice;

use publira_image_native_sys as native;

use crate::color::CodePoints;
use crate::heif::{CANDELA, Owned, check, context, initialize, release_image};
use crate::raster::{Channels, EightBit, Raster, Samples, narrowed};
use crate::sink::Sink;
use crate::{Error, Limits, Quality};

/// libaom's `cpu-used`, as Manael has it. 9 takes about half the time, but
/// made a page in color a sixth larger and no closer to its original.
const SPEED: c_int = 8;

/// How many threads libaom encodes on. In `pnpm bench:image-delivery`, four idle
/// CPUs make an AVIF in down to half the time of one, and four conversions at once
/// on four CPUs finish no later than with a thread each. libaom writes the same
/// bytes on any number above 1, so a fixed number keeps a rendition the same
/// wherever it is made.
const THREADS: c_int = 4;

/// What libaom optimizes for, as Manael has it. Left to itself, libheif picks a
/// tune by the libaom it is linked with, and each reads a quality on a scale of
/// its own. With `iq`, the one it picks here, the quality that kept a page of
/// screentone as it is today made a page in color almost twice as large.
const TUNE: &CStr = c"ssim";

pub(crate) fn encode(
    raster: &EightBit<'_>,
    quality: Quality,
    limits: &Limits,
) -> Result<Vec<u8>, Error> {
    if raster.channels != Channels::Rgb {
        return Err(Error::processing("AVIF is made of an opaque image only"));
    }
    initialize()?;
    let context = context()?;
    let encoder = encoder(&context, quality)?;
    let image = image(raster)?;
    // SAFETY: the context, the image, and the encoder are live, null asks for
    // the default options, and no handle to the encoded image is asked for.
    check(unsafe {
        native::heif_context_encode_image(
            context.as_ptr(),
            image.as_ptr(),
            encoder.as_ptr(),
            ptr::null(),
            ptr::null_mut(),
        )
    })?;
    written(&context, limits)
}

/// Encodes an image at its depth, of up to 12 bits, with everything an AVIF
/// holds of its color. The highest quality keeps every sample as it is.
pub(crate) fn encode_whole(
    raster: &Raster,
    quality: Quality,
    limits: &Limits,
) -> Result<Vec<u8>, Error> {
    initialize()?;
    let context = context()?;
    let encoder = encoder(&context, quality)?;
    if quality.is_lossless() {
        // SAFETY: the encoder is live.
        check(unsafe { native::heif_encoder_set_lossless(encoder.as_ptr(), 1) })?;
    }
    let points = raster.color.code_points;
    let nclx = nclx(points, raster.color.profile.is_some(), quality)?;
    let image = whole_image(raster, &nclx)?;

    // SAFETY: takes nothing, and returns null on failure.
    let options = unsafe { native::heif_encoding_options_alloc() };
    // SAFETY: new options are the caller's, released by
    // heif_encoding_options_free.
    let options = unsafe { Owned::new(options, native::heif_encoding_options_free) }?;
    // SAFETY: the options are live, and nothing else refers to them.
    let choices = unsafe { &mut *options.as_ptr() };
    choices.output_nclx_profile = nclx.as_ptr();
    // The matrix is in the code points, whatever says the rest.
    choices.save_two_colr_boxes_when_ICC_and_nclx_available = 1;
    // SAFETY: the context, the image, the encoder, and the options with the
    // profile in them are live, and no handle to the encoded image is asked for.
    check(unsafe {
        native::heif_context_encode_image(
            context.as_ptr(),
            image.as_ptr(),
            encoder.as_ptr(),
            options.as_ptr(),
            ptr::null_mut(),
        )
    })?;
    written(&context, limits)
}

/// Writes the file out, as far as the output limit lets it.
fn written(context: &Owned<native::heif_context>, limits: &Limits) -> Result<Vec<u8>, Error> {
    let mut sink = Sink::new(limits, 0);
    let mut writer = native::heif_writer {
        writer_api_version: 1,
        write: Some(write),
    };
    // SAFETY: the context is live, and `write` casts the user data back to the
    // sink, which outlives the call and is not used elsewhere during it.
    let written = check(unsafe {
        native::heif_context_write(context.as_ptr(), &raw mut writer, (&raw mut sink).cast())
    });
    sink.finish(written.err())
}

/// The code points of an AVIF, with the matrix its samples are encoded with.
fn nclx(
    points: Option<CodePoints>,
    has_profile: bool,
    quality: Quality,
) -> Result<Owned<native::heif_color_profile_nclx>, Error> {
    const UNSPECIFIED: u8 = 2;
    const SRGB: (u8, u8) = (1, 13);
    const BT_2020: u8 = 9;

    let (primaries, transfer) = match points {
        Some(points) => (points.primaries, points.transfer),
        None if has_profile => (UNSPECIFIED, UNSPECIFIED),
        None => SRGB,
    };
    let matrix = if quality.is_lossless() {
        native::heif_matrix_coefficients_RGB_GBR
    } else if primaries == BT_2020 {
        native::heif_matrix_coefficients_ITU_R_BT_2020_2_non_constant_luminance
    } else {
        native::heif_matrix_coefficients_ITU_R_BT_601_6
    };

    // SAFETY: takes nothing, and returns null on failure.
    let nclx = unsafe { native::heif_nclx_color_profile_alloc() };
    // SAFETY: a new profile is the caller's, released by
    // heif_nclx_color_profile_free.
    let nclx = unsafe { Owned::new(nclx, native::heif_nclx_color_profile_free) }?;
    // SAFETY: the profile is live, and nothing else refers to it.
    let values = unsafe { &mut *nclx.as_ptr() };
    values.color_primaries = primaries.into();
    values.transfer_characteristics = transfer.into();
    values.matrix_coefficients = matrix;
    values.full_range_flag = 1;
    Ok(nclx)
}

fn encoder(
    context: &Owned<native::heif_context>,
    quality: Quality,
) -> Result<Owned<native::heif_encoder>, Error> {
    let mut encoder = ptr::null_mut();
    // SAFETY: the context is live, and the out-pointer outlives the call.
    check(unsafe {
        native::heif_context_get_encoder_for_format(
            context.as_ptr(),
            native::heif_compression_AV1,
            &raw mut encoder,
        )
    })?;
    // SAFETY: on success the encoder is the caller's, released by
    // heif_encoder_release.
    let encoder = unsafe { Owned::new(encoder, native::heif_encoder_release) }?;

    // SAFETY: the encoder is live.
    check(unsafe {
        native::heif_encoder_set_lossy_quality(encoder.as_ptr(), quality.get().into())
    })?;
    for (name, value) in [(c"speed", SPEED), (c"threads", THREADS)] {
        // SAFETY: the encoder is live, and the name is a C string.
        check(unsafe {
            native::heif_encoder_set_parameter_integer(encoder.as_ptr(), name.as_ptr(), value)
        })?;
    }
    let chroma = if quality.keeps_chroma() {
        c"444"
    } else {
        c"420"
    };
    for (name, value) in [
        (c"tune", TUNE),
        (c"chroma", chroma),
        // Choosing the coefficients to drop, a fifth to a third of the time, is
        // left to the final encoding: doing it for every candidate as well
        // brought a rendition no closer to its original.
        (c"aom:disable-trellis-quant", c"2"),
        // libaom takes some photographs for screen content, and spent a quarter
        // of the time of one on palettes it hardly used.
        (c"aom:enable-palette", c"0"),
    ] {
        // SAFETY: the encoder is live, and both arguments are C strings.
        check(unsafe {
            native::heif_encoder_set_parameter_string(
                encoder.as_ptr(),
                name.as_ptr(),
                value.as_ptr(),
            )
        })?;
    }
    Ok(encoder)
}

fn image(raster: &EightBit<'_>) -> Result<Owned<native::heif_image>, Error> {
    let rows = raster.pixels.chunks_exact(raster.row_bytes());
    let image = plane(
        (raster.width, raster.height),
        native::heif_chroma_interleaved_RGB,
        8,
        raster.row_bytes(),
        rows,
        |target, source| target.copy_from_slice(source),
    )?;
    if let Some(profile) = raster.profile {
        set_profile(&image, profile)?;
    }
    Ok(image)
}

fn whole_image(
    raster: &Raster,
    nclx: &Owned<native::heif_color_profile_nclx>,
) -> Result<Owned<native::heif_image>, Error> {
    let size = (raster.width, raster.height);
    let row = raster.width as usize * raster.channels.count();
    let has_alpha = raster.channels == Channels::Rgba;
    let image = match &raster.samples {
        Samples::U8(samples) => plane(
            size,
            if has_alpha {
                native::heif_chroma_interleaved_RGBA
            } else {
                native::heif_chroma_interleaved_RGB
            },
            8,
            row,
            samples.chunks_exact(row),
            |target, source| target.copy_from_slice(source),
        ),
        Samples::U16(samples) => plane(
            size,
            if has_alpha {
                native::heif_chroma_interleaved_RRGGBBAA_LE
            } else {
                native::heif_chroma_interleaved_RRGGBB_LE
            },
            raster.depth,
            row * 2,
            samples.chunks_exact(row),
            |target, source| {
                let (target, _) = target.as_chunks_mut::<2>();
                for (target, sample) in target.iter_mut().zip(source) {
                    *target = narrowed(*sample, raster.depth).to_le_bytes();
                }
            },
        ),
    }?;

    // SAFETY: the image and the code points are live, and the image copies them.
    check(unsafe { native::heif_image_set_nclx_color_profile(image.as_ptr(), nclx.as_ptr()) })?;
    if let Some(profile) = raster.color.profile.as_deref() {
        set_profile(&image, profile)?;
    }
    if let Some(light) = raster.color.luminance.content {
        let whole = |level: u32| u16::try_from(level / CANDELA).unwrap_or(u16::MAX);
        let light = native::heif_content_light_level {
            max_content_light_level: whole(light.maximum),
            max_pic_average_light_level: whole(light.average),
        };
        // SAFETY: the image is live, and copies the levels.
        unsafe { native::heif_image_set_content_light_level(image.as_ptr(), &raw const light) };
    }
    if let Some(display) = raster.color.luminance.mastering {
        // In the order of HEVC.
        let primaries = [display.green, display.blue, display.red];
        let display = native::heif_mastering_display_colour_volume {
            display_primaries_x: primaries.map(|[x, _]| x),
            display_primaries_y: primaries.map(|[_, y]| y),
            white_point_x: display.white[0],
            white_point_y: display.white[1],
            max_display_mastering_luminance: display.maximum,
            min_display_mastering_luminance: display.minimum,
        };
        // SAFETY: the image is live, and copies the volume.
        unsafe {
            native::heif_image_set_mastering_display_colour_volume(
                image.as_ptr(),
                &raw const display,
            );
        }
    }
    Ok(image)
}

/// An image of one interleaved plane, each of whose rows `fill` makes of one of
/// `rows`.
fn plane<S>(
    (width, height): (u32, u32),
    chroma: native::heif_chroma,
    depth: u8,
    row_bytes: usize,
    rows: impl Iterator<Item = S>,
    fill: impl Fn(&mut [u8], S),
) -> Result<Owned<native::heif_image>, Error> {
    let rows_count = height as usize;
    let (width, height) = (width.cast_signed(), height.cast_signed());
    let mut image = ptr::null_mut();
    // SAFETY: the out-pointer outlives the call.
    check(unsafe {
        native::heif_image_create(
            width,
            height,
            native::heif_colorspace_RGB,
            chroma,
            &raw mut image,
        )
    })?;
    // SAFETY: on success the image is the caller's, released by
    // heif_image_release.
    let image = unsafe { Owned::new(image, release_image) }?;
    // SAFETY: the image is live and has no plane yet.
    check(unsafe {
        native::heif_image_add_plane(
            image.as_ptr(),
            native::heif_channel_interleaved,
            width,
            height,
            depth.into(),
        )
    })?;

    let mut stride = 0;
    // SAFETY: the image is live, and the out-pointer outlives the call.
    let plane = unsafe {
        native::heif_image_get_plane2(
            image.as_ptr(),
            native::heif_channel_interleaved,
            &raw mut stride,
        )
    };
    if plane.is_null() || stride < row_bytes {
        return Err(Error::processing("libheif returned no plane"));
    }
    // SAFETY: the plane holds `height` rows of `stride` bytes, zeroed when it
    // was added, and only this slice refers to them.
    let plane = unsafe { slice::from_raw_parts_mut(plane, stride * rows_count) };
    for (target, source) in plane.chunks_exact_mut(stride).zip(rows) {
        fill(&mut target[..row_bytes], source);
    }
    Ok(image)
}

fn set_profile(image: &Owned<native::heif_image>, profile: &[u8]) -> Result<(), Error> {
    // SAFETY: the image is live, the type is a C string, and the profile is
    // copied, within the length given.
    check(unsafe {
        native::heif_image_set_raw_color_profile(
            image.as_ptr(),
            c"rICC".as_ptr(),
            profile.as_ptr().cast(),
            profile.len(),
        )
    })
}

unsafe extern "C" fn write(
    _context: *mut native::heif_context,
    data: *const c_void,
    size: usize,
    sink: *mut c_void,
) -> native::heif_error {
    // SAFETY: `encode` passes a sink only this call borrows.
    let sink = unsafe { &mut *sink.cast::<Sink>() };
    let chunk = if size == 0 {
        &[]
    } else {
        // SAFETY: libheif hands over `size` initialized bytes for this call.
        unsafe { slice::from_raw_parts(data.cast::<u8>(), size) }
    };
    if sink.write(chunk) {
        native::heif_error {
            code: native::heif_error_Ok,
            subcode: native::heif_suberror_Unspecified,
            message: c"Success".as_ptr(),
        }
    } else {
        native::heif_error {
            code: native::heif_error_Encoding_error,
            subcode: native::heif_suberror_Cannot_write_output_data,
            message: c"the output limit was reached".as_ptr(),
        }
    }
}
