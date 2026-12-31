//! Makes what is stored of an upload, with the geometry
//! `server/internal/imageproc` has.

use std::num::NonZeroU32;

use crate::blur::blurred;
use crate::orientation::Orientation;
use crate::plan::Bounds;
use crate::raster::Raster;
use crate::render::{self, Source};
use crate::{
    Animation, Cancellation, Error, InputFormat, Limit, Limits, Master, Quality, decode, master,
    transcode,
};
use crate::{gif, heif, jpeg, jxl, png, webp};

/// The quality of a stored JPEG, and of a delivered one that no other is asked
/// for.
pub(crate) const JPEG_QUALITY: Quality = Quality(82);

/// The longest side of an episode preview. It is what makes the preview safe to
/// hand to anyone: the lettering of a page this small is about a pixel tall,
/// while a blur alone can be sharpened again.
const PREVIEW_SIDE: NonZeroU32 = NonZeroU32::new(64).expect("not zero");

/// What a preview is blurred by, in its own pixels, so that one drawn larger
/// looks soft and not like a mosaic.
const PREVIEW_SIGMA: f64 = 1.2;

/// A preview is blurred, so a lower quality costs nothing visible.
const PREVIEW_QUALITY: Quality = Quality(70);

const BLACK: u8 = 0;
const WHITE: u8 = 255;

/// A format a variant is stored in.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum VariantFormat {
    /// Has no transparency: what is transparent comes out on black.
    Jpeg,
    Png,
}

impl VariantFormat {
    #[must_use]
    pub fn content_type(self) -> &'static str {
        match self {
            Self::Jpeg => InputFormat::Jpeg.content_type(),
            Self::Png => InputFormat::Png.content_type(),
        }
    }
}

/// One image made of an upload.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Variant {
    pub bytes: Vec<u8>,
    pub format: VariantFormat,
    pub width: u32,
    pub height: u32,
    /// The part of the upload it shows.
    pub part: Rect,
}

/// What is made of an upload.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Made {
    pub variants: Vec<Variant>,
    /// What the variants were made of, when one was asked for, and the upload is in
    /// HDR or has colors outside sRGB. There is none either for an upload that no
    /// format of a master holds within the limits.
    pub master: Option<Master>,
}

/// What [`inspect`] reads from the header of an image.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Inspected {
    pub format: InputFormat,
    /// The size of the upright image.
    pub width: u32,
    pub height: u32,
}

/// A part of an image, in pixels of it upright.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Rect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// What [`crop`] makes of the part of an image that is kept.
///
/// The part is cut to `aspect`, a width and a height, around its centre, and
/// scaled down to fit `width` and `height`. A side left out does not limit it,
/// and a cut that fits already keeps its size.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Shape {
    pub aspect: Option<(NonZeroU32, NonZeroU32)>,
    pub width: Option<NonZeroU32>,
    pub height: Option<NonZeroU32>,
    pub format: VariantFormat,
}

/// Checks an upload and reads its size without decoding its pixels, so damage
/// behind its header goes unnoticed.
///
/// The bytes name the format of an upload, and `content_type` only has to be
/// that of an image, or empty.
///
/// # Errors
///
/// An upload that is not decoded, is an animation, or is past one of `limits`.
pub fn inspect(image: &[u8], content_type: &str, limits: &Limits) -> Result<Inspected, Error> {
    let format = still(image, content_type, limits)?;
    let (width, height) = match format {
        InputFormat::Jpeg => jpeg::size(image, limits)?,
        InputFormat::Png => png::size(image, limits)?,
        InputFormat::Gif => gif::size(image, limits)?,
        InputFormat::WebP => webp::size(image, limits)?,
        InputFormat::Heic | InputFormat::Avif => heif::size(image, format, limits)?,
        InputFormat::Jxl => jxl::size(image, limits)?,
    };
    let (width, height) = if upload_orientation(image, format).swaps_sides() {
        (height, width)
    } else {
        (width, height)
    };
    Ok(Inspected {
        format,
        width,
        height,
    })
}

/// Makes the variants of an episode page: one for each of `widths` the page is
/// wider than, and last the page at its own size.
///
/// A PNG or a GIF is stored as PNG and everything else as JPEG. The page is read
/// upright, but an orientation that a PNG or a WebP records is dropped.
/// `limits.output_bytes` bounds the variants together, and `limits.input_bytes` the
/// master.
///
/// A page in HDR or with colors outside sRGB is stored as its SDR rendition, by the
/// policy of [`render`](crate::render), and a gain map is left out. A JPEG or a PNG
/// the policy does not say how to map is taken for sRGB, and in a format after
/// WebP it is refused.
///
/// # Errors
///
/// Every refusal and failure is an [`Error`], as those of
/// [`convert`](crate::convert) are.
pub fn page_variants(
    image: &[u8],
    content_type: &str,
    widths: &[NonZeroU32],
    with_master: bool,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Made, Error> {
    let input = still(image, content_type, limits)?;
    let (page, master) = upload(image, input, with_master, limits, cancellation)?;
    let (page, format) = match input {
        InputFormat::Png | InputFormat::Gif => (page, VariantFormat::Png),
        _ => (page.flattened(BLACK), VariantFormat::Jpeg),
    };

    let mut output = Output::new(master, limits, cancellation);
    let whole = page.bounds();
    for width in widths.iter().filter(|width| width.get() < page.width) {
        let height = proportional(page.height, page.width, width.get());
        output.encode(&page.cut(whole, width.get(), height)?, whole, format)?;
    }
    output.encode(&page, whole, format)?;
    Ok(output.made)
}

/// Makes one variant of `part` of an image, or of the whole of it, for each of
/// `shapes`.
///
/// The image is read, and its master made, as those of [`page_variants`] are. The
/// master is of the whole image.
///
/// # Errors
///
/// [`Error::InvalidCrop`] when `part` is empty or reaches outside the image, and
/// those of [`convert`](crate::convert).
pub fn crop(
    image: &[u8],
    content_type: &str,
    part: Option<Rect>,
    shapes: &[Shape],
    with_master: bool,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Made, Error> {
    let input = still(image, content_type, limits)?;
    let (source, master) = upload(image, input, with_master, limits, cancellation)?;
    let whole = source.bounds();
    let part = match part {
        Some(part) if !part.lies_within(whole) => {
            return Err(Error::InvalidCrop {
                crop: part,
                width: whole.width,
                height: whole.height,
            });
        }
        part => part.unwrap_or(whole),
    };

    let mut output = Output::new(master, limits, cancellation);
    for shape in shapes {
        let cut = match shape.aspect {
            Some((width, height)) => part.fitted(width, height),
            None => part,
        };
        let bounds = Bounds {
            width: shape.width,
            height: shape.height,
        };
        let (width, height) = scaled_down(cut.width, cut.height, bounds);
        let variant = source.cut(cut, width, height)?;
        cancellation.check()?;
        let variant = match shape.format {
            VariantFormat::Jpeg => variant.flattened(BLACK),
            VariantFormat::Png => variant,
        };
        output.encode(&variant, cut, shape.format)?;
    }
    Ok(output.made)
}

/// Renders the preview of a stored episode page: too small to be read, blurred,
/// on white, and a JPEG.
///
/// # Errors
///
/// Every refusal and failure is an [`Error`], as those of
/// [`convert`](crate::convert) are.
pub fn episode_preview(
    page: &[u8],
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Variant, Error> {
    let input = recognized(page, "", limits)?;
    let page = pixels(page, input, Orientation::default(), limits, cancellation)?;
    let whole = page.bounds();
    let bounds = Bounds {
        width: Some(PREVIEW_SIDE),
        height: Some(PREVIEW_SIDE),
    };
    let (width, height) = scaled_down(page.width, page.height, bounds);
    let reduced = page.cut(whole, width, height)?.flattened(WHITE);
    let preview = blurred(&reduced, PREVIEW_SIGMA);
    Ok(Variant {
        bytes: jpeg::encode(&preview.to_eight_bit(), PREVIEW_QUALITY, limits, 0)?,
        format: VariantFormat::Jpeg,
        width,
        height,
        part: whole,
    })
}

fn recognized(image: &[u8], content_type: &str, limits: &Limits) -> Result<InputFormat, Error> {
    limits.check(Limit::InputBytes, image.len() as u64)?;
    let declared = content_type.trim();
    let sniffed = InputFormat::sniffed(image);
    sniffed
        .filter(|_| declared.is_empty() || declared.starts_with("image/"))
        .ok_or_else(|| Error::UnsupportedFormat {
            declared: content_type.to_owned(),
            sniffed,
        })
}

/// The format of an upload, which is refused when it is an animation. The decoders
/// of the formats after GIF refuse one themselves.
fn still(image: &[u8], content_type: &str, limits: &Limits) -> Result<InputFormat, Error> {
    let format = recognized(image, content_type, limits)?;
    let is_animated = match format {
        InputFormat::Png => png::is_animated(image, limits),
        InputFormat::Gif => gif::is_animated(image),
        _ => false,
    };
    if is_animated {
        return Err(Error::Animated { format });
    }
    Ok(format)
}

/// The orientation an upload is turned by after it is decoded. That of a PNG or a
/// WebP is not read, and the decoders after those apply their own.
fn upload_orientation(image: &[u8], input: InputFormat) -> Orientation {
    match input {
        InputFormat::Jpeg => Orientation::read(image),
        _ => Orientation::default(),
    }
}

/// Decodes an upload to what its variants are made of, and makes its master.
fn upload(
    image: &[u8],
    input: InputFormat,
    with_master: bool,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<(Raster, Option<Master>), Error> {
    let (mut raster, exceeds_sdr) = match input {
        InputFormat::Heic | InputFormat::Avif | InputFormat::Jxl => {
            cancellation.check()?;
            let raster = transcode::decode(image, input, limits)?;
            cancellation.check()?;
            let exceeds_sdr = render::exceeds_sdr(&raster, input)?;
            (raster, exceeds_sdr)
        }
        _ => {
            let raster = upright(image, input, limits, cancellation)?;
            if !render::exceeds_sdr(&raster, input).unwrap_or(false) {
                return Ok((raster, None));
            }
            (raster, true)
        }
    };
    let kept = if exceeds_sdr && with_master {
        master::make(&mut raster, input, limits, cancellation)?
    } else {
        None
    };
    let (master, source, format) = match kept {
        Some((master, kept)) => {
            drop(raster);
            let format = master.format.input();
            (Some(master), kept, format)
        }
        None => (None, raster, input),
    };
    let picture = Source::of(source, format)?.sdr(cancellation)?;
    Ok((picture, master))
}

/// Decodes an upload as [`pixels`] does, with the gain map of a JPEG when it can be
/// applied, and turns it upright.
fn upright(
    image: &[u8],
    input: InputFormat,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Raster, Error> {
    let orientation = upload_orientation(image, input);
    let mut raster = pixels(image, input, orientation, limits, cancellation)?;
    if input == InputFormat::Jpeg {
        raster.gain_map = transcode::gain_map_of(image, &raster, limits).unwrap_or_default();
        if render::gain_of(&raster, input).is_err() {
            raster.gain_map = None;
        }
    }
    let raster = raster.oriented(orientation);
    cancellation.check()?;
    Ok(raster)
}

/// Decodes the image, or the first one of a stored animation, at its own size.
fn pixels(
    image: &[u8],
    input: InputFormat,
    orientation: Orientation,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Raster, Error> {
    cancellation.check()?;
    let (raster, _) = decode(
        image,
        input,
        orientation,
        Bounds::default(),
        Animation::FirstImage,
        limits,
    )?;
    cancellation.check()?;
    Ok(raster)
}

/// The images made so far. The variants share one output limit.
struct Output<'a> {
    limits: &'a Limits,
    cancellation: &'a Cancellation,
    used: u64,
    made: Made,
}

impl<'a> Output<'a> {
    fn new(master: Option<Master>, limits: &'a Limits, cancellation: &'a Cancellation) -> Self {
        Self {
            limits,
            cancellation,
            used: 0,
            made: Made {
                variants: Vec::new(),
                master,
            },
        }
    }

    /// Encodes an image that shows `part` of the upload.
    fn encode(&mut self, raster: &Raster, part: Rect, format: VariantFormat) -> Result<(), Error> {
        self.cancellation.check()?;
        let image = raster.to_eight_bit();
        let bytes = match format {
            VariantFormat::Jpeg => jpeg::encode(&image, JPEG_QUALITY, self.limits, self.used)?,
            VariantFormat::Png => png::encode(&image, self.limits, self.used, self.cancellation)?,
        };
        self.used += bytes.len() as u64;
        self.made.variants.push(Variant {
            bytes,
            format,
            width: raster.width,
            height: raster.height,
            part,
        });
        Ok(())
    }
}

impl Rect {
    pub(crate) fn lies_within(self, whole: Self) -> bool {
        let ends_within = |start: u32, length: u32, end: u32| {
            length > 0 && start.checked_add(length).is_some_and(|last| last <= end)
        };
        ends_within(self.x, self.width, whole.width)
            && ends_within(self.y, self.height, whole.height)
    }

    /// Cuts the largest part with the proportions of `width` to `height` from
    /// the centre.
    ///
    /// The arithmetic is that of `centerCropToAspect` in
    /// `server/internal/imageproc`, down to its floating point: a side that
    /// comes to half a pixel is rounded by the last bit of the ratio.
    fn fitted(self, width: NonZeroU32, height: NonZeroU32) -> Self {
        let target = f64::from(width.get()) / f64::from(height.get());
        let (own_width, own_height) = (f64::from(self.width), f64::from(self.height));
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "a side no longer than the u32 it is cut from, give or take a rounding"
        )]
        let (width, height) = if own_width / own_height > target {
            ((own_height * target).round() as u32, self.height)
        } else {
            (self.width, (own_width / target).round() as u32)
        };
        let width = width.clamp(1, self.width);
        let height = height.clamp(1, self.height);
        Self {
            x: self.x + (self.width - width) / 2,
            y: self.y + (self.height - height) / 2,
            width,
            height,
        }
    }
}

/// The size an image is scaled down to so that it fits `bounds`. The side that
/// limits the fit is exactly the bound, and the other is [`proportional`].
fn scaled_down(width: u32, height: u32, bounds: Bounds) -> (u32, u32) {
    let limit_width = bounds.width.map_or(width, NonZeroU32::get).min(width);
    let limit_height = bounds.height.map_or(height, NonZeroU32::get).min(height);
    let by_width = u64::from(width) * u64::from(limit_height);
    let by_height = u64::from(height) * u64::from(limit_width);
    if by_width >= by_height {
        (limit_width, proportional(height, width, limit_width))
    } else {
        (proportional(width, height, limit_height), limit_height)
    }
}

/// `side` scaled as `other` is when it becomes `target`, rounded half up, and a
/// pixel at least.
fn proportional(side: u32, other: u32, target: u32) -> u32 {
    let (side, other, target) = (u64::from(side), u64::from(other), u64::from(target));
    let scaled = (2 * side * target + other) / (2 * other);
    u32::try_from(scaled).unwrap_or(u32::MAX).max(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn side(length: u32) -> NonZeroU32 {
        NonZeroU32::new(length).expect("not zero")
    }

    /// Each cut is the one `centerCropToAspect` in `server/internal/imageproc`
    /// makes.
    #[test]
    fn a_part_is_cut_to_its_proportions_as_the_server_cuts_it() {
        for (part, aspect, expected) in [
            ((1220, 900), (1200, 630), (0, 129, 1220, 641)),
            ((1260, 900), (1200, 630), (0, 119, 1260, 662)),
            ((1300, 900), (1200, 630), (0, 108, 1300, 683)),
            ((1340, 900), (1200, 630), (0, 98, 1340, 704)),
            ((1380, 900), (1200, 630), (0, 87, 1380, 725)),
            ((901, 1602), (3, 4), (0, 200, 901, 1201)),
            ((2000, 1602), (3, 4), (399, 0, 1202, 1602)),
            ((2000, 1598), (3, 4), (400, 0, 1199, 1598)),
            ((1601, 2000), (16, 9), (0, 549, 1601, 901)),
            ((2000, 901), (16, 9), (199, 0, 1602, 901)),
            ((1301, 1202), (1, 1), (49, 0, 1202, 1202)),
            ((1, 1000), (16, 9), (0, 499, 1, 1)),
        ] {
            let whole = Rect {
                x: 10,
                y: 20,
                width: part.0,
                height: part.1,
            };
            let cut = whole.fitted(side(aspect.0), side(aspect.1));
            let cut = (cut.x - 10, cut.y - 20, cut.width, cut.height);
            assert_eq!(cut, expected, "{part:?} to {aspect:?}");
        }
    }

    #[test]
    fn a_side_is_rounded_half_up_and_never_grows() {
        let fit = |size: (u32, u32), limits: (u32, u32)| {
            let bounds = Bounds {
                width: NonZeroU32::new(limits.0),
                height: NonZeroU32::new(limits.1),
            };
            scaled_down(size.0, size.1, bounds)
        };
        assert_eq!(fit((1600, 5), (480, 0)), (480, 2));
        assert_eq!(fit((1600, 5), (1024, 1024)), (1024, 3));
        assert_eq!(fit((5, 1600), (480, 480)), (2, 480));
        assert_eq!(fit((2400, 3200), (1024, 1024)), (768, 1024));
        assert_eq!(fit((100, 80), (1024, 0)), (100, 80));
        assert_eq!(fit((40_000, 10), (64, 64)), (64, 1));
        assert_eq!(fit((65_535, 65_535), (65_534, 0)), (65_534, 65_534));
    }
}
