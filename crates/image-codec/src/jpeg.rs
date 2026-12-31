//! JPEG decoding and encoding through libjpeg-turbo's TurboJPEG API, which reports an error
//! as a return value where the libjpeg API would `longjmp` across Rust frames.
#![allow(unsafe_code)]

use std::borrow::Cow;
use std::ffi::{CStr, c_int, c_uchar, c_void};
use std::ptr::{self, NonNull};
use std::slice;

use publira_image_native_sys as native;

use crate::color::{ColorDescription, cmyk_to_srgb, describes_gray};
use crate::orientation::Orientation;
use crate::plan::{Bounds, Plan};
use crate::raster::{Channels, EightBit, Raster};
use crate::sink::Sink;
use crate::{Error, InputFormat, Limit, Limits, Quality, VariantFormat};

/// The scans a progressive JPEG may hold. An encoder writes about ten, and
/// each one costs a pass over the whole image however few bytes it takes.
const MAX_SCANS: c_int = 100;

const START_OF_SCAN: u8 = 0xda;
const END_OF_IMAGE: u8 = 0xd9;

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

    /// Whether the last call stopped at bytes between the last scan and the end
    /// marker, which some cameras write.
    ///
    /// The message is that of the first warning alone. This one is about the
    /// last marker there is, so all that comes before it was read without one.
    fn stopped_before_the_end_marker(&self) -> bool {
        // SAFETY: the handle is live.
        let code = unsafe { native::tj3GetErrorCode(self.0.as_ptr()) };
        code == native::TJERR_WARNING.cast_signed()
            && self
                .message()
                .ends_with("extraneous bytes before marker 0xd9")
    }

    /// Reads the header, and returns the size it states.
    fn read_header(&self, jpeg: &[u8], limits: &Limits) -> Result<(u32, u32), Error> {
        // SAFETY: the handle is live, and the buffer is only read, within the
        // length given.
        let status =
            unsafe { native::tj3DecompressHeader(self.0.as_ptr(), jpeg.as_ptr(), jpeg.len()) };
        if status != 0 {
            return Err(self.malformed());
        }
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

    /// Whether the header read last is of an image in CMYK.
    fn is_cmyk(&self) -> bool {
        let color_space = self.get(native::TJPARAM_COLORSPACE);
        [native::TJCS_CMYK, native::TJCS_YCCK]
            .into_iter()
            .any(|cmyk| cmyk == color_space)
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
        let call = || {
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
        };
        let mut status = call();
        if status != 0 && self.stopped_before_the_end_marker() {
            self.set(native::TJPARAM_STOPONWARNING, 0)?;
            status = call();
        }
        if status != 0 && !self.stopped_before_the_end_marker() {
            return Err(self.malformed());
        }
        Ok((width, height, pixels))
    }
}

/// Drops the bytes before the first scan that belong to no segment. Decoders
/// skip them, and libjpeg-turbo with a warning that would hide the next one.
///
/// What is no JPEG up to its first scan is left for the decoder to refuse.
fn without_stray_bytes(jpeg: &[u8]) -> Cow<'_, [u8]> {
    const PREFIX: u8 = 0xff;

    // The strays, as they lie in the file.
    let mut strays = Vec::new();
    let mut at = 2;
    loop {
        let start = at;
        // A marker is a prefix, however often repeated, and a byte that is not
        // zero.
        let marker = loop {
            let Some(prefix) = jpeg[at.min(jpeg.len())..]
                .iter()
                .position(|byte| *byte == PREFIX)
                .map(|skipped| at + skipped)
            else {
                return Cow::Borrowed(jpeg);
            };
            let Some(repeated) = jpeg[prefix..].iter().position(|byte| *byte != PREFIX) else {
                return Cow::Borrowed(jpeg);
            };
            at = prefix + repeated + 1;
            if jpeg[at - 1] != 0 {
                if prefix > start {
                    strays.push(start..prefix);
                }
                break jpeg[at - 1];
            }
        };
        match marker {
            START_OF_SCAN | END_OF_IMAGE => break,
            // These have no length.
            0x01 | 0xd0..=0xd7 => {}
            _ => {
                let Some(length) = jpeg.get(at..at + 2) else {
                    return Cow::Borrowed(jpeg);
                };
                at += usize::from(u16::from_be_bytes([length[0], length[1]]));
            }
        }
    }
    if strays.is_empty() {
        return Cow::Borrowed(jpeg);
    }

    let mut kept = Vec::with_capacity(jpeg.len());
    let mut from = 0;
    for stray in strays {
        kept.extend_from_slice(&jpeg[from..stray.start]);
        from = stray.end;
    }
    kept.extend_from_slice(&jpeg[from..]);
    Cow::Owned(kept)
}

pub(crate) fn size(jpeg: &[u8], limits: &Limits) -> Result<(u32, u32), Error> {
    TurboJpeg::decoder(limits)?.read_header(&without_stray_bytes(jpeg), limits)
}

/// Whether an image is in CMYK, which [`decode`] converts to sRGB.
pub(crate) fn is_cmyk(jpeg: &[u8], limits: &Limits) -> Result<bool, Error> {
    let decoder = TurboJpeg::decoder(limits)?;
    decoder.read_header(&without_stray_bytes(jpeg), limits)?;
    Ok(decoder.is_cmyk())
}

pub(crate) fn decode(
    jpeg: &[u8],
    orientation: Orientation,
    bounds: Bounds,
    limits: &Limits,
) -> Result<(Raster, Plan), Error> {
    let jpeg = without_stray_bytes(jpeg);
    let copied = match &jpeg {
        Cow::Borrowed(_) => 0,
        Cow::Owned(copy) => copy.len() as u64,
    };
    let decoder = TurboJpeg::decoder(limits)?;
    let (width, height) = decoder.read_header(&jpeg, limits)?;

    let is_cmyk = decoder.is_cmyk();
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
    let profile = decoder.profile();
    // Held here and as the copy the image keeps.
    let profiles = profile
        .as_ref()
        .map_or(0, |profile| profile.len() as u64 * 2);
    limits.check(
        Limit::DecodedBytes,
        copied + profiles + pixels * samples as u64 + coefficients.max(converted),
    )?;

    let (width, height, pixels) =
        decoder.decode(&jpeg, (width, height), shrink, (format, samples))?;
    let (pixels, color) = if is_cmyk {
        let pixels = cmyk_to_srgb(&pixels, profile.as_deref())?;
        (pixels, ColorDescription::default())
    } else {
        (pixels, ColorDescription::of_profile(profile.as_deref()))
    };
    let raster = Raster {
        color,
        ..Raster::new(width, height, Channels::Rgb, pixels)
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
    raster: &EightBit<'_>,
    quality: Quality,
    limits: &Limits,
    used: u64,
) -> Result<Vec<u8>, Error> {
    let raster = &EightBit {
        pixels: Cow::Borrowed(&raster.pixels),
        profile: None,
        ..*raster
    };
    let mut sink = Sink::new(limits, used);
    compress(raster, quality, native::TJSAMP_420, &mut sink)?;
    sink.finish(None)
}

/// Encodes an opaque image with its color profile, and with its chroma halved
/// only below the quality an AVIF is.
pub(crate) fn encode_whole(
    raster: &EightBit<'_>,
    quality: Quality,
    limits: &Limits,
) -> Result<Vec<u8>, Error> {
    let subsampling = if quality.keeps_chroma() {
        native::TJSAMP_444
    } else {
        native::TJSAMP_420
    };
    let mut sink = Sink::new(limits, 0);
    compress(raster, quality, subsampling, &mut sink)?;
    sink.finish(None)
}

/// Writes an image to `sink`, which remembers when it was too large.
/// `subsampling` is that of one in color.
fn compress(
    raster: &EightBit<'_>,
    quality: Quality,
    subsampling: native::TJSAMP,
    sink: &mut Sink,
) -> Result<(), Error> {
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
    // A profile of RGB samples does not describe the one channel of a gray image.
    let subsampling = if raster.is_gray() && raster.profile.is_none_or(describes_gray) {
        native::TJSAMP_GRAY
    } else {
        subsampling
    };
    let encoder = TurboJpeg::new(native::TJINIT_COMPRESS)?;
    encoder.set(native::TJPARAM_QUALITY, quality.get().into())?;
    encoder.set(native::TJPARAM_SUBSAMP, subsampling)?;
    if let Some(profile) = raster.profile {
        // SAFETY: the handle is live, and the profile is copied, within the
        // length given.
        let status = unsafe {
            native::tj3SetICCProfile(
                encoder.0.as_ptr(),
                profile.as_ptr().cast_mut(),
                profile.len(),
            )
        };
        if status != 0 {
            return Err(Error::processing(encoder.message()));
        }
    }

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
    // SAFETY: on success the buffer holds `length` initialized bytes.
    sink.write(unsafe { slice::from_raw_parts(buffer.0, length) });
    Ok(())
}
