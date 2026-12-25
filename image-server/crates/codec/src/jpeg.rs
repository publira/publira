//! JPEG decoding and encoding through libjpeg-turbo's TurboJPEG API, which reports an error
//! as a return value where the libjpeg API would `longjmp` across Rust frames.
#![allow(unsafe_code)]

use std::ffi::{CStr, c_int, c_uchar, c_void};
use std::ptr::{self, NonNull};
use std::slice;

use publira_image_native_sys as native;

use crate::color::{cmyk_to_srgb, rgb_profile};
use crate::orientation::Orientation;
use crate::plan::{Bounds, Plan};
use crate::raster::{Channels, Raster};
use crate::sink::Sink;
use crate::{Error, InputFormat, Limit, Limits, Quality, VariantFormat};

/// The scans a progressive JPEG may hold. An encoder writes about ten, and
/// each one costs a pass over the whole image however few bytes it takes.
const MAX_SCANS: c_int = 100;

/// The longest side libjpeg-turbo writes, `JPEG_MAX_DIMENSION`.
const MAX_DIMENSION: u32 = 65_500;

/// An instance of TurboJPEG, which decodes or encodes as `new` was told.
struct TurboJpeg(NonNull<c_void>);

impl Drop for TurboJpeg {
    fn drop(&mut self) {
        // SAFETY: the handle came from tj3InitVersion and is destroyed once.
        unsafe { native::tj3Destroy(self.0.as_ptr()) }
    }
}

impl TurboJpeg {
    fn new(kind: native::TJINIT) -> Result<Self, Error> {
        let version = native::TURBOJPEG_VERSION_NUMBER.cast_signed();
        // SAFETY: takes two integers, and returns null on failure.
        let handle = unsafe { native::tj3InitVersion(kind.cast_signed(), version) };
        NonNull::new(handle)
            .map(Self)
            .ok_or_else(|| Error::processing("libjpeg-turbo did not start"))
    }

    fn decoder(limits: &Limits) -> Result<Self, Error> {
        let decoder = Self::new(native::TJINIT_DECOMPRESS)?;
        let megabytes = c_int::try_from(limits.decoded_bytes.div_ceil(1 << 20));
        for (parameter, value) in [
            // A truncated or corrupt image is a warning by default, answered
            // with gray where the data is missing.
            (native::TJPARAM_STOPONWARNING, 1),
            (native::TJPARAM_SCANLIMIT, MAX_SCANS),
            (
                native::TJPARAM_MAXMEMORY,
                megabytes.unwrap_or(c_int::MAX).max(1),
            ),
        ] {
            decoder.set(parameter, value)?;
        }
        Ok(decoder)
    }

    fn set(&self, parameter: native::TJPARAM, value: c_int) -> Result<(), Error> {
        // SAFETY: the handle is live, and an unknown parameter or value is
        // answered with an error.
        let status = unsafe { native::tj3Set(self.0.as_ptr(), parameter.cast_signed(), value) };
        if status == 0 {
            Ok(())
        } else {
            Err(Error::processing(self.message()))
        }
    }

    fn get(&self, parameter: native::TJPARAM) -> c_int {
        // SAFETY: the handle is live, and an unknown parameter is answered
        // with -1.
        unsafe { native::tj3Get(self.0.as_ptr(), parameter.cast_signed()) }
    }

    fn message(&self) -> String {
        // SAFETY: the handle is live.
        let message = unsafe { native::tj3GetErrorStr(self.0.as_ptr()) };
        // SAFETY: the message is a string of the handle's, valid until its
        // next call, and is copied here.
        unsafe { CStr::from_ptr(message) }
            .to_string_lossy()
            .into_owned()
    }

    fn malformed(&self) -> Error {
        Error::malformed(InputFormat::Jpeg, self.message())
    }

    /// Whether the last call failed for nothing but bytes between two segments
    /// that belong to neither, which some cameras write and decoders skip.
    fn met_extraneous_bytes(&self) -> bool {
        // SAFETY: the handle is live.
        let code = unsafe { native::tj3GetErrorCode(self.0.as_ptr()) };
        code == native::TJERR_WARNING.cast_signed() && self.message().contains("extraneous bytes")
    }

    /// Makes a call that reads `jpeg`, and makes it again without stopping at a
    /// warning when it stopped at extraneous bytes.
    fn read(&self, jpeg: &[u8], call: impl Fn() -> c_int) -> Result<(), Error> {
        if call() == 0 {
            return Ok(());
        }
        if self.met_extraneous_bytes() {
            self.set(native::TJPARAM_STOPONWARNING, 0)?;
            // The message is that of the first warning, so an image that is cut
            // short as well is told by the end marker it lacks.
            let last = |marker: &[u8; 2]| jpeg.windows(2).rposition(|bytes| bytes == marker);
            let is_whole = last(b"\xff\xd9") > last(b"\xff\xda");
            if call() == 0 || (self.met_extraneous_bytes() && is_whole) {
                return Ok(());
            }
        }
        Err(self.malformed())
    }

    /// Reads the header, and returns the size it states.
    fn read_header(&self, jpeg: &[u8], limits: &Limits) -> Result<(u32, u32), Error> {
        self.read(jpeg, || {
            // SAFETY: the handle is live, and the buffer is only read, within
            // the length given.
            unsafe { native::tj3DecompressHeader(self.0.as_ptr(), jpeg.as_ptr(), jpeg.len()) }
        })?;
        let side = |parameter| {
            u32::try_from(self.get(parameter))
                .ok()
                .filter(|side| *side > 0)
                .ok_or_else(|| Error::malformed(InputFormat::Jpeg, "the image has no size"))
        };
        let width = side(native::TJPARAM_JPEGWIDTH)?;
        let height = side(native::TJPARAM_JPEGHEIGHT)?;
        limits.check_size(width, height)?;
        if self.get(native::TJPARAM_PRECISION) != 8 {
            return Err(Error::UnsupportedFeature {
                format: InputFormat::Jpeg,
                feature: "samples of more than 8 bits",
            });
        }
        Ok((width, height))
    }

    /// The color profile of the header read last.
    fn profile(&self) -> Option<Vec<u8>> {
        let mut buffer: *mut c_uchar = ptr::null_mut();
        let mut length = 0;
        // SAFETY: the handle is live, and both out-pointers outlive the call.
        let status =
            unsafe { native::tj3GetICCProfile(self.0.as_ptr(), &raw mut buffer, &raw mut length) };
        let buffer = NonNull::new(buffer)?;
        let profile = (status == 0).then(|| {
            // SAFETY: on success the buffer holds `length` initialized bytes.
            unsafe { slice::from_raw_parts(buffer.as_ptr(), length) }.to_vec()
        });
        // SAFETY: the buffer is TurboJPEG's own, handed over to be freed.
        unsafe { native::tj3Free(buffer.as_ptr().cast()) };
        profile
    }

    /// Decodes at 1/`shrink` of the size, and returns the size that makes.
    fn decode(
        &self,
        jpeg: &[u8],
        (width, height): (u32, u32),
        shrink: u32,
        (format, samples): (native::TJPF, usize),
    ) -> Result<(u32, u32, Vec<u8>), Error> {
        let scale = native::tjscalingfactor {
            num: 1,
            denom: shrink.cast_signed(),
        };
        // SAFETY: the handle is live, and a factor libjpeg-turbo does not
        // support is answered with an error.
        if unsafe { native::tj3SetScalingFactor(self.0.as_ptr(), scale) } != 0 {
            return Err(Error::processing(self.message()));
        }

        let (width, height) = (width.div_ceil(shrink), height.div_ceil(shrink));
        let row = width as usize * samples;
        let pitch = c_int::try_from(row).map_err(Error::processing)?;
        let mut pixels = vec![0; row * height as usize];
        let output: *mut u8 = pixels.as_mut_ptr();
        self.read(jpeg, || {
            // SAFETY: the handle is live, the input is only read, within the
            // length given, and the output holds `height` rows of `pitch`
            // bytes, the size the scaling factor makes of the header read
            // before, and is not used elsewhere during the call.
            unsafe {
                native::tj3Decompress8(
                    self.0.as_ptr(),
                    jpeg.as_ptr(),
                    jpeg.len(),
                    output,
                    pitch,
                    format,
                )
            }
        })?;
        Ok((width, height, pixels))
    }
}

pub(crate) fn size(jpeg: &[u8], limits: &Limits) -> Result<(u32, u32), Error> {
    TurboJpeg::decoder(limits)?.read_header(jpeg, limits)
}

pub(crate) fn decode(
    jpeg: &[u8],
    orientation: Orientation,
    bounds: Bounds,
    limits: &Limits,
) -> Result<(Raster, Plan), Error> {
    let decoder = TurboJpeg::decoder(limits)?;
    let (width, height) = decoder.read_header(jpeg, limits)?;

    let color_space = decoder.get(native::TJPARAM_COLORSPACE);
    let is_cmyk = [native::TJCS_CMYK, native::TJCS_YCCK]
        .into_iter()
        .any(|cmyk| cmyk == color_space);
    let (format, samples) = if is_cmyk {
        (native::TJPF_CMYK, 4)
    } else {
        (native::TJPF_RGB, 3)
    };

    let plan = Plan::new(width, height, orientation, bounds);
    // A lossless JPEG has no coefficients to scale by.
    let shrink = if decoder.get(native::TJPARAM_LOSSLESS) == 1 {
        1
    } else {
        shrink_on_load(plan.factor)
    };
    let pixels = u64::from(width.div_ceil(shrink)) * u64::from(height.div_ceil(shrink));
    // Every coefficient of the full-size image, two bytes each, which are gone
    // by the time CMYK is converted into an RGB copy.
    let coefficients = if decoder.get(native::TJPARAM_PROGRESSIVE) == 1 {
        u64::from(width) * u64::from(height) * samples as u64 * 2
    } else {
        0
    };
    let converted = if is_cmyk { pixels * 3 } else { 0 };
    limits.check(
        Limit::DecodedBytes,
        pixels * samples as u64 + coefficients.max(converted),
    )?;

    let profile = decoder.profile();
    let (width, height, pixels) =
        decoder.decode(jpeg, (width, height), shrink, (format, samples))?;
    let (pixels, profile) = if is_cmyk {
        (cmyk_to_srgb(&pixels, profile.as_deref())?, None)
    } else {
        (pixels, rgb_profile(profile))
    };
    let raster = Raster {
        width,
        height,
        channels: Channels::Rgb,
        pixels,
        profile,
    };
    Ok((raster, plan))
}

/// How far libjpeg-turbo scales the image down while decoding it, which
/// leaves the resize at least 4/3 of the final size to work from, as bimg does.
fn shrink_on_load(factor: f64) -> u32 {
    let whole = if factor >= 2.0 {
        (factor * 0.75).floor()
    } else {
        1.0
    };
    if whole >= 8.0 {
        8
    } else if whole >= 4.0 {
        4
    } else if whole >= 2.0 {
        2
    } else {
        1
    }
}

/// What TurboJPEG allocated for an image it wrote.
struct Buffer(*mut c_uchar);

impl Drop for Buffer {
    fn drop(&mut self) {
        // SAFETY: the buffer is TurboJPEG's own or null, and is freed once.
        unsafe { native::tj3Free(self.0.cast()) }
    }
}

/// Encodes an opaque image without its color profile, with the chroma of a
/// color one halved in both directions, as Go's `image/jpeg` does.
pub(crate) fn encode(
    raster: &Raster,
    quality: Quality,
    limits: &Limits,
    used: u64,
) -> Result<Vec<u8>, Error> {
    if raster.channels != Channels::Rgb {
        return Err(Error::processing("JPEG is made of an opaque image only"));
    }
    if raster.width.max(raster.height) > MAX_DIMENSION {
        return Err(Error::UnencodableSize {
            content_type: VariantFormat::Jpeg.content_type(),
            width: raster.width,
            height: raster.height,
        });
    }
    let subsampling = if raster.is_gray() {
        native::TJSAMP_GRAY
    } else {
        native::TJSAMP_420
    };
    let encoder = TurboJpeg::new(native::TJINIT_COMPRESS)?;
    encoder.set(native::TJPARAM_QUALITY, quality.get().into())?;
    encoder.set(native::TJPARAM_SUBSAMP, subsampling)?;

    let pitch = c_int::try_from(raster.row_bytes()).map_err(Error::processing)?;
    debug_assert_eq!(
        raster.pixels.len(),
        raster.row_bytes() * raster.height as usize
    );
    let mut buffer = Buffer(ptr::null_mut());
    let mut length = 0;
    // SAFETY: the handle is live, the pixels hold `height` rows of `pitch`
    // bytes and are only read, and a null buffer is one TurboJPEG allocates and
    // grows itself.
    let status = unsafe {
        native::tj3Compress8(
            encoder.0.as_ptr(),
            raster.pixels.as_ptr(),
            raster.width.cast_signed(),
            pitch,
            raster.height.cast_signed(),
            native::TJPF_RGB,
            &raw mut buffer.0,
            &raw mut length,
        )
    };
    if status != 0 || buffer.0.is_null() {
        return Err(Error::processing(encoder.message()));
    }
    let mut sink = Sink::new(limits, used);
    // SAFETY: on success the buffer holds `length` initialized bytes.
    sink.write(unsafe { slice::from_raw_parts(buffer.0, length) });
    sink.finish(None)
}
