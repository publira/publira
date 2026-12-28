//! HEIC and AVIF decoding through libheif, with the libde265 and the libaom
//! built into it, and what both directions share.
#![allow(unsafe_code)]

use std::ffi::{CStr, c_char, c_int};
use std::marker::PhantomData;
use std::ptr::{self, NonNull};
use std::slice;
use std::sync::OnceLock;

use publira_image_native_sys as native;

use crate::color::{CodePoints, ColorDescription, ContentLight, Luminance, MasteringDisplay};
use crate::raster::{Channels, Raster, Samples, widened};
use crate::{Error, InputFormat, Limit, Limits, gain_map};

/// Owns a libheif object and releases it with the function it is paired with.
pub(crate) struct Owned<T> {
    object: NonNull<T>,
    release: unsafe extern "C" fn(*mut T),
}

impl<T> Owned<T> {
    /// # Safety
    ///
    /// `object` is null, or owned by the caller and released by `release`.
    pub(crate) unsafe fn new(
        object: *mut T,
        release: unsafe extern "C" fn(*mut T),
    ) -> Result<Self, Error> {
        NonNull::new(object)
            .map(|object| Self { object, release })
            .ok_or_else(|| Error::processing("libheif ran out of memory"))
    }

    pub(crate) fn as_ptr(&self) -> *mut T {
        self.object.as_ptr()
    }
}

impl<T> Drop for Owned<T> {
    fn drop(&mut self) {
        // SAFETY: by the contract of `new`, and nothing releases it before.
        unsafe { (self.release)(self.object.as_ptr()) }
    }
}

/// What libheif says of a failure.
fn message(error: native::heif_error) -> String {
    if error.message.is_null() {
        return "libheif failed".to_owned();
    }
    // SAFETY: the message is a string libheif keeps at least until the next
    // call, and is copied here.
    let message = unsafe { CStr::from_ptr(error.message) }.to_string_lossy();
    format!("libheif failed: {message}")
}

pub(crate) fn check(error: native::heif_error) -> Result<(), Error> {
    if error.code == native::heif_error_Ok {
        return Ok(());
    }
    Err(Error::processing(message(error)))
}

/// Registers libheif's built-in codecs, once and for the whole process, so
/// that no conversion pays for it or tears it down under another.
pub(crate) fn initialize() -> Result<(), Error> {
    static INITIALIZED: OnceLock<Result<(), Error>> = OnceLock::new();
    INITIALIZED
        .get_or_init(|| {
            // SAFETY: null asks for the default parameters.
            check(unsafe { native::heif_init(ptr::null_mut()) })
        })
        .clone()
}

pub(crate) fn context() -> Result<Owned<native::heif_context>, Error> {
    // SAFETY: takes nothing, and returns null on failure.
    let context = unsafe { native::heif_context_alloc() };
    // SAFETY: a new context is the caller's, released by heif_context_free.
    unsafe { Owned::new(context, native::heif_context_free) }
}

/// `heif_image_release` takes a const pointer.
pub(crate) unsafe extern "C" fn release_image(image: *mut native::heif_image) {
    // SAFETY: by the contract of `Owned::new`.
    unsafe { native::heif_image_release(image) }
}

/// `heif_image_handle_release` takes a const pointer.
unsafe extern "C" fn release_handle(handle: *mut native::heif_image_handle) {
    // SAFETY: by the contract of `Owned::new`.
    unsafe { native::heif_image_handle_release(handle) }
}

type Handle = Owned<native::heif_image_handle>;

/// The one decoder a format is read with.
fn decoder(format: InputFormat) -> &'static CStr {
    if format == InputFormat::Heic {
        c"libde265"
    } else {
        c"aom"
    }
}

/// Fails unless HEVC and AV1 are each read by the one decoder this module names,
/// AV1 is written by libaom, and nothing writes HEVC.
pub(crate) fn verify() -> Result<(), Error> {
    initialize()?;
    let [hevc, av1] = [
        (native::heif_compression_HEVC, InputFormat::Heic),
        (native::heif_compression_AV1, InputFormat::Avif),
    ];
    for (compression, format) in [hevc, av1] {
        let mut found = [ptr::null(); 4];
        // SAFETY: the array holds as many descriptors as the count says.
        let count = unsafe {
            native::heif_get_decoder_descriptors(
                compression,
                found.as_mut_ptr(),
                found.len() as c_int,
            )
        };
        let names = names(&found, count, native::heif_decoder_descriptor_get_id_name);
        if names != [decoder(format)] {
            return Err(Error::processing(format!(
                "libheif reads {} with {names:?}",
                format.content_type()
            )));
        }
    }
    for (compression, expected) in [(hevc.0, &[][..]), (av1.0, &[c"aom"])] {
        let mut found = [ptr::null(); 4];
        // SAFETY: null asks for an encoder of any name, and the array holds as
        // many descriptors as the count says.
        let count = unsafe {
            native::heif_get_encoder_descriptors(
                compression,
                ptr::null(),
                found.as_mut_ptr(),
                found.len() as c_int,
            )
        };
        let names = names(&found, count, native::heif_encoder_descriptor_get_id_name);
        if names != expected {
            return Err(Error::processing(format!(
                "libheif encodes with {names:?}, not {expected:?}"
            )));
        }
    }
    // SAFETY: takes nothing, and returns a constant.
    let av1 = unsafe { native::aom::aom_codec_av1_cx() };
    // SAFETY: the constant is live as long as the process.
    let abilities = unsafe { native::aom::aom_codec_get_caps(av1) };
    if abilities & native::aom::AOM_CODEC_CAP_HIGHBITDEPTH as native::aom::aom_codec_caps_t == 0 {
        return Err(Error::processing("libaom holds no more than 8 bits"));
    }
    Ok(())
}

fn names<T>(
    found: &[*const T],
    count: c_int,
    name: unsafe extern "C" fn(*const T) -> *const c_char,
) -> Vec<&'static CStr> {
    let count = usize::try_from(count).unwrap_or_default();
    let found = found.iter().take(count);
    found
        .map(|descriptor| {
            // SAFETY: libheif filled in the descriptor, which lives as long as
            // its plugin.
            let name = unsafe { name(*descriptor) };
            // SAFETY: the name is a constant of a plugin that is built in.
            unsafe { CStr::from_ptr(name) }
        })
        .collect()
}

/// What libheif says of reading a file, as the refusal of the image in it.
fn read(error: native::heif_error, format: InputFormat, limits: &Limits) -> Result<(), Error> {
    match (error.code, error.subcode) {
        (native::heif_error_Ok, _) => Ok(()),
        (
            native::heif_error_Memory_allocation_error,
            native::heif_suberror_Security_limit_exceeded,
        ) => Err(Error::LimitExceeded {
            limit: Limit::DecodedBytes,
            maximum: limits.decoded_bytes,
        }),
        (native::heif_error_Memory_allocation_error, _) => Err(Error::processing(message(error))),
        (native::heif_error_Unsupported_feature | native::heif_error_Unsupported_filetype, _) => {
            Err(Error::UnsupportedFeature {
                format,
                feature: "a coding libheif is built without",
            })
        }
        _ => Err(Error::malformed(format, message(error))),
    }
}

/// The primary image of a file, none of whose pixels are decoded.
struct Opened<'a> {
    /// Released before the context, whose image it is.
    handle: Handle,
    context: Owned<native::heif_context>,
    stored: Stored,
    /// The context reads it as long as it lives.
    _bytes: PhantomData<&'a [u8]>,
}

fn open<'a>(bytes: &'a [u8], format: InputFormat, limits: &Limits) -> Result<Opened<'a>, Error> {
    initialize()?;
    let decoded = |error| read(error, format, limits);
    let context = context()?;
    bound(&context, limits);
    // SAFETY: the context is live, null asks for the default options, and the
    // input is read within its length and outlives the context.
    decoded(unsafe {
        native::heif_context_read_from_memory_without_copy(
            context.as_ptr(),
            bytes.as_ptr().cast(),
            bytes.len(),
            ptr::null(),
        )
    })?;
    // SAFETY: the context is live.
    if unsafe { native::heif_context_has_sequence(context.as_ptr()) } != 0 {
        return Err(Error::Animated { format });
    }

    let mut handle = ptr::null_mut();
    // SAFETY: the context is live, and the out-pointer outlives the call.
    decoded(unsafe {
        native::heif_context_get_primary_image_handle(context.as_ptr(), &raw mut handle)
    })?;
    // SAFETY: on success the handle is the caller's, released by
    // heif_image_handle_release.
    let handle: Handle = unsafe { Owned::new(handle, release_handle) }?;
    refuse_what_is_not_read(&context, &handle, format)?;

    let stored = Stored::of(&handle, format)?;
    limits.check_size(stored.width, stored.height)?;
    Ok(Opened {
        handle,
        context,
        stored,
        _bytes: PhantomData,
    })
}

/// The upright size of the primary image, read without decoding its pixels.
pub(crate) fn size(
    bytes: &[u8],
    format: InputFormat,
    limits: &Limits,
) -> Result<(u32, u32), Error> {
    let Opened { stored, .. } = open(bytes, format, limits)?;
    Ok((stored.width, stored.height))
}

/// Decodes the primary image of a HEIC or an AVIF, upright: its orientation is a
/// property of it that libheif applies.
pub(crate) fn decode(bytes: &[u8], format: InputFormat, limits: &Limits) -> Result<Raster, Error> {
    let decoded = |error| read(error, format, limits);
    let Opened {
        handle,
        context,
        stored,
        ..
    } = &open(bytes, format, limits)?;
    let samples = u64::from(stored.width) * u64::from(stored.height);
    let samples = samples * stored.channels.count() as u64;
    // libheif's own pixels, and the copy of them this returns.
    let sample_bytes = if stored.depth > 8 { 2 } else { 1 };
    let pixels = samples * sample_bytes;
    // libheif's own profile, the one read from it, and the copy the image keeps.
    let profile = profile_size(handle) as u64 * 3;
    limits.check(Limit::DecodedBytes, pixels * 2 + profile)?;

    let (width, height, samples) = {
        let rgb = (native::heif_colorspace_RGB, stored.chroma());
        let image = decode_image(handle, rgb, format, &decoded)?;
        samples_of(&image, stored, format)?
    };
    limits.check_size(width, height)?;

    let mut color = color_description(handle);
    if color.profile.is_none() && color.code_points.is_none() {
        // The container leaves the color space to the coded image, whose code
        // points libheif drops when it converts the samples to RGB. It is decoded
        // beside the pixels this holds already.
        let left = Limits {
            decoded_bytes: limits.decoded_bytes - pixels,
            ..*limits
        };
        bound(context, &left);
        let as_coded = (
            native::heif_colorspace_undefined,
            native::heif_chroma_undefined,
        );
        let image = decode_image(handle, as_coded, format, &decoded)?;
        color.code_points = code_points(|points| {
            // SAFETY: the image is live, and the caller passes an out-pointer.
            unsafe { native::heif_image_get_nclx_color_profile(image.as_ptr(), points) }
        });
    }
    Ok(Raster {
        depth: stored.depth,
        color,
        ..Raster::new(width, height, stored.channels, samples)
    })
}

/// Has libheif hold to the limits, and decode the tiles of an image one after
/// the other on this thread.
fn bound(context: &Owned<native::heif_context>, limits: &Limits) {
    // SAFETY: the context is live, and its limits are its own to change.
    let bounds = unsafe { native::heif_context_get_security_limits(context.as_ptr()) };
    // SAFETY: the limits live as long as the context, and nothing else refers to
    // them.
    if let Some(bounds) = unsafe { bounds.as_mut() } {
        bounds.max_image_size_pixels = limits.pixels;
        bounds.max_memory_block_size = limits.decoded_bytes;
        bounds.max_total_memory = limits.decoded_bytes;
    }
    // SAFETY: the context is live.
    unsafe { native::heif_context_set_max_decoding_threads(context.as_ptr(), 0) };
}

/// libheif drops a gain map without a word, and hands over premultiplied samples
/// as if they were not.
fn refuse_what_is_not_read(
    context: &Owned<native::heif_context>,
    handle: &Handle,
    format: InputFormat,
) -> Result<(), Error> {
    const TONE_MAPPED: u32 = u32::from_be_bytes(*b"tmap");
    let unsupported = |feature| Err(Error::UnsupportedFeature { format, feature });

    // SAFETY: the context is live.
    let count = unsafe { native::heif_context_get_number_of_items(context.as_ptr()) };
    let mut items = vec![0; usize::try_from(count).unwrap_or_default()];
    // SAFETY: the context is live, and the array holds `count` items.
    unsafe {
        native::heif_context_get_list_of_item_IDs(context.as_ptr(), items.as_mut_ptr(), count)
    };
    let mut types = items.iter().map(|item| {
        // SAFETY: the context is live, and takes any number for an item.
        unsafe { native::heif_item_get_item_type(context.as_ptr(), *item) }
    });
    if types.any(|kind| kind == TONE_MAPPED) || has_apple_gain_map(handle) {
        return unsupported("a gain map");
    }
    // SAFETY: the handle is live.
    if unsafe { native::heif_image_handle_is_premultiplied_alpha(handle.as_ptr()) } != 0 {
        return unsupported("premultiplied transparency");
    }
    Ok(())
}

fn has_apple_gain_map(handle: &Handle) -> bool {
    // SAFETY: the handle is live, and no filter leaves an auxiliary image out.
    let count =
        unsafe { native::heif_image_handle_get_number_of_auxiliary_images(handle.as_ptr(), 0) };
    let mut auxiliary = vec![0; usize::try_from(count).unwrap_or_default()];
    // SAFETY: the handle is live, and the array holds `count` items.
    unsafe {
        native::heif_image_handle_get_list_of_auxiliary_image_IDs(
            handle.as_ptr(),
            0,
            auxiliary.as_mut_ptr(),
            count,
        )
    };
    auxiliary.into_iter().any(|item| {
        let mut image = ptr::null_mut();
        // SAFETY: the handle is live, and the out-pointer outlives the call.
        let error = unsafe {
            native::heif_image_handle_get_auxiliary_image_handle(
                handle.as_ptr(),
                item,
                &raw mut image,
            )
        };
        if error.code != native::heif_error_Ok {
            return false;
        }
        // SAFETY: on success the handle is the caller's, released by
        // heif_image_handle_release.
        let Ok(image) = (unsafe { Owned::new(image, release_handle) }) else {
            return false;
        };
        let mut kind = ptr::null();
        // SAFETY: the handle is live, and the out-pointer outlives the call.
        let error =
            unsafe { native::heif_image_handle_get_auxiliary_type(image.as_ptr(), &raw mut kind) };
        if error.code != native::heif_error_Ok || kind.is_null() {
            return false;
        }
        // SAFETY: on success the type is a string of the caller's.
        let is_gain_map = unsafe { CStr::from_ptr(kind) }.to_bytes() == gain_map::APPLE.as_bytes();
        // SAFETY: the type came from this handle, and is not read again.
        unsafe { native::heif_image_handle_release_auxiliary_type(image.as_ptr(), &raw mut kind) };
        is_gain_map
    })
}

/// An image as its container describes it.
struct Stored {
    width: u32,
    height: u32,
    depth: u8,
    channels: Channels,
}

impl Stored {
    fn of(handle: &Handle, format: InputFormat) -> Result<Self, Error> {
        // SAFETY: the handle is live.
        let width = unsafe { native::heif_image_handle_get_width(handle.as_ptr()) };
        // SAFETY: the handle is live.
        let height = unsafe { native::heif_image_handle_get_height(handle.as_ptr()) };
        // SAFETY: the handle is live.
        let bits = unsafe { native::heif_image_handle_get_luma_bits_per_pixel(handle.as_ptr()) };
        // SAFETY: the handle is live.
        let has_alpha = unsafe { native::heif_image_handle_has_alpha_channel(handle.as_ptr()) };

        let side = |side: c_int| u32::try_from(side).ok().filter(|side| *side > 0);
        let depth = u8::try_from(bits)
            .ok()
            .filter(|bits| (1..=16).contains(bits));
        let (Some(width), Some(height), Some(depth)) = (side(width), side(height), depth) else {
            return Err(Error::malformed(format, "it does not state its size"));
        };
        Ok(Self {
            width,
            height,
            depth: depth.max(8),
            channels: if has_alpha == 0 {
                Channels::Rgb
            } else {
                Channels::Rgba
            },
        })
    }

    fn chroma(&self) -> native::heif_chroma {
        match (self.channels, self.depth > 8) {
            (Channels::Rgb, false) => native::heif_chroma_interleaved_RGB,
            (Channels::Rgba, false) => native::heif_chroma_interleaved_RGBA,
            (Channels::Rgb, true) => native::heif_chroma_interleaved_RRGGBB_LE,
            (Channels::Rgba, true) => native::heif_chroma_interleaved_RRGGBBAA_LE,
        }
    }
}

/// Decodes the image in its own color space.
fn decode_image(
    handle: &Handle,
    (colorspace, chroma): (native::heif_colorspace, native::heif_chroma),
    format: InputFormat,
    decoded: &impl Fn(native::heif_error) -> Result<(), Error>,
) -> Result<Owned<native::heif_image>, Error> {
    // SAFETY: takes nothing, and returns null on failure.
    let options = unsafe { native::heif_decoding_options_alloc() };
    // SAFETY: new options are the caller's, released by
    // heif_decoding_options_free.
    let options = unsafe { Owned::new(options, native::heif_decoding_options_free) }?;
    // SAFETY: the options are live, and nothing else refers to them.
    let choices = unsafe { &mut *options.as_ptr() };
    choices.strict_decoding = 1;
    choices.decoder_id = decoder(format).as_ptr();
    choices.num_codec_threads = 1;
    choices.output_image_nclx_profile_passthrough = 1;

    let mut image = ptr::null_mut();
    // SAFETY: the handle and the options are live, and the out-pointer outlives
    // the call.
    decoded(unsafe {
        native::heif_decode_image(
            handle.as_ptr(),
            &raw mut image,
            colorspace,
            chroma,
            options.as_ptr(),
        )
    })?;
    // SAFETY: on success the image is the caller's, released by
    // heif_image_release.
    unsafe { Owned::new(image, release_image) }
}

/// Copies the samples out of an image, those of more than 8 bits scaled to 16.
fn samples_of(
    image: &Owned<native::heif_image>,
    stored: &Stored,
    format: InputFormat,
) -> Result<(u32, u32, Samples), Error> {
    const CHANNEL: native::heif_channel = native::heif_channel_interleaved;
    // SAFETY: the image is live.
    let width = unsafe { native::heif_image_get_width(image.as_ptr(), CHANNEL) };
    // SAFETY: the image is live.
    let height = unsafe { native::heif_image_get_height(image.as_ptr(), CHANNEL) };
    // SAFETY: the image is live.
    let bits = unsafe { native::heif_image_get_bits_per_pixel_range(image.as_ptr(), CHANNEL) };
    let mut stride = 0;
    // SAFETY: the image is live, and the out-pointer outlives the call.
    let plane =
        unsafe { native::heif_image_get_plane_readonly2(image.as_ptr(), CHANNEL, &raw mut stride) };

    let (Ok(width), Ok(height)) = (u32::try_from(width), u32::try_from(height)) else {
        return Err(Error::malformed(format, "it holds no pixels"));
    };
    let sample_bytes = if stored.depth > 8 { 2 } else { 1 };
    let row = width as usize * stored.channels.count() * sample_bytes;
    if plane.is_null() || row == 0 || height == 0 || stride < row {
        return Err(Error::malformed(format, "it holds no pixels"));
    }
    if bits != c_int::from(stored.depth) {
        return Err(Error::malformed(format, "its depth is not what it states"));
    }
    // SAFETY: the plane holds `height` rows, `stride` bytes apart, the last of
    // which is only as long as its pixels.
    let plane = unsafe { slice::from_raw_parts(plane, stride * (height as usize - 1) + row) };
    let rows = plane.chunks(stride).map(|line| &line[..row]);
    let samples = if stored.depth > 8 {
        let mut samples = Vec::with_capacity(row / 2 * height as usize);
        for line in rows {
            let (line, _) = line.as_chunks::<2>();
            let line = line.iter().map(|sample| u16::from_le_bytes(*sample));
            samples.extend(line.map(|sample| widened(sample, stored.depth)));
        }
        Samples::U16(samples)
    } else {
        let mut samples = Vec::with_capacity(row * height as usize);
        rows.for_each(|line| samples.extend_from_slice(line));
        Samples::U8(samples)
    };
    Ok((width, height, samples))
}

fn profile_size(handle: &Handle) -> usize {
    // SAFETY: the handle is live.
    unsafe { native::heif_image_handle_get_raw_color_profile_size(handle.as_ptr()) }
}

fn color_description(handle: &Handle) -> ColorDescription {
    let size = profile_size(handle);
    let mut profile = vec![0; size];
    let has_profile = size > 0 && {
        // SAFETY: the handle is live, and the buffer holds the whole profile.
        let error = unsafe {
            native::heif_image_handle_get_raw_color_profile(
                handle.as_ptr(),
                profile.as_mut_ptr().cast(),
            )
        };
        error.code == native::heif_error_Ok
    };
    let color = ColorDescription::of_profile(has_profile.then_some(profile.as_slice()));
    let points = code_points(|points| {
        // SAFETY: the handle is live, and the caller passes an out-pointer.
        unsafe { native::heif_image_handle_get_nclx_color_profile(handle.as_ptr(), points) }
    });
    ColorDescription {
        // The profile is what the samples are read by when there is one, but
        // none stands for a transfer function of HDR as readers know it.
        code_points: points.filter(|points| !has_profile || points.are_hdr()),
        luminance: Luminance {
            content: content_light(handle),
            mastering: mastering_display(handle),
            range: None,
        },
        ..color
    }
}

/// Reads the code points that `get` has libheif allocate.
fn code_points(
    get: impl Fn(*mut *mut native::heif_color_profile_nclx) -> native::heif_error,
) -> Option<CodePoints> {
    let mut points = ptr::null_mut();
    let error = get(&raw mut points);
    if error.code != native::heif_error_Ok {
        return None;
    }
    // SAFETY: on success the profile is the caller's, released by
    // heif_nclx_color_profile_free.
    let points = unsafe { Owned::new(points, native::heif_nclx_color_profile_free) }.ok()?;
    // SAFETY: the profile is live.
    let points = unsafe { &*points.as_ptr() };
    CodePoints::of_rgb(
        u8::try_from(points.color_primaries).ok()?,
        u8::try_from(points.transfer_characteristics).ok()?,
    )
}

/// What a light level of 1 cd/m² is in [`ContentLight`].
pub(crate) const CANDELA: u32 = 10_000;

fn content_light(handle: &Handle) -> Option<ContentLight> {
    let mut light = native::heif_content_light_level {
        max_content_light_level: 0,
        max_pic_average_light_level: 0,
    };
    // SAFETY: the handle is live, and the out-pointer outlives the call.
    let is_known = unsafe {
        native::heif_image_handle_get_content_light_level(handle.as_ptr(), &raw mut light)
    };
    (is_known != 0).then(|| ContentLight {
        maximum: u32::from(light.max_content_light_level) * CANDELA,
        average: u32::from(light.max_pic_average_light_level) * CANDELA,
    })
}

fn mastering_display(handle: &Handle) -> Option<MasteringDisplay> {
    let mut display = native::heif_mastering_display_colour_volume {
        display_primaries_x: [0; 3],
        display_primaries_y: [0; 3],
        white_point_x: 0,
        white_point_y: 0,
        max_display_mastering_luminance: 0,
        min_display_mastering_luminance: 0,
    };
    // SAFETY: the handle is live, and the out-pointer outlives the call.
    let is_known = unsafe {
        native::heif_image_handle_get_mastering_display_colour_volume(
            handle.as_ptr(),
            &raw mut display,
        )
    };
    let (x, y) = (display.display_primaries_x, display.display_primaries_y);
    // In the order of HEVC: green, blue, red.
    (is_known != 0).then_some(MasteringDisplay {
        red: [x[2], y[2]],
        green: [x[0], y[0]],
        blue: [x[1], y[1]],
        white: [display.white_point_x, display.white_point_y],
        maximum: display.max_display_mastering_luminance,
        minimum: display.min_display_mastering_luminance,
    })
}
