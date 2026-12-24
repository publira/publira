//! Reads back what was encoded, with the codecs' own decoders.
#![allow(unsafe_code)]

use std::fs;
use std::path::PathBuf;
use std::ptr;
use std::slice;

use libwebp_sys as webp;
use publira_image_native_sys as native;

pub struct Pixels {
    pub width: usize,
    pub height: usize,
    /// RGBA, 8 bits a channel.
    pub rgba: Vec<[u8; 4]>,
    pub profile: Option<Vec<u8>>,
}

impl Pixels {
    /// The mean difference of a channel from `other`, as both look on white.
    pub fn difference(&self, other: &Self) -> f64 {
        let on_white = |[red, green, blue, alpha]: [u8; 4]| {
            let alpha = f64::from(alpha) / 255.0;
            [red, green, blue].map(|value| f64::from(value) * alpha + 255.0 * (1.0 - alpha))
        };
        let total: f64 = self
            .rgba
            .iter()
            .zip(&other.rgba)
            .flat_map(|(ours, theirs)| {
                let (ours, theirs) = (on_white(*ours), on_white(*theirs));
                (0..3).map(move |channel| (ours[channel] - theirs[channel]).abs())
            })
            .sum();
        #[expect(clippy::cast_precision_loss, reason = "a few hundred thousand samples")]
        let samples = (self.rgba.len() * 3) as f64;
        total / samples
    }
}

pub fn fixture(path: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures")
        .join(path);
    fs::read(&path).unwrap_or_else(|error| panic!("read {}: {error}", path.display()))
}

pub fn decode(content_type: &str, bytes: &[u8]) -> Pixels {
    match content_type {
        "image/webp" => decode_webp(bytes),
        "image/avif" => decode_avif(bytes),
        other => panic!("no decoder for {other}"),
    }
}

fn decode_webp(bytes: &[u8]) -> Pixels {
    let (mut width, mut height) = (0, 0);
    // SAFETY: the input is read within its length, and both out-pointers
    // outlive the call.
    let pixels = unsafe {
        webp::WebPDecodeRGBA(bytes.as_ptr(), bytes.len(), &raw mut width, &raw mut height)
    };
    assert!(!pixels.is_null(), "libwebp cannot read the image");
    let (width, height) = (
        width.cast_unsigned() as usize,
        height.cast_unsigned() as usize,
    );
    // SAFETY: libwebp returned this many RGBA pixels.
    let rgba = unsafe { slice::from_raw_parts(pixels, width * height * 4) }
        .as_chunks::<4>()
        .0
        .to_vec();
    // SAFETY: the pixels are libwebp's own, handed over to be freed.
    unsafe { webp::WebPFree(pixels.cast()) };
    Pixels {
        width,
        height,
        rgba,
        profile: webp_chunk(bytes, b"ICCP"),
    }
}

/// The first chunk named `name` in a RIFF container.
fn webp_chunk(bytes: &[u8], name: &[u8; 4]) -> Option<Vec<u8>> {
    let mut rest = &bytes[12..];
    while let Some((header, body)) = rest.split_at_checked(8) {
        let length = u32::from_le_bytes(header[4..].try_into().expect("four bytes")) as usize;
        if &header[..4] == name {
            return Some(body[..length].to_vec());
        }
        rest = body.get(length.next_multiple_of(2)..)?;
    }
    None
}

fn check(error: native::heif_error) {
    assert_eq!(error.code, native::heif_error_Ok, "libheif failed");
}

fn decode_avif(bytes: &[u8]) -> Pixels {
    // SAFETY: takes nothing.
    let context = unsafe { native::heif_context_alloc() };
    // SAFETY: the context is live, and the input is copied.
    check(unsafe {
        native::heif_context_read_from_memory(
            context,
            bytes.as_ptr().cast(),
            bytes.len(),
            ptr::null(),
        )
    });
    let mut handle = ptr::null_mut();
    // SAFETY: the context is live, and the out-pointer outlives the call.
    check(unsafe { native::heif_context_get_primary_image_handle(context, &raw mut handle) });
    let mut image = ptr::null_mut();
    // SAFETY: the handle is live, the out-pointer outlives the call, and null
    // asks for the default options.
    check(unsafe {
        native::heif_decode_image(
            handle,
            &raw mut image,
            native::heif_colorspace_RGB,
            native::heif_chroma_interleaved_RGBA,
            ptr::null(),
        )
    });

    // SAFETY: the image is live.
    let width = unsafe { native::heif_image_get_primary_width(image) };
    // SAFETY: the image is live.
    let height = unsafe { native::heif_image_get_primary_height(image) };
    let (width, height) = (
        width.cast_unsigned() as usize,
        height.cast_unsigned() as usize,
    );
    let mut stride = 0;
    // SAFETY: the image is live, and the out-pointer outlives the call.
    let plane = unsafe {
        native::heif_image_get_plane_readonly2(
            image,
            native::heif_channel_interleaved,
            &raw mut stride,
        )
    };
    assert!(!plane.is_null(), "libheif returned no plane");
    // SAFETY: the plane holds `height` rows of `stride` bytes.
    let plane = unsafe { slice::from_raw_parts(plane, stride * height) };
    let rgba = plane
        .chunks_exact(stride)
        .flat_map(|row| row[..width * 4].as_chunks::<4>().0)
        .copied()
        .collect();

    // SAFETY: the handle is live.
    let length = unsafe { native::heif_image_handle_get_raw_color_profile_size(handle) };
    let profile = (length > 0).then(|| {
        let mut profile = vec![0_u8; length];
        // SAFETY: the handle is live, and the buffer has the size it reports.
        check(unsafe {
            native::heif_image_handle_get_raw_color_profile(handle, profile.as_mut_ptr().cast())
        });
        profile
    });

    // SAFETY: the image is released once, and `plane` is not used again.
    unsafe { native::heif_image_release(image) };
    // SAFETY: the handle is released once.
    unsafe { native::heif_image_handle_release(handle) };
    // SAFETY: the context is freed once.
    unsafe { native::heif_context_free(context) };
    Pixels {
        width,
        height,
        rgba,
        profile,
    }
}
