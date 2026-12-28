//! JPEG XL decoding and encoding through libjxl.
#![allow(unsafe_code)]

use std::alloc::{self, Layout};
use std::cell::Cell;
use std::ffi::{c_int, c_void};
use std::mem::MaybeUninit;
use std::ptr::{self, NonNull};
use std::sync::Arc;

use publira_image_native_sys as native;

use crate::color::{CodePoints, ColorDescription, Luminance, LuminanceRange};
use crate::raster::{Channels, GainMap, Raster, Samples, narrowed, widened};
use crate::sink::Sink;
use crate::{Error, InputFormat, Limit, Limits, Quality, gain_map};

/// The box of a gain map.
const GAIN_MAP: &[u8; 4] = b"jhgm";
/// How long the encoder looks for a smaller file, from 1 to 10. Six million pixels
/// of 10-bit PQ take 0.8 seconds without loss. At 5 they take 3.6 seconds, for a
/// file 2% smaller.
const EFFORT: i64 = 3;
/// How a codestream outside of a container starts.
const CODESTREAM: [u8; 2] = [0xff, 0x0a];

fn malformed(reason: &str) -> Error {
    Error::malformed(InputFormat::Jxl, reason)
}

fn unsupported(feature: &'static str) -> Error {
    Error::UnsupportedFeature {
        format: InputFormat::Jxl,
        feature,
    }
}

/// Fails unless the decoder and the encoder are of the release the bindings were
/// made from.
pub(crate) fn verify() -> Result<(), Error> {
    // SAFETY: takes nothing.
    let decoder = unsafe { native::JxlDecoderVersion() };
    // SAFETY: takes nothing.
    let encoder = unsafe { native::JxlEncoderVersion() };
    let expected = native::JPEGXL_MAJOR_VERSION * 1_000_000
        + native::JPEGXL_MINOR_VERSION * 1000
        + native::JPEGXL_PATCH_VERSION;
    if (decoder, encoder) != (expected, expected) {
        return Err(Error::processing(format!(
            "libjxl decodes with {decoder} and encodes with {encoder}, not {expected}"
        )));
    }
    Ok(())
}

/// What libjxl may still allocate, which it asks through [`allocate`].
struct Budget {
    left: Cell<u64>,
    is_exceeded: Cell<bool>,
}

impl Budget {
    fn new(bytes: u64) -> Self {
        Self {
            left: Cell::new(bytes),
            is_exceeded: Cell::new(false),
        }
    }

    fn take(&self, bytes: u64) -> bool {
        let left = self.left.get().checked_sub(bytes);
        match left {
            Some(left) => self.left.set(left),
            None => self.is_exceeded.set(true),
        }
        left.is_some()
    }

    fn give_back(&self, bytes: u64) {
        self.left.set(self.left.get().saturating_add(bytes));
    }

    fn memory_manager(&self) -> native::JxlMemoryManager {
        native::JxlMemoryManager {
            opaque: ptr::from_ref(self).cast_mut().cast(),
            alloc: Some(allocate),
            free: Some(release),
        }
    }
}

/// Room for the size of an allocation before it, which keeps its alignment.
const HEADER: usize = 16;

fn layout(size: usize) -> Option<Layout> {
    Layout::from_size_align(size.checked_add(HEADER)?, HEADER).ok()
}

unsafe extern "C" fn allocate(budget: *mut c_void, size: usize) -> *mut c_void {
    // SAFETY: the memory manager holds a budget that outlives the decoder, and
    // is used on the thread of the decoder alone.
    let budget = unsafe { &*budget.cast::<Budget>() };
    let Some(layout) = layout(size) else {
        return ptr::null_mut();
    };
    if !budget.take(layout.size() as u64) {
        return ptr::null_mut();
    }
    // SAFETY: the layout has the size of its header at least.
    let start = unsafe { alloc::alloc(layout) };
    if start.is_null() {
        budget.give_back(layout.size() as u64);
        return ptr::null_mut();
    }
    // SAFETY: the allocation starts with a header, aligned for a size.
    unsafe { start.cast::<usize>().write(size) };
    // SAFETY: the allocation is at least as long as its header.
    unsafe { start.add(HEADER) }.cast()
}

unsafe extern "C" fn release(budget: *mut c_void, address: *mut c_void) {
    if address.is_null() {
        return;
    }
    // SAFETY: as in `allocate`.
    let budget = unsafe { &*budget.cast::<Budget>() };
    // SAFETY: the address is one `allocate` returned, after a header.
    let start = unsafe { address.cast::<u8>().sub(HEADER) };
    // SAFETY: the header holds the size.
    let size = unsafe { start.cast::<usize>().read() };
    let Some(layout) = layout(size) else {
        return;
    };
    // SAFETY: `allocate` allocated it with this layout.
    unsafe { alloc::dealloc(start, layout) };
    budget.give_back(layout.size() as u64);
}

/// Lives as long as the bytes it reads and the budget it allocates from.
struct Decoder<'a> {
    decoder: NonNull<native::JxlDecoder>,
    budget: &'a Budget,
}

impl Drop for Decoder<'_> {
    fn drop(&mut self) {
        // SAFETY: the decoder is live, and nothing uses it after this.
        unsafe { native::JxlDecoderDestroy(self.decoder.as_ptr()) };
    }
}

impl<'a> Decoder<'a> {
    fn new(budget: &'a Budget) -> Result<Self, Error> {
        let manager = budget.memory_manager();
        // SAFETY: the manager is copied, and its budget outlives the decoder.
        let decoder = unsafe { native::JxlDecoderCreate(&raw const manager) };
        NonNull::new(decoder)
            .map(|decoder| Self { decoder, budget })
            .ok_or_else(|| Error::processing("libjxl ran out of memory"))
    }

    fn as_ptr(&self) -> *mut native::JxlDecoder {
        self.decoder.as_ptr()
    }

    /// Has libjxl read the whole of `bytes`, and stop at each of `events`.
    fn start(&self, bytes: &'a [u8], events: native::JxlDecoderStatus) -> Result<(), Error> {
        // SAFETY: the decoder is live and has not started.
        let subscribed =
            unsafe { native::JxlDecoderSubscribeEvents(self.as_ptr(), events.cast_signed()) };
        // SAFETY: the decoder is live and has not started.
        let unpremultiplied = unsafe { native::JxlDecoderSetUnpremultiplyAlpha(self.as_ptr(), 1) };
        // SAFETY: the decoder is live and has not started.
        let decompressed = unsafe { native::JxlDecoderSetDecompressBoxes(self.as_ptr(), 1) };
        // SAFETY: the decoder is live, and the input outlives it.
        let given =
            unsafe { native::JxlDecoderSetInput(self.as_ptr(), bytes.as_ptr(), bytes.len()) };
        if ![subscribed, unpremultiplied, decompressed, given]
            .into_iter()
            .all(is_done)
        {
            return Err(Error::processing("libjxl refused its settings"));
        }
        // SAFETY: the decoder is live.
        unsafe { native::JxlDecoderCloseInput(self.as_ptr()) };
        Ok(())
    }

    /// Why libjxl stopped at an image, `reason` unless it was the memory.
    fn failure(&self, reason: &str, limits: &Limits) -> Error {
        if self.budget.is_exceeded.get() {
            return Error::LimitExceeded {
                limit: Limit::DecodedBytes,
                maximum: limits.decoded_bytes,
            };
        }
        malformed(reason)
    }

    /// Takes a buffer of the caller's out of what libjxl may allocate.
    fn reserve(&self, bytes: usize, limits: &Limits) -> Result<(), Error> {
        if self.budget.take(bytes as u64) {
            Ok(())
        } else {
            Err(self.failure("", limits))
        }
    }
}

fn is_done(status: native::JxlDecoderStatus) -> bool {
    status == native::JXL_DEC_SUCCESS
}

/// Decodes an image, upright: its orientation is a property of it that libjxl
/// applies.
pub(crate) fn decode(bytes: &[u8], limits: &Limits) -> Result<Raster, Error> {
    let (mut raster, bundle) = decode_codestream(bytes, limits)?;
    if let Some(bundle) = bundle {
        let used = raster.byte_len() + bundle.len() as u64;
        let limits = Limits {
            decoded_bytes: limits.decoded_bytes.saturating_sub(used),
            ..*limits
        };
        raster.gain_map = Some(read_gain_map(&bundle, &limits)?);
    }
    Ok(raster)
}

/// The upright size of an image, read from its header alone.
pub(crate) fn size(bytes: &[u8], limits: &Limits) -> Result<(u32, u32), Error> {
    let budget = Budget::new(limits.decoded_bytes);
    let decoder = Decoder::new(&budget)?;
    decoder.start(bytes, native::JXL_DEC_BASIC_INFO)?;
    // SAFETY: the decoder is live, and holds no buffer.
    match unsafe { native::JxlDecoderProcessInput(decoder.as_ptr()) } {
        native::JXL_DEC_BASIC_INFO => {
            let stored = Stored::of(&decoder, limits)?;
            Ok((stored.width, stored.height))
        }
        native::JXL_DEC_NEED_MORE_INPUT => Err(decoder.failure("it is cut short", limits)),
        _ => Err(decoder.failure("libjxl cannot read it", limits)),
    }
}

/// Decodes the image, and returns the box of its gain map with it.
fn decode_codestream(bytes: &[u8], limits: &Limits) -> Result<(Raster, Option<Vec<u8>>), Error> {
    const EVENTS: native::JxlDecoderStatus = native::JXL_DEC_BASIC_INFO
        | native::JXL_DEC_COLOR_ENCODING
        | native::JXL_DEC_FULL_IMAGE
        | native::JXL_DEC_BOX
        | native::JXL_DEC_BOX_COMPLETE;

    let budget = Budget::new(limits.decoded_bytes);
    let decoder = Decoder::new(&budget)?;
    decoder.start(bytes, EVENTS)?;

    let mut stored = None;
    let mut color = ColorDescription::default();
    let mut samples = None;
    let mut is_decoded = false;
    let mut bundle = None;
    loop {
        // SAFETY: the decoder is live, and every buffer it was given lives in
        // `samples` or `bundle`, which are not touched while it holds them.
        match unsafe { native::JxlDecoderProcessInput(decoder.as_ptr()) } {
            native::JXL_DEC_BASIC_INFO => stored = Some(Stored::of(&decoder, limits)?),
            native::JXL_DEC_COLOR_ENCODING => {
                let stored: &Stored = stored.as_ref().ok_or_else(|| malformed("no header"))?;
                color = color_description(&decoder, stored, limits)?;
            }
            native::JXL_DEC_NEED_IMAGE_OUT_BUFFER => {
                let stored = stored.as_ref().ok_or_else(|| malformed("no header"))?;
                samples = Some(image_buffer(&decoder, stored, limits)?);
            }
            native::JXL_DEC_FULL_IMAGE => is_decoded = true,
            native::JXL_DEC_BOX => {
                let mut kind = [0_u8; 4];
                // SAFETY: the decoder is live, and the type is four characters.
                let status = unsafe {
                    native::JxlDecoderGetBoxType(decoder.as_ptr(), kind.as_mut_ptr().cast(), 1)
                };
                if is_done(status) && kind == *GAIN_MAP && bundle.is_none() {
                    bundle = Some(BoxBuffer::new(&decoder, limits)?);
                }
            }
            native::JXL_DEC_BOX_NEED_MORE_OUTPUT => {
                let bundle: &mut BoxBuffer =
                    bundle.as_mut().ok_or_else(|| malformed("its boxes"))?;
                bundle.grow(&decoder, limits)?;
            }
            native::JXL_DEC_BOX_COMPLETE => {
                if let Some(bundle) = &mut bundle {
                    bundle.finish(&decoder);
                }
            }
            native::JXL_DEC_SUCCESS => break,
            native::JXL_DEC_NEED_MORE_INPUT => {
                return Err(decoder.failure("it is cut short", limits));
            }
            _ => return Err(decoder.failure("libjxl cannot read it", limits)),
        }
    }
    drop(decoder);

    let (Some(stored), Some(mut samples), true) = (stored, samples, is_decoded) else {
        return Err(malformed("it holds no image"));
    };
    if let Samples::U16(samples) = &mut samples {
        // libjxl scales in floating point, and is off by one where the value
        // lies halfway.
        for sample in samples {
            *sample = widened(narrowed(*sample, stored.depth), stored.depth);
        }
    }
    let raster = Raster {
        depth: stored.depth,
        color,
        ..Raster::new(stored.width, stored.height, stored.channels, samples)
    };
    Ok((raster, bundle.map(|bundle| bundle.bytes)))
}

/// An image as its header describes it.
struct Stored {
    width: u32,
    height: u32,
    depth: u8,
    channels: Channels,
    is_in_its_profile: bool,
    range: LuminanceRange,
}

impl Stored {
    fn of(decoder: &Decoder<'_>, limits: &Limits) -> Result<Self, Error> {
        let mut info = MaybeUninit::uninit();
        // SAFETY: the decoder is live, and the out-pointer outlives the call.
        let status = unsafe { native::JxlDecoderGetBasicInfo(decoder.as_ptr(), info.as_mut_ptr()) };
        if !is_done(status) {
            return Err(malformed("its header"));
        }
        // SAFETY: on success the header is filled in.
        let info = unsafe { info.assume_init() };

        limits.check_size(info.xsize, info.ysize)?;
        if info.have_animation != 0 {
            return Err(Error::Animated {
                format: InputFormat::Jxl,
            });
        }
        let bits = info.bits_per_sample.max(info.alpha_bits);
        if info.exponent_bits_per_sample != 0 || info.alpha_exponent_bits != 0 || bits > 16 {
            return Err(unsupported(
                "samples of floating point or more than 16 bits",
            ));
        }
        let has_alpha = info.alpha_bits > 0;
        if info.num_extra_channels != u32::from(has_alpha) {
            return Err(unsupported("channels other than color and transparency"));
        }
        // Applied by libjxl, which states the size as it is stored.
        let is_turned = info.orientation >= native::JXL_ORIENT_TRANSPOSE;
        let (width, height) = if is_turned {
            (info.ysize, info.xsize)
        } else {
            (info.xsize, info.ysize)
        };
        Ok(Self {
            width,
            height,
            depth: u8::try_from(bits).unwrap_or(16).max(8),
            channels: if has_alpha {
                Channels::Rgba
            } else {
                Channels::Rgb
            },
            is_in_its_profile: info.uses_original_profile != 0,
            range: LuminanceRange {
                maximum: info.intensity_target,
                minimum: info.min_nits,
                linear_below: info.linear_below,
                is_relative: info.relative_to_max_display != 0,
            },
        })
    }

    fn pixel_format(&self) -> native::JxlPixelFormat {
        pixel_format(self.channels, self.depth > 8)
    }
}

fn pixel_format(channels: Channels, is_deep: bool) -> native::JxlPixelFormat {
    native::JxlPixelFormat {
        num_channels: if channels == Channels::Rgba { 4 } else { 3 },
        data_type: if is_deep {
            native::JXL_TYPE_UINT16
        } else {
            native::JXL_TYPE_UINT8
        },
        endianness: native::JXL_NATIVE_ENDIAN,
        align: 0,
    }
}

/// The brightness, in cd/m², that libjxl takes for the largest sample when
/// nothing says it.
fn implied_maximum(points: Option<CodePoints>) -> f32 {
    match points.map(|points| points.transfer) {
        Some(PQ) => 10_000.0,
        Some(HLG) => 1000.0,
        _ => 255.0,
    }
}

const PQ: u8 = 16;
const HLG: u8 = 18;

/// The buffer of the pixels, which libjxl fills in.
fn image_buffer(decoder: &Decoder<'_>, stored: &Stored, limits: &Limits) -> Result<Samples, Error> {
    let format = stored.pixel_format();
    let count = stored.width as usize * stored.height as usize * stored.channels.count();
    let sample_bytes = if stored.depth > 8 { 2 } else { 1 };
    let bytes = count * sample_bytes;
    let mut needed = 0;
    // SAFETY: the decoder is live, and both pointers outlive the call.
    let status = unsafe {
        native::JxlDecoderImageOutBufferSize(decoder.as_ptr(), &raw const format, &raw mut needed)
    };
    if !is_done(status) || needed != bytes {
        return Err(malformed("its size"));
    }
    decoder.reserve(bytes, limits)?;
    let mut samples = if stored.depth > 8 {
        Samples::U16(vec![0; count])
    } else {
        Samples::U8(vec![0; count])
    };
    let buffer: *mut c_void = match &mut samples {
        Samples::U8(samples) => samples.as_mut_ptr().cast(),
        Samples::U16(samples) => samples.as_mut_ptr().cast(),
    };
    // SAFETY: the decoder is live, and the buffer holds `bytes` bytes, whose
    // place does not change when the vector that owns it is moved.
    let status = unsafe {
        native::JxlDecoderSetImageOutBuffer(decoder.as_ptr(), &raw const format, buffer, bytes)
    };
    if !is_done(status) {
        return Err(decoder.failure("its pixels", limits));
    }
    Ok(samples)
}

/// The contents of a box, as far as libjxl has written them.
struct BoxBuffer {
    bytes: Vec<u8>,
    is_finished: bool,
}

impl BoxBuffer {
    const STEP: usize = 64 << 10;

    fn new(decoder: &Decoder<'_>, limits: &Limits) -> Result<Self, Error> {
        let mut buffer = Self {
            bytes: Vec::new(),
            is_finished: false,
        };
        buffer.extend(decoder, 0, limits)?;
        Ok(buffer)
    }

    /// Hands over room after the first `written` bytes, as much as they take.
    fn extend(
        &mut self,
        decoder: &Decoder<'_>,
        written: usize,
        limits: &Limits,
    ) -> Result<(), Error> {
        let room = written.max(Self::STEP);
        decoder.reserve(written + room - self.bytes.len(), limits)?;
        self.bytes.resize(written + room, 0);
        let rest = &mut self.bytes[written..];
        // SAFETY: the decoder is live, holds no buffer of a box, and gets one of
        // the length given, which stays in place until it is released.
        let status = unsafe {
            native::JxlDecoderSetBoxBuffer(decoder.as_ptr(), rest.as_mut_ptr(), rest.len())
        };
        if !is_done(status) {
            return Err(decoder.failure("its boxes", limits));
        }
        Ok(())
    }

    /// Takes the buffer back, and returns how much of it is written.
    fn written(&self, decoder: &Decoder<'_>) -> usize {
        // SAFETY: the decoder is live.
        let left = unsafe { native::JxlDecoderReleaseBoxBuffer(decoder.as_ptr()) };
        self.bytes.len().saturating_sub(left)
    }

    fn grow(&mut self, decoder: &Decoder<'_>, limits: &Limits) -> Result<(), Error> {
        let written = self.written(decoder);
        self.extend(decoder, written, limits)
    }

    fn finish(&mut self, decoder: &Decoder<'_>) {
        if !self.is_finished {
            let written = self.written(decoder);
            self.bytes.truncate(written);
            self.is_finished = true;
        }
    }
}

/// Reads the color space of the image, and has libjxl hand over the pixels in it.
fn color_description(
    decoder: &Decoder<'_>,
    stored: &Stored,
    limits: &Limits,
) -> Result<ColorDescription, Error> {
    let mut encoding = MaybeUninit::uninit();
    // SAFETY: the decoder is live, and the out-pointer outlives the call.
    let status = unsafe {
        native::JxlDecoderGetColorAsEncodedProfile(
            decoder.as_ptr(),
            native::JXL_COLOR_PROFILE_TARGET_ORIGINAL,
            encoding.as_mut_ptr(),
        )
    };
    let encoding = is_done(status).then(|| {
        // SAFETY: on success the encoding is filled in.
        unsafe { encoding.assume_init() }
    });

    let mut color = match &encoding {
        Some(encoding) => match code_points(encoding) {
            Some(points) => ColorDescription {
                code_points: Some(points),
                ..ColorDescription::default()
            },
            None if is_hdr(encoding) => {
                return Err(unsupported("an HDR color space without code points"));
            }
            None => ColorDescription::of_profile(Some(&profile(decoder, limits)?)),
        },
        None => {
            let profile = profile(decoder, limits)?;
            if !stored.is_in_its_profile {
                output_in(decoder, &profile, limits)?;
            }
            ColorDescription::of_profile(Some(&profile))
        }
    };
    let implied = LuminanceRange {
        maximum: implied_maximum(color.code_points),
        minimum: 0.0,
        linear_below: 0.0,
        is_relative: false,
    };
    color.luminance = Luminance {
        range: (stored.range != implied).then_some(stored.range),
        ..Luminance::default()
    };
    Ok(color)
}

/// The color profile the image has, or the one libjxl makes of its encoding.
fn profile(decoder: &Decoder<'_>, limits: &Limits) -> Result<Vec<u8>, Error> {
    const TARGET: native::JxlColorProfileTarget = native::JXL_COLOR_PROFILE_TARGET_ORIGINAL;
    let mut size = 0;
    // SAFETY: the decoder is live, and the out-pointer outlives the call.
    let status =
        unsafe { native::JxlDecoderGetICCProfileSize(decoder.as_ptr(), TARGET, &raw mut size) };
    if !is_done(status) {
        return Err(decoder.failure("its color profile", limits));
    }
    // Held here and as the copy the image keeps.
    decoder.reserve(size * 2, limits)?;
    let mut profile = vec![0; size];
    // SAFETY: the decoder is live, and the buffer holds the whole profile.
    let status = unsafe {
        native::JxlDecoderGetColorAsICCProfile(
            decoder.as_ptr(),
            TARGET,
            profile.as_mut_ptr(),
            profile.len(),
        )
    };
    if !is_done(status) {
        return Err(decoder.failure("its color profile", limits));
    }
    Ok(profile)
}

/// Has libjxl convert the pixels from its own color space to that of a profile.
fn output_in(decoder: &Decoder<'_>, profile: &[u8], limits: &Limits) -> Result<(), Error> {
    // SAFETY: takes nothing, and returns a constant.
    let cms = unsafe { native::JxlGetDefaultCms() };
    // SAFETY: the constant is live as long as the process.
    let cms = unsafe { *cms };
    // SAFETY: the decoder is live, and copies the interface.
    let set = unsafe { native::JxlDecoderSetCms(decoder.as_ptr(), cms) };
    // SAFETY: the decoder is live, and the profile is read within its length.
    let status = unsafe {
        native::JxlDecoderSetOutputColorProfile(
            decoder.as_ptr(),
            ptr::null(),
            profile.as_ptr(),
            profile.len(),
        )
    };
    if is_done(set) && is_done(status) {
        return Ok(());
    }
    Err(decoder.failure("its color profile", limits))
}

fn is_hdr(encoding: &native::JxlColorEncoding) -> bool {
    let transfer = encoding.transfer_function;
    transfer == native::JXL_TRANSFER_FUNCTION_PQ || transfer == native::JXL_TRANSFER_FUNCTION_HLG
}

/// The primaries JPEG XL and CICP both name: those of CICP, then the white point
/// and the primaries of JPEG XL.
const PRIMARIES: [(u8, native::JxlWhitePoint, native::JxlPrimaries); 4] = [
    (1, native::JXL_WHITE_POINT_D65, native::JXL_PRIMARIES_SRGB),
    (9, native::JXL_WHITE_POINT_D65, native::JXL_PRIMARIES_2100),
    (11, native::JXL_WHITE_POINT_DCI, native::JXL_PRIMARIES_P3),
    (12, native::JXL_WHITE_POINT_D65, native::JXL_PRIMARIES_P3),
];

/// The transfer functions JPEG XL and CICP both name, by the same number.
const TRANSFERS: [native::JxlTransferFunction; 6] = [
    native::JXL_TRANSFER_FUNCTION_709,
    native::JXL_TRANSFER_FUNCTION_LINEAR,
    native::JXL_TRANSFER_FUNCTION_SRGB,
    native::JXL_TRANSFER_FUNCTION_PQ,
    native::JXL_TRANSFER_FUNCTION_DCI,
    native::JXL_TRANSFER_FUNCTION_HLG,
];

fn code_points(encoding: &native::JxlColorEncoding) -> Option<CodePoints> {
    let is_gray = encoding.color_space == native::JXL_COLOR_SPACE_GRAY;
    if !is_gray && encoding.color_space != native::JXL_COLOR_SPACE_RGB {
        return None;
    }
    let (primaries, ..) = PRIMARIES.into_iter().find(|(_, white, primaries)| {
        // Gray is the same in any primaries of its white point.
        *white == encoding.white_point && (is_gray || *primaries == encoding.primaries)
    })?;
    let transfer = encoding.transfer_function;
    let transfer = TRANSFERS.contains(&transfer).then_some(transfer)?;
    CodePoints::of_rgb(primaries, u8::try_from(transfer).ok()?)
}

/// The encoding of code points, or nothing when JPEG XL has none.
fn encoding(points: CodePoints) -> Option<native::JxlColorEncoding> {
    let (_, white_point, primaries) = PRIMARIES
        .into_iter()
        .find(|(number, ..)| *number == points.primaries)?;
    let transfer = native::JxlTransferFunction::from(points.transfer);
    Some(native::JxlColorEncoding {
        color_space: native::JXL_COLOR_SPACE_RGB,
        white_point,
        white_point_xy: [0.0; 2],
        primaries,
        primaries_red_xy: [0.0; 2],
        primaries_green_xy: [0.0; 2],
        primaries_blue_xy: [0.0; 2],
        transfer_function: TRANSFERS.contains(&transfer).then_some(transfer)?,
        gamma: 0.0,
        rendering_intent: native::JXL_RENDERING_INTENT_RELATIVE,
    })
}

/// Whether a JPEG XL holds these code points.
pub(crate) fn holds(points: CodePoints) -> bool {
    encoding(points).is_some()
}

/// Reads the gain map out of the contents of its box.
fn read_gain_map(contents: &[u8], limits: &Limits) -> Result<GainMap, Error> {
    let failure = || malformed("its gain map");
    let mut bundle = MaybeUninit::uninit();
    // SAFETY: the contents are read within their length, and a null pointer asks
    // for no count of what was read.
    let is_read = unsafe {
        native::JxlGainMapReadBundle(
            bundle.as_mut_ptr(),
            contents.as_ptr(),
            contents.len(),
            ptr::null_mut(),
        )
    };
    if is_read == 0 {
        return Err(failure());
    }
    // SAFETY: on success the bundle is filled in.
    let bundle = unsafe { bundle.assume_init() };
    if bundle.jhgm_version != 0 {
        return Err(unsupported("a later version of gain map"));
    }

    // SAFETY: the bundle points into the contents.
    let metadata = unsafe {
        part(
            bundle.gain_map_metadata,
            bundle.gain_map_metadata_size.into(),
        )
    };
    gain_map::check(metadata, InputFormat::Jxl)?;
    // SAFETY: the bundle points into the contents.
    let profile = unsafe { part(bundle.alt_icc, bundle.alt_icc_size as usize) };
    // SAFETY: the bundle points into the contents.
    let codestream = unsafe { part(bundle.gain_map, bundle.gain_map_size as usize) };
    if !codestream.starts_with(&CODESTREAM) {
        return Err(failure());
    }

    let color = if !profile.is_empty() {
        ColorDescription::of_profile(Some(&decompressed(profile, limits)?))
    } else if bundle.has_color_encoding != 0 {
        let points = code_points(&bundle.color_encoding)
            .ok_or_else(|| unsupported("a color space of the HDR rendition without code points"))?;
        ColorDescription {
            code_points: Some(points),
            ..ColorDescription::default()
        }
    } else {
        ColorDescription::default()
    };
    let held = color.profile.as_ref().map_or(0, |profile| profile.len());
    let limits = Limits {
        decoded_bytes: limits.decoded_bytes.saturating_sub(held as u64),
        ..*limits
    };
    let (image, _) = decode_codestream(codestream, &limits)?;
    Ok(GainMap {
        image: Box::new(Raster { color, ..image }),
        metadata: Arc::from(metadata),
    })
}

/// # Safety
///
/// `start` points to `length` initialized bytes that outlive `'a`, unless
/// `length` is zero.
unsafe fn part<'a>(start: *const u8, length: usize) -> &'a [u8] {
    if length == 0 {
        return &[];
    }
    // SAFETY: by the contract of this function.
    unsafe { std::slice::from_raw_parts(start, length) }
}

/// Bytes libjxl allocated through [`allocate`].
struct Allocated<'a> {
    bytes: *mut u8,
    length: usize,
    budget: &'a Budget,
}

impl Allocated<'_> {
    fn as_slice(&self) -> &[u8] {
        // SAFETY: on success libjxl filled in this many bytes.
        unsafe { part(self.bytes, self.length) }
    }
}

impl Drop for Allocated<'_> {
    fn drop(&mut self) {
        let budget = ptr::from_ref(self.budget).cast_mut().cast();
        // SAFETY: the bytes are null or came from `allocate` with this budget,
        // and nothing refers to them after this.
        unsafe { release(budget, self.bytes.cast()) };
    }
}

fn decompressed(profile: &[u8], limits: &Limits) -> Result<Vec<u8>, Error> {
    let budget = Budget::new(limits.decoded_bytes);
    let manager = budget.memory_manager();
    let mut made = Allocated {
        bytes: ptr::null_mut(),
        length: 0,
        budget: &budget,
    };
    // SAFETY: the manager and the out-pointers outlive the call, and the profile
    // is read within its length.
    let is_made = unsafe {
        native::JxlICCProfileDecode(
            &raw const manager,
            profile.as_ptr(),
            profile.len(),
            &raw mut made.bytes,
            &raw mut made.length,
        )
    };
    // Held by libjxl and as a copy.
    if budget.is_exceeded.get() || !budget.take(made.length as u64) {
        return Err(Error::LimitExceeded {
            limit: Limit::DecodedBytes,
            maximum: limits.decoded_bytes,
        });
    }
    if is_made == 0 {
        return Err(malformed("the color profile of its gain map"));
    }
    Ok(made.as_slice().to_vec())
}

fn compressed(profile: &[u8]) -> Result<Vec<u8>, Error> {
    let budget = Budget::new(u64::MAX);
    let manager = budget.memory_manager();
    let mut made = Allocated {
        bytes: ptr::null_mut(),
        length: 0,
        budget: &budget,
    };
    // SAFETY: the manager and the out-pointers outlive the call, and the profile
    // is read within its length.
    let is_made = unsafe {
        native::JxlICCProfileEncode(
            &raw const manager,
            profile.as_ptr(),
            profile.len(),
            &raw mut made.bytes,
            &raw mut made.length,
        )
    };
    if is_made == 0 {
        return Err(Error::processing("libjxl refused the color profile"));
    }
    Ok(made.as_slice().to_vec())
}

struct Encoder(NonNull<native::JxlEncoder>);

impl Drop for Encoder {
    fn drop(&mut self) {
        // SAFETY: the encoder is live, and nothing uses it after this.
        unsafe { native::JxlEncoderDestroy(self.0.as_ptr()) };
    }
}

impl Encoder {
    fn new() -> Result<Self, Error> {
        // SAFETY: null asks for the allocator of the process.
        let encoder = unsafe { native::JxlEncoderCreate(ptr::null()) };
        NonNull::new(encoder)
            .map(Self)
            .ok_or_else(|| Error::processing("libjxl ran out of memory"))
    }

    fn as_ptr(&self) -> *mut native::JxlEncoder {
        self.0.as_ptr()
    }

    fn check(&self, status: native::JxlEncoderStatus) -> Result<(), Error> {
        if status == native::JXL_ENC_SUCCESS {
            return Ok(());
        }
        // SAFETY: the encoder is live.
        let error = unsafe { native::JxlEncoderGetError(self.as_ptr()) };
        Err(Error::processing(format!("libjxl failed: {error}")))
    }
}

/// Encodes an image at its depth, with its gain map when it has one. The highest
/// quality keeps every sample as it is.
pub(crate) fn encode(raster: &Raster, quality: Quality, limits: &Limits) -> Result<Vec<u8>, Error> {
    let bundle = match &raster.gain_map {
        Some(map) => Some(write_gain_map(map, quality, limits)?),
        None => None,
    };
    encode_image(raster, &raster.color, bundle.as_deref(), quality, limits)
}

fn encode_image(
    raster: &Raster,
    color: &ColorDescription,
    bundle: Option<&[u8]>,
    quality: Quality,
    limits: &Limits,
) -> Result<Vec<u8>, Error> {
    let encoder = Encoder::new()?;
    set_header(&encoder, raster, color, quality)?;
    if let Some(bundle) = bundle {
        // SAFETY: the encoder is live and has no input yet.
        encoder.check(unsafe { native::JxlEncoderUseBoxes(encoder.as_ptr()) })?;
        // SAFETY: the encoder is live, the type is four characters, and the
        // contents are copied.
        encoder.check(unsafe {
            native::JxlEncoderAddBox(
                encoder.as_ptr(),
                GAIN_MAP.as_ptr().cast(),
                bundle.as_ptr(),
                bundle.len(),
                0,
            )
        })?;
    }

    // SAFETY: the encoder is live, owns the settings, and null asks for the
    // default ones.
    let settings = unsafe { native::JxlEncoderFrameSettingsCreate(encoder.as_ptr(), ptr::null()) };
    if settings.is_null() {
        return Err(Error::processing("libjxl ran out of memory"));
    }
    let effort = native::JXL_ENC_FRAME_SETTING_EFFORT;
    // SAFETY: the settings are live.
    encoder.check(unsafe { native::JxlEncoderFrameSettingsSetOption(settings, effort, EFFORT) })?;
    if quality.is_lossless() {
        // SAFETY: the settings are live.
        encoder.check(unsafe { native::JxlEncoderSetFrameLossless(settings, 1) })?;
    } else {
        // SAFETY: takes a number.
        let distance = unsafe { native::JxlEncoderDistanceFromQuality(quality.get().into()) };
        // SAFETY: the settings are live.
        encoder.check(unsafe { native::JxlEncoderSetFrameDistance(settings, distance) })?;
    }

    let (pixels, bytes): (*const c_void, usize) = match &raster.samples {
        Samples::U8(samples) => (samples.as_ptr().cast(), samples.len()),
        Samples::U16(samples) => (samples.as_ptr().cast(), samples.len() * 2),
    };
    let format = pixel_format(raster.channels, matches!(raster.samples, Samples::U16(_)));
    // SAFETY: the settings are live, and the pixels are read within their length
    // and copied.
    encoder.check(unsafe {
        native::JxlEncoderAddImageFrame(settings, &raw const format, pixels, bytes)
    })?;
    // SAFETY: the encoder is live.
    unsafe { native::JxlEncoderCloseInput(encoder.as_ptr()) };
    output(&encoder, limits)
}

fn set_header(
    encoder: &Encoder,
    raster: &Raster,
    color: &ColorDescription,
    quality: Quality,
) -> Result<(), Error> {
    let mut info = MaybeUninit::uninit();
    // SAFETY: the out-pointer outlives the call.
    unsafe { native::JxlEncoderInitBasicInfo(info.as_mut_ptr()) };
    // SAFETY: the call before filled it in.
    let mut info: native::JxlBasicInfo = unsafe { info.assume_init() };
    info.xsize = raster.width;
    info.ysize = raster.height;
    info.bits_per_sample = raster.depth.into();
    info.num_color_channels = 3;
    if raster.channels == Channels::Rgba {
        info.num_extra_channels = 1;
        info.alpha_bits = raster.depth.into();
    }
    // The other color space libjxl encodes in is made for losing what is not
    // seen.
    info.uses_original_profile = c_int::from(quality.is_lossless());
    if let Some(range) = color.luminance.range {
        info.intensity_target = range.maximum;
        info.min_nits = range.minimum;
        info.linear_below = range.linear_below;
        info.relative_to_max_display = c_int::from(range.is_relative);
    }
    // SAFETY: the encoder is live, and copies the header.
    encoder.check(unsafe { native::JxlEncoderSetBasicInfo(encoder.as_ptr(), &raw const info) })?;

    if let (None, Some(profile)) = (color.code_points, color.profile.as_deref()) {
        // SAFETY: the encoder is live, and the profile is copied, within the
        // length given.
        return encoder.check(unsafe {
            native::JxlEncoderSetICCProfile(encoder.as_ptr(), profile.as_ptr(), profile.len())
        });
    }
    let encoding = encoding_of(color)?;
    // SAFETY: the encoder is live, and copies the encoding.
    encoder
        .check(unsafe { native::JxlEncoderSetColorEncoding(encoder.as_ptr(), &raw const encoding) })
}

/// The encoding of a color space that is described by code points, or by
/// nothing.
fn encoding_of(color: &ColorDescription) -> Result<native::JxlColorEncoding, Error> {
    const SRGB: CodePoints = CodePoints {
        primaries: 1,
        transfer: 13,
        matrix: 0,
        is_full_range: true,
    };
    encoding(color.code_points.unwrap_or(SRGB))
        .ok_or_else(|| Error::processing("JPEG XL has no such color space"))
}

fn output(encoder: &Encoder, limits: &Limits) -> Result<Vec<u8>, Error> {
    let mut sink = Sink::new(limits, 0);
    let mut chunk = vec![0; 64 << 10];
    loop {
        let mut next = chunk.as_mut_ptr();
        let mut left = chunk.len();
        // SAFETY: the encoder is live, and writes at most the rest of the chunk.
        let status = unsafe {
            native::JxlEncoderProcessOutput(encoder.as_ptr(), &raw mut next, &raw mut left)
        };
        let is_partial = status == native::JXL_ENC_NEED_MORE_OUTPUT;
        if !is_partial {
            encoder.check(status)?;
        }
        if !sink.write(&chunk[..chunk.len() - left]) || !is_partial {
            return sink.finish(None);
        }
    }
}

/// The contents of the box of a gain map.
fn write_gain_map(map: &GainMap, quality: Quality, limits: &Limits) -> Result<Vec<u8>, Error> {
    let image = &map.image;
    // The box holds the color space of the HDR rendition, which is not one the
    // samples of the map are in.
    let samples_only = ColorDescription::default();
    let codestream = encode_image(image, &samples_only, None, quality, limits)?;

    let profile = match (image.color.code_points, image.color.profile.as_deref()) {
        (None, Some(profile)) => compressed(profile)?,
        _ => Vec::new(),
    };
    let too_long = |_| Error::processing("the gain map is too long");
    let bundle = native::JxlGainMapBundle {
        jhgm_version: 0,
        gain_map_metadata_size: u16::try_from(map.metadata.len()).map_err(too_long)?,
        gain_map_metadata: map.metadata.as_ptr(),
        has_color_encoding: c_int::from(image.color.code_points.is_some()),
        color_encoding: encoding_of(&image.color)?,
        alt_icc_size: u32::try_from(profile.len()).map_err(too_long)?,
        alt_icc: profile.as_ptr(),
        gain_map_size: u32::try_from(codestream.len()).map_err(too_long)?,
        gain_map: codestream.as_ptr(),
    };
    let failure = || Error::processing("libjxl refused the gain map");
    let mut size = 0;
    // SAFETY: what the bundle points to is live, and so is the out-pointer.
    if unsafe { native::JxlGainMapGetBundleSize(&raw const bundle, &raw mut size) } == 0 {
        return Err(failure());
    }
    let mut contents = vec![0; size];
    // SAFETY: what the bundle points to is live, the buffer is as long as
    // stated, and a null pointer asks for no count of what was written.
    let is_written = unsafe {
        native::JxlGainMapWriteBundle(
            &raw const bundle,
            contents.as_mut_ptr(),
            contents.len(),
            ptr::null_mut(),
        )
    };
    if is_written == 0 {
        return Err(failure());
    }
    Ok(contents)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_gain_map_shares_the_limit_with_its_color_profile() {
        const LENGTH: u32 = 1 << 20;
        // libjxl refuses a profile that grows too much when it is decompressed.
        let noise = (0..LENGTH).map(|at| (at.wrapping_mul(2_654_435_761) >> 24).to_le_bytes()[0]);
        let mut profile: Vec<u8> = noise.collect();
        // A header and an empty table of tags.
        profile[..132].fill(0);
        profile[..4].copy_from_slice(&LENGTH.to_be_bytes());
        profile[16..20].copy_from_slice(b"RGB ");
        profile[36..40].copy_from_slice(b"acsp");
        let color = ColorDescription::of_profile(Some(&profile));
        assert!(color.profile.is_some());

        // The least that takes a gain map without a profile.
        let samples = 700 * 700 * 3;
        let image = Raster::new(700, 700, Channels::Rgb, Samples::U8(vec![128; samples]));
        let quality = Quality::new(100).expect("a quality");
        let read = |color: ColorDescription, decoded_bytes| {
            let image = Raster {
                color,
                ..image.clone()
            };
            let map = GainMap {
                image: Box::new(image),
                metadata: [0; 61].as_slice().into(),
            };
            let bundle = write_gain_map(&map, quality, &Limits::default()).expect("a gain map");
            let limits = Limits {
                decoded_bytes,
                ..Limits::default()
            };
            read_gain_map(&bundle, &limits)
        };
        let step = 1 << 20;
        let least = (1..64).find(|steps| read(ColorDescription::default(), steps * step).is_ok());
        let least = least.expect("a limit that suffices") * step;
        // So that it is not decompressing the profile that decides.
        assert!(least > u64::from(LENGTH) * 4, "{least} is too little");

        let refused = read(color.clone(), least + u64::from(LENGTH) - step);
        assert!(
            matches!(
                refused,
                Err(Error::LimitExceeded {
                    limit: Limit::DecodedBytes,
                    ..
                })
            ),
            "{refused:?}"
        );
        let taken = read(color, least + u64::from(LENGTH)).expect("a gain map");
        assert_eq!(taken.image.color.profile.as_deref(), Some(&*profile));
    }
}
