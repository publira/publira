//! AVIF encoding through libheif and the libaom built into it.
#![allow(unsafe_code)]

use std::ffi::{CStr, c_int, c_void};
use std::ptr::{self, NonNull};
use std::slice;
use std::sync::OnceLock;

use publira_image_native_sys as native;

use crate::raster::{Channels, EightBit};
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

/// Owns a libheif object and releases it with the function it is paired with.
struct Owned<T> {
    object: NonNull<T>,
    release: unsafe extern "C" fn(*mut T),
}

impl<T> Owned<T> {
    /// # Safety
    ///
    /// `object` is null, or owned by the caller and released by `release`.
    unsafe fn new(object: *mut T, release: unsafe extern "C" fn(*mut T)) -> Result<Self, Error> {
        NonNull::new(object)
            .map(|object| Self { object, release })
            .ok_or_else(|| Error::processing("libheif ran out of memory"))
    }

    fn as_ptr(&self) -> *mut T {
        self.object.as_ptr()
    }
}

impl<T> Drop for Owned<T> {
    fn drop(&mut self) {
        // SAFETY: by the contract of `new`, and nothing releases it before.
        unsafe { (self.release)(self.object.as_ptr()) }
    }
}

fn check(error: native::heif_error) -> Result<(), Error> {
    if error.code == native::heif_error_Ok {
        return Ok(());
    }
    if error.message.is_null() {
        return Err(Error::processing("libheif failed"));
    }
    // SAFETY: the message is a string libheif keeps at least until the next
    // call, and is copied here.
    let message = unsafe { CStr::from_ptr(error.message) }.to_string_lossy();
    Err(Error::processing(format!("libheif failed: {message}")))
}

/// Registers libheif's built-in encoder, once and for the whole process, so
/// that no conversion pays for it or tears it down under another.
fn initialize() -> Result<(), Error> {
    static INITIALIZED: OnceLock<Result<(), Error>> = OnceLock::new();
    INITIALIZED
        .get_or_init(|| {
            // SAFETY: null asks for the default parameters.
            check(unsafe { native::heif_init(ptr::null_mut()) })
        })
        .clone()
}

pub(crate) fn encode(
    raster: &EightBit<'_>,
    quality: Quality,
    limits: &Limits,
) -> Result<Vec<u8>, Error> {
    if raster.channels != Channels::Rgb {
        return Err(Error::processing("AVIF is made of an opaque image only"));
    }
    initialize()?;

    // SAFETY: takes nothing, and returns null on failure.
    let context = unsafe { native::heif_context_alloc() };
    // SAFETY: a new context is the caller's, released by heif_context_free.
    let context = unsafe { Owned::new(context, native::heif_context_free) }?;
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
    // Where libvips stops subsampling the chroma.
    let chroma = if quality.get() >= 90 { c"444" } else { c"420" };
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
    let (width, height) = (raster.width.cast_signed(), raster.height.cast_signed());
    let mut image = ptr::null_mut();
    // SAFETY: the out-pointer outlives the call.
    check(unsafe {
        native::heif_image_create(
            width,
            height,
            native::heif_colorspace_RGB,
            native::heif_chroma_interleaved_RGB,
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
            8,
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
    if plane.is_null() || stride < raster.row_bytes() {
        return Err(Error::processing("libheif returned no plane"));
    }
    // SAFETY: the plane holds `height` rows of `stride` bytes, zeroed when it
    // was added, and only this slice refers to them.
    let plane = unsafe { slice::from_raw_parts_mut(plane, stride * raster.height as usize) };
    for (target, source) in plane
        .chunks_exact_mut(stride)
        .zip(raster.pixels.chunks_exact(raster.row_bytes()))
    {
        target[..source.len()].copy_from_slice(source);
    }

    if let Some(profile) = raster.profile {
        // SAFETY: the image is live, the type is a C string, and the profile
        // is copied, within the length given.
        check(unsafe {
            native::heif_image_set_raw_color_profile(
                image.as_ptr(),
                c"rICC".as_ptr(),
                profile.as_ptr().cast(),
                profile.len(),
            )
        })?;
    }
    Ok(image)
}

/// `heif_image_release` takes a const pointer.
unsafe extern "C" fn release_image(image: *mut native::heif_image) {
    // SAFETY: by the contract of `Owned::new`.
    unsafe { native::heif_image_release(image) }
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
