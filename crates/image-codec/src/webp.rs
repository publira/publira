//! WebP decoding and encoding through libwebp.
#![allow(unsafe_code)]

use std::ffi::{c_int, c_void};
use std::mem::MaybeUninit;
use std::ptr::{self, NonNull};
use std::slice;

use libwebp_sys as native;

use crate::color::ColorDescription;
use crate::orientation::Orientation;
use crate::raster::{Channels, EightBit, Raster};
use crate::sink::Sink;
use crate::{Cancellation, Error, InputFormat, Limit, Limits, Quality};

/// Reads the size of a still image, and whether it has transparency.
fn read_header(webp: &[u8], limits: &Limits) -> Result<(u32, u32, Channels), Error> {
    let mut features = MaybeUninit::<native::WebPBitstreamFeatures>::zeroed();
    // SAFETY: the input is only read, within the length given, and the
    // out-pointer outlives the call.
    let status =
        unsafe { native::WebPGetFeatures(webp.as_ptr(), webp.len(), features.as_mut_ptr()) };
    if status != native::VP8StatusCode::VP8_STATUS_OK {
        return Err(malformed());
    }
    // SAFETY: the structure is made of integers, which zero initializes.
    let features = unsafe { features.assume_init() };
    let (width, height) = (
        features.width.cast_unsigned(),
        features.height.cast_unsigned(),
    );
    limits.check_size(width, height)?;
    if features.has_animation != 0 {
        return Err(Error::Animated {
            format: InputFormat::WebP,
        });
    }
    let channels = if features.has_alpha == 0 {
        Channels::Rgb
    } else {
        Channels::Rgba
    };
    Ok((width, height, channels))
}

fn malformed() -> Error {
    Error::malformed(InputFormat::WebP, "libwebp cannot read it")
}

pub(crate) fn size(webp: &[u8], limits: &Limits) -> Result<(u32, u32), Error> {
    read_header(webp, limits).map(|(width, height, _)| (width, height))
}

/// Decodes a still image at its own size, without its color profile.
pub(crate) fn decode(webp: &[u8], limits: &Limits) -> Result<Raster, Error> {
    decode_beside(0, webp, limits)
}

/// Decodes a still image as [`decode`] does, with its color profile.
pub(crate) fn decode_with_profile(webp: &[u8], limits: &Limits) -> Result<Raster, Error> {
    let profile = chunk(webp, *b"ICCP");
    let copied = profile.map_or(0, |profile| profile.len() as u64);
    let raster = decode_beside(copied, webp, limits)?;
    Ok(Raster {
        color: ColorDescription::of_profile(profile),
        ..raster
    })
}

/// Decodes a still image while `held` bytes are held for it elsewhere.
fn decode_beside(held: u64, webp: &[u8], limits: &Limits) -> Result<Raster, Error> {
    let (width, height, channels) = read_header(webp, limits)?;
    let row = width as usize * channels.count();
    // A lossless image is decoded into four bytes a pixel of libwebp's own.
    let pixels = u64::from(width) * u64::from(height);
    limits.check(
        Limit::DecodedBytes,
        held + pixels * (channels.count() as u64 + 4),
    )?;
    let decode = match channels {
        Channels::Rgb => native::WebPDecodeRGBInto,
        Channels::Rgba => native::WebPDecodeRGBAInto,
    };
    let stride = c_int::try_from(row).map_err(Error::processing)?;
    let mut pixels = vec![0; row * height as usize];
    // SAFETY: the input is only read, within the length given, and the output
    // is written within its length, in rows of `stride` bytes.
    let decoded = unsafe {
        decode(
            webp.as_ptr(),
            webp.len(),
            pixels.as_mut_ptr(),
            pixels.len(),
            stride,
        )
    };
    if decoded.is_null() {
        return Err(malformed());
    }
    Ok(Raster::new(width, height, channels, pixels))
}

/// The orientation a WebP records, which not everything that shows one applies.
pub(crate) fn orientation(webp: &[u8]) -> Orientation {
    // Some writers put the name a JPEG segment starts with ahead of the data.
    chunk(webp, *b"EXIF")
        .map(|exif| exif.strip_prefix(b"Exif\0\0").unwrap_or(exif))
        .map_or_else(Orientation::default, Orientation::of_exif)
}

/// The payload of the first chunk of a WebP named `name`.
fn chunk(webp: &[u8], name: [u8; 4]) -> Option<&[u8]> {
    let mut rest = webp.get(12..)?;
    loop {
        let (header, body) = rest.split_first_chunk::<8>()?;
        let (found, length) = header.split_first_chunk::<4>()?;
        let length = u32::from_le_bytes(length.try_into().ok()?);
        let length = usize::try_from(length).ok()?;
        let payload = body.get(..length)?;
        if *found == name {
            return Some(payload);
        }
        // A chunk of an odd length is padded to an even one.
        rest = body.get(length.checked_next_multiple_of(2)?..)?;
    }
}

struct Picture(native::WebPPicture);

impl Drop for Picture {
    fn drop(&mut self) {
        // SAFETY: the picture was initialized by WebPPicture::new, and freeing
        // one that holds no pixels does nothing.
        unsafe { native::WebPPictureFree(&raw mut self.0) }
    }
}

pub(crate) fn encode(
    raster: &EightBit<'_>,
    quality: Quality,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Vec<u8>, Error> {
    let unencodable = Error::UnencodableSize {
        content_type: InputFormat::WebP.content_type(),
        width: raster.width,
        height: raster.height,
    };
    if raster.width.max(raster.height) > native::WEBP_MAX_DIMENSION {
        return Err(unencodable);
    }
    let failure = |what: &str| Error::processing(format!("libwebp {what}"));

    let config = native::WebPConfig::new_with_preset(
        native::WebPPreset::WEBP_PRESET_DEFAULT,
        f32::from(quality.get()),
    )
    .map_err(|()| failure("refused the quality"))?;

    let mut sink = Sink::new(limits, 0);
    let mut picture = Picture(native::WebPPicture::new().map_err(|()| failure("has another ABI"))?);
    picture.0.width = raster.width.cast_signed();
    picture.0.height = raster.height.cast_signed();
    let import = match raster.channels {
        Channels::Rgb => native::WebPPictureImportRGB,
        Channels::Rgba => native::WebPPictureImportRGBA,
    };
    let stride = c_int::try_from(raster.row_bytes()).map_err(Error::processing)?;
    debug_assert_eq!(
        raster.pixels.len(),
        raster.row_bytes() * raster.height as usize
    );
    // SAFETY: the pixels hold `height` rows of `stride` bytes in the channel
    // order `import` reads, and the picture is initialized with that size.
    if unsafe { import(&raw mut picture.0, raster.pixels.as_ptr(), stride) } == 0 {
        return Err(failure("ran out of memory"));
    }

    picture.0.writer = Some(write);
    picture.0.custom_ptr = (&raw mut sink).cast();
    picture.0.progress_hook = Some(proceed);
    picture.0.user_data = ptr::from_ref(cancellation).cast_mut().cast();
    // SAFETY: the configuration and the picture are initialized. `write` casts
    // `custom_ptr` back to the sink, which is not used elsewhere during the
    // call, `proceed` only reads the cancellation `user_data` points to, and
    // both outlive the call.
    let encoded = unsafe { native::WebPEncode(&raw const config, &raw mut picture.0) } != 0;
    cancellation.check()?;
    let error = (!encoded).then(|| failure(&format!("failed: {:?}", picture.0.error_code)));
    let webp = sink.finish(error)?;
    match raster.profile {
        Some(profile) => attach_profile(&webp, profile, limits),
        None => Ok(webp),
    }
}

unsafe extern "C" fn write(
    data: *const u8,
    size: usize,
    picture: *const native::WebPPicture,
) -> c_int {
    // SAFETY: libwebp calls with the picture being encoded.
    let sink = unsafe { (*picture).custom_ptr }.cast::<Sink>();
    // SAFETY: `encode` points `custom_ptr` at a sink only this call borrows.
    let sink = unsafe { &mut *sink };
    if size == 0 {
        return 1;
    }
    // SAFETY: libwebp hands over `size` initialized bytes for this call.
    let chunk = unsafe { slice::from_raw_parts(data, size) };
    c_int::from(sink.write(chunk))
}

/// Whether libwebp goes on encoding, which it asks as it progresses.
unsafe extern "C" fn proceed(_percent: c_int, picture: *const native::WebPPicture) -> c_int {
    // SAFETY: libwebp calls with the picture being encoded.
    let cancellation = unsafe { (*picture).user_data }.cast::<Cancellation>();
    // SAFETY: `encode` points `user_data` at a cancellation that outlives the
    // encoding, and nothing writes to it through a unique reference.
    let cancellation = unsafe { &*cancellation };
    c_int::from(!cancellation.is_cancelled())
}

struct Mux(NonNull<native::WebPMux>);

impl Drop for Mux {
    fn drop(&mut self) {
        // SAFETY: the mux came from WebPMuxCreateInternal and is deleted once.
        unsafe { native::WebPMuxDelete(self.0.as_ptr()) }
    }
}

/// Wraps an encoded image in the extended container, which holds a profile.
fn attach_profile(webp: &[u8], profile: &[u8], limits: &Limits) -> Result<Vec<u8>, Error> {
    let failure = || Error::processing("libwebp could not attach the color profile");
    // The chunk headers the container adds are a few dozen bytes; the exact
    // size is checked again below.
    limits.check(Limit::OutputBytes, webp.len() as u64 + profile.len() as u64)?;
    let data = |bytes: &[u8]| native::WebPData {
        bytes: bytes.as_ptr(),
        size: bytes.len(),
    };

    let image = data(webp);
    // SAFETY: `image` describes a live slice, which is not copied and which
    // outlives the mux.
    let mux = unsafe {
        native::WebPMuxCreateInternal(
            &raw const image,
            0,
            native::WEBP_MUX_ABI_VERSION.cast_signed(),
        )
    };
    let mux = NonNull::new(mux).map(Mux).ok_or_else(failure)?;
    let chunk = data(profile);
    // SAFETY: the mux is live, the name is four characters, and the profile,
    // not copied either, outlives the mux.
    let status =
        unsafe { native::WebPMuxSetChunk(mux.0.as_ptr(), c"ICCP".as_ptr(), &raw const chunk, 0) };
    if status != native::WebPMuxError::WEBP_MUX_OK {
        return Err(failure());
    }

    let mut assembled = native::WebPData {
        bytes: ptr::null(),
        size: 0,
    };
    // SAFETY: the mux is live, and the out-pointer outlives the call.
    let status = unsafe { native::WebPMuxAssemble(mux.0.as_ptr(), &raw mut assembled) };
    if status != native::WebPMuxError::WEBP_MUX_OK {
        return Err(failure());
    }
    let mut sink = Sink::new(limits, 0);
    // SAFETY: on success `assembled` holds `size` initialized bytes.
    sink.write(unsafe { slice::from_raw_parts(assembled.bytes, assembled.size) });
    // SAFETY: the bytes are libwebp's own, handed over to be freed.
    unsafe { native::WebPFree(assembled.bytes.cast_mut().cast::<c_void>()) };
    sink.finish(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cancellation_stops_the_encoder() {
        let raster = Raster::new(64, 64, Channels::Rgb, vec![0_u8; 64 * 64 * 3]);
        let raster = raster.to_eight_bit();
        let quality = Quality::new(90).expect("a quality");
        let cancellation = Cancellation::default();
        let encode = || encode(&raster, quality, &Limits::default(), &cancellation);

        assert!(encode().is_ok());
        cancellation.cancel();
        assert_eq!(encode(), Err(Error::Cancelled));
    }
}
