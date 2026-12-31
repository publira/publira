use std::borrow::Cow;
use std::sync::Arc;

use bytemuck::Pod;
use fast_image_resize::images::{Image, ImageRef};
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};

use crate::color::ColorDescription;
use crate::orientation::Orientation;
use crate::{Error, Rect};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Channels {
    Rgb,
    Rgba,
}

impl Channels {
    pub(crate) fn count(self) -> usize {
        match self {
            Self::Rgb => 3,
            Self::Rgba => 4,
        }
    }
}

/// A type a channel of a pixel is held in, from none of the channel at zero to
/// all of it at `MAX`.
pub(crate) trait Sample: Pod + Into<u64> + TryFrom<u64> + Into<f64> {
    const MAX: Self;

    fn pixel_type(channels: Channels) -> PixelType;

    /// The nearest sample to `value`, which may lie outside the range.
    fn nearest(value: f64) -> Self;
}

impl Sample for u8 {
    const MAX: Self = Self::MAX;

    fn pixel_type(channels: Channels) -> PixelType {
        match channels {
            Channels::Rgb => PixelType::U8x3,
            Channels::Rgba => PixelType::U8x4,
        }
    }

    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a cast to an integer saturates"
    )]
    fn nearest(value: f64) -> Self {
        value.round() as Self
    }
}

impl Sample for u16 {
    const MAX: Self = Self::MAX;

    fn pixel_type(channels: Channels) -> PixelType {
        match channels {
            Channels::Rgb => PixelType::U16x3,
            Channels::Rgba => PixelType::U16x4,
        }
    }

    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a cast to an integer saturates"
    )]
    fn nearest(value: f64) -> Self {
        value.round() as Self
    }
}

/// The samples of an image, in the type its decoder read them in.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum Samples {
    U8(Vec<u8>),
    /// Holds every depth above 8 bits, PQ and HLG included, scaled to the whole
    /// range of 16: an original of 10 or 12 bits comes back out of it exactly,
    /// in half the memory floating point would take.
    U16(Vec<u16>),
}

impl From<Vec<u8>> for Samples {
    fn from(samples: Vec<u8>) -> Self {
        Self::U8(samples)
    }
}

impl From<Vec<u16>> for Samples {
    fn from(samples: Vec<u16>) -> Self {
        Self::U16(samples)
    }
}

/// Scales a sample of `depth` bits, from 8 to 16, to the whole range of 16.
/// [`narrowed`] gets the same sample back.
pub(crate) fn widened(sample: u16, depth: u8) -> u16 {
    rescaled(sample, largest(depth), u16::MAX)
}

/// The nearest sample of `depth` bits, from 8 to 16.
pub(crate) fn narrowed(sample: u16, depth: u8) -> u16 {
    rescaled(sample, u16::MAX, largest(depth))
}

/// The largest sample of `depth` bits.
fn largest(depth: u8) -> u16 {
    debug_assert!((8..=16).contains(&depth));
    u16::MAX >> (16 - depth)
}

fn rescaled(sample: u16, from: u16, to: u16) -> u16 {
    let (sample, from, to) = (u32::from(sample), u32::from(from), u32::from(to));
    u16::try_from((sample * to + from / 2) / from).unwrap_or(u16::MAX)
}

/// Calls a function that is generic over [`Sample`] with whichever samples there
/// are, and wraps those it returns.
macro_rules! each_depth {
    ($samples:expr, $pixels:ident => $made:expr) => {
        match $samples {
            Samples::U8($pixels) => Samples::from($made),
            Samples::U16($pixels) => Samples::from($made),
        }
    };
}
pub(crate) use each_depth;

/// What turns an SDR image into its HDR rendition. An SDR rendition is the image
/// without it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct GainMap {
    /// Covers the whole of the image it belongs to, usually at a lower
    /// resolution. Its color description is that of the HDR rendition.
    pub(crate) image: Box<Raster>,
    /// How the map is applied, serialized as ISO 21496-1 has it. None of it
    /// depends on the size of either image, so no transformation reads it.
    pub(crate) metadata: Arc<[u8]>,
}

/// A decoded image, its rows packed from the top.
///
/// The transformations keep the depth of its samples, its transparency, its
/// color description, and its gain map. They take the samples as they are
/// stored, in the color space of the image and by its transfer function, without
/// making them linear, as image delivery and `server/internal/imageproc` do.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Raster {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) channels: Channels,
    pub(crate) samples: Samples,
    /// How many bits a channel the image was stored with, 8 or at most the 16
    /// its samples are scaled to.
    pub(crate) depth: u8,
    pub(crate) color: ColorDescription,
    pub(crate) gain_map: Option<GainMap>,
}

/// A part of an image, whose edges may lie within a pixel.
#[derive(Clone, Copy)]
struct Area {
    left: f64,
    top: f64,
    width: f64,
    height: f64,
}

impl From<Rect> for Area {
    fn from(part: Rect) -> Self {
        Self {
            left: part.x.into(),
            top: part.y.into(),
            width: part.width.into(),
            height: part.height.into(),
        }
    }
}

impl Raster {
    /// An image in sRGB without a gain map, which uses all the bits of its
    /// samples.
    pub(crate) fn new(
        width: u32,
        height: u32,
        channels: Channels,
        samples: impl Into<Samples>,
    ) -> Self {
        let samples = samples.into();
        Self {
            width,
            height,
            channels,
            depth: match &samples {
                Samples::U8(_) => 8,
                Samples::U16(_) => 16,
            },
            samples,
            color: ColorDescription::default(),
            gain_map: None,
        }
    }

    fn row_samples(&self) -> usize {
        self.width as usize * self.channels.count()
    }

    /// The whole of the image.
    pub(crate) fn bounds(&self) -> Rect {
        Rect {
            x: 0,
            y: 0,
            width: self.width,
            height: self.height,
        }
    }

    /// Reduces the image to what the encoders write.
    pub(crate) fn to_eight_bit(&self) -> EightBit<'_> {
        EightBit {
            width: self.width,
            height: self.height,
            channels: self.channels,
            pixels: match &self.samples {
                Samples::U8(samples) => Cow::Borrowed(samples),
                Samples::U16(samples) => samples.iter().map(|s| s.to_be_bytes()[0]).collect(),
            },
            profile: self.color.profile.as_deref(),
        }
    }

    /// Lays the image on a background of one gray value, given as 8 bits. An
    /// image that has transparency loses its gain map, which says nothing about
    /// the background.
    pub(crate) fn flattened(self, background: u8) -> Self {
        if self.channels == Channels::Rgb {
            return self;
        }
        let samples = each_depth!(self.samples, samples => laid_on(samples, background));
        Self {
            channels: Channels::Rgb,
            samples,
            gain_map: None,
            ..self
        }
    }

    /// Cuts `part`, which lies within the image, and scales it to a size, by
    /// the kernel `server/internal/imageproc` scales with.
    pub(crate) fn cut(&self, part: Rect, width: u32, height: u32) -> Result<Self, Error> {
        self.scaled(part, width, height, FilterType::CatmullRom)
    }

    /// Drops the transparency of an image that has none in any pixel.
    pub(crate) fn without_unused_alpha(self) -> Self {
        let is_opaque = match &self.samples {
            Samples::U8(samples) => is_opaque(samples, self.channels),
            Samples::U16(samples) => is_opaque(samples, self.channels),
        };
        if is_opaque { self.flattened(0) } else { self }
    }

    pub(crate) fn resized(self, width: u32, height: u32) -> Result<Self, Error> {
        if (width, height) == (self.width, self.height) {
            return Ok(self);
        }
        self.scaled(self.bounds(), width, height, FilterType::Lanczos3)
    }

    fn scaled(
        &self,
        part: Rect,
        width: u32,
        height: u32,
        filter: FilterType,
    ) -> Result<Self, Error> {
        let samples = if (width, height) == (part.width, part.height) {
            each_depth!(&self.samples, samples => self.copied(samples, part))
        } else {
            each_depth!(&self.samples, samples => {
                self.resampled(samples, part.into(), width, height, filter)?
            })
        };
        let gain_map = self.gain_map.as_ref();
        let gain_map = gain_map.map(|map| map.scaled(self, part, width, height, filter));
        Ok(Self {
            width,
            height,
            channels: self.channels,
            samples,
            depth: self.depth,
            color: self.color.clone(),
            gain_map: gain_map.transpose()?,
        })
    }

    /// `samples` are those of the image, as they are for [`Self::resampled`].
    fn copied<S: Sample>(&self, samples: &[S], part: Rect) -> Vec<S> {
        let count = self.channels.count();
        let (start, length) = (part.x as usize * count, part.width as usize * count);
        let rows = samples.chunks_exact(self.row_samples());
        let rows = rows.skip(part.y as usize).take(part.height as usize);
        let mut copied = Vec::with_capacity(length * part.height as usize);
        rows.for_each(|row| copied.extend_from_slice(&row[start..start + length]));
        copied
    }

    fn resampled<S: Sample>(
        &self,
        samples: &[S],
        area: Area,
        width: u32,
        height: u32,
        filter: FilterType,
    ) -> Result<Vec<S>, Error> {
        let pixel_type = S::pixel_type(self.channels);
        let source = bytemuck::cast_slice(samples);
        let source = ImageRef::new(self.width, self.height, source, pixel_type)
            .map_err(Error::processing)?;
        let mut resampled =
            vec![S::zeroed(); width as usize * height as usize * self.channels.count()];
        let target = bytemuck::cast_slice_mut(&mut resampled);
        let mut target =
            Image::from_slice_u8(width, height, target, pixel_type).map_err(Error::processing)?;
        // Colors are weighted by their alpha, so that the color of a fully
        // transparent pixel does not show along the edge of what is opaque.
        let options = ResizeOptions::new()
            .resize_alg(ResizeAlg::Convolution(filter))
            .crop(area.left, area.top, area.width, area.height);
        Resizer::new()
            .resize(&source, &mut target, &options)
            .map_err(Error::processing)?;
        Ok(resampled)
    }

    pub(crate) fn oriented(self, orientation: Orientation) -> Self {
        if orientation.is_upright() {
            return self;
        }
        let (width, height) = if orientation.swaps_sides() {
            (self.height, self.width)
        } else {
            (self.width, self.height)
        };
        let samples = each_depth!(&self.samples, samples => {
            self.turned(samples, orientation, width, height)
        });
        Self {
            width,
            height,
            channels: self.channels,
            samples,
            depth: self.depth,
            color: self.color,
            gain_map: self.gain_map.map(|map| GainMap {
                image: Box::new(map.image.oriented(orientation)),
                metadata: map.metadata,
            }),
        }
    }

    fn turned<S: Sample>(
        &self,
        samples: &[S],
        orientation: Orientation,
        width: u32,
        height: u32,
    ) -> Vec<S> {
        let count = self.channels.count();
        let stored = (self.width as usize, self.height as usize);
        let mut turned = Vec::with_capacity(samples.len());
        for y in 0..height as usize {
            for x in 0..width as usize {
                let (source_x, source_y) = orientation.source(x, y, stored.0, stored.1);
                let start = (source_y * stored.0 + source_x) * count;
                turned.extend_from_slice(&samples[start..start + count]);
            }
        }
        turned
    }
}

impl GainMap {
    /// Cuts and scales the map as `part` of `base`, the image it belongs to, is.
    fn scaled(
        &self,
        base: &Raster,
        part: Rect,
        width: u32,
        height: u32,
        filter: FilterType,
    ) -> Result<Self, Error> {
        let map = &self.image;
        let across = f64::from(map.width) / f64::from(base.width);
        let down = f64::from(map.height) / f64::from(base.height);
        let (left, top) = (f64::from(part.x) * across, f64::from(part.y) * down);
        let area = Area {
            left,
            top,
            // A rounding of the ratio may not reach past the edge.
            width: (f64::from(part.width) * across).min(f64::from(map.width) - left),
            height: (f64::from(part.height) * down).min(f64::from(map.height) - top),
        };
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "a cast to an integer saturates"
        )]
        let side = |side: u32, ratio: f64| ((f64::from(side) * ratio).round() as u32).max(1);
        let (width, height) = (side(width, across), side(height, down));
        let samples = each_depth!(&map.samples, samples => {
            map.resampled(samples, area, width, height, filter)?
        });
        Ok(Self {
            image: Box::new(Raster {
                width,
                height,
                samples,
                channels: map.channels,
                depth: map.depth,
                color: map.color.clone(),
                gain_map: None,
            }),
            metadata: Arc::clone(&self.metadata),
        })
    }
}

fn is_opaque<S: Sample + PartialEq>(samples: &[S], channels: Channels) -> bool {
    let mut pixels = samples.chunks_exact(channels.count());
    pixels.all(|pixel| pixel.get(3).is_none_or(|alpha| *alpha == S::MAX))
}

/// Mixes RGBA samples with a background, and leaves RGB.
fn laid_on<S: Sample>(mut samples: Vec<S>, background: u8) -> Vec<S> {
    let whole: u64 = S::MAX.into();
    let background = u64::from(background) * (whole / u64::from(u8::MAX));
    // In place, so that no other copy of the image is held.
    let count = samples.len() / 4;
    for index in 0..count {
        let alpha: u64 = samples[index * 4 + 3].into();
        for channel in 0..3 {
            let color: u64 = samples[index * 4 + channel].into();
            let mixed = (color * alpha + background * (whole - alpha) + whole / 2) / whole;
            samples[index * 3 + channel] = S::try_from(mixed).unwrap_or(S::MAX);
        }
    }
    samples.truncate(count * 3);
    samples
}

/// An image as the encoders take it: 8 bits a channel, described by an ICC
/// profile alone.
pub(crate) struct EightBit<'a> {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) channels: Channels,
    pub(crate) pixels: Cow<'a, [u8]>,
    pub(crate) profile: Option<&'a [u8]>,
}

impl EightBit<'_> {
    pub(crate) fn row_bytes(&self) -> usize {
        self.width as usize * self.channels.count()
    }

    pub(crate) fn is_gray(&self) -> bool {
        self.pixels
            .chunks_exact(self.channels.count())
            .all(|pixel| pixel[0] == pixel[1] && pixel[1] == pixel[2])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::color::CodePoints;

    const WIDTH: u32 = 240;
    const HEIGHT: u32 = 160;

    /// Red grows from left to right as green shrinks, and what is opaque at the
    /// bottom is half transparent at the top, in steps far finer than 8 bits.
    fn color_at(x: f64, y: f64) -> [f64; 4] {
        [
            x * 270.0,
            65_000.0 - x * 270.0,
            12_345.0,
            32_768.0 + y * 200.0,
        ]
    }

    fn high_bit_depth() -> Raster {
        let pixels =
            (0..HEIGHT).flat_map(|y| (0..WIDTH).map(move |x| color_at(x.into(), y.into())));
        let samples: Vec<u16> = pixels.flatten().map(u16::nearest).collect();
        Raster {
            color: ColorDescription {
                profile: Some(Arc::from(*b"a profile")),
                code_points: Some(CodePoints {
                    primaries: 9,
                    transfer: 16,
                    matrix: 0,
                    is_full_range: true,
                }),
                ..ColorDescription::default()
            },
            ..Raster::new(WIDTH, HEIGHT, Channels::Rgba, samples)
        }
    }

    fn sixteen_bit(raster: &Raster) -> &[u16] {
        match &raster.samples {
            Samples::U8(_) => panic!("reduced to 8 bits"),
            Samples::U16(samples) => samples,
        }
    }

    /// An image reduced to 8 bits on the way would be off by up to 257.
    fn assert_close(raster: &Raster, expected: impl Fn(u32, u32) -> [f64; 4]) {
        let (pixels, _) = sixteen_bit(raster).as_chunks::<4>();
        assert_eq!(pixels.len(), raster.width as usize * raster.height as usize);
        let places = (0..raster.height).flat_map(|y| (0..raster.width).map(move |x| (x, y)));
        for ((x, y), pixel) in places.zip(pixels) {
            // The kernel reaches past the edge of the image there.
            if x < 3 || y < 3 || x + 3 >= raster.width || y + 3 >= raster.height {
                continue;
            }
            let expected = expected(x, y);
            for (sample, expected) in pixel.iter().zip(expected) {
                let difference = (f64::from(*sample) - expected).abs();
                assert!(difference < 8.0, "({x}, {y}): {pixel:?}, not {expected}");
            }
        }
    }

    #[test]
    fn a_transformed_image_keeps_its_depth_its_transparency_and_its_color() {
        let original = high_bit_depth();
        let part = Rect {
            x: 40,
            y: 20,
            width: 160,
            height: 120,
        };

        let cropped = original.cut(part, 160, 120).expect("a crop");
        assert_eq!(cropped.color, original.color);
        assert_close(&cropped, |x, y| {
            color_at(f64::from(x) + 40.0, f64::from(y) + 20.0)
        });

        let scaled = original.cut(part, 80, 60).expect("a scaled crop");
        assert_eq!(scaled.color, original.color);
        assert_close(&scaled, |x, y| {
            color_at(f64::from(x) * 2.0 + 40.5, f64::from(y) * 2.0 + 20.5)
        });

        let resized = original.clone().resized(120, 80).expect("a rendition");
        assert_eq!(resized.color, original.color);
        assert_close(&resized, |x, y| {
            color_at(f64::from(x) * 2.0 + 0.5, f64::from(y) * 2.0 + 0.5)
        });

        let turned = resized.oriented(Orientation::HALF_TURN);
        assert_eq!(turned.color, original.color);
        assert_close(&turned, |x, y| {
            color_at(
                f64::from(119 - x) * 2.0 + 0.5,
                f64::from(79 - y) * 2.0 + 0.5,
            )
        });

        let blurred = crate::blur::blurred(&original, 1.0);
        assert_eq!(blurred.color, original.color);
        assert_close(&blurred, |x, y| color_at(x.into(), y.into()));
    }

    #[test]
    fn a_background_shows_through_at_the_depth_of_the_image() {
        let image = |samples: Vec<u16>| Raster::new(1, 1, Channels::Rgba, samples);
        let on = |background| {
            let flattened = image(vec![0x1234, 0xffff, 0, 0x8000]).flattened(background);
            assert_eq!(flattened.channels, Channels::Rgb);
            sixteen_bit(&flattened).to_vec()
        };
        assert_eq!(on(0), [0x091a, 0x8000, 0]);
        assert_eq!(on(255), [0x8919, 0xffff, 0x7fff]);
    }

    #[test]
    fn a_sample_comes_back_from_the_range_of_sixteen_bits() {
        for depth in 8..=16 {
            for sample in 0..=largest(depth) {
                let wide = widened(sample, depth);
                assert_eq!(narrowed(wide, depth), sample, "{depth} bits");
            }
            assert_eq!(widened(largest(depth), depth), u16::MAX);
        }
    }

    #[test]
    fn eight_bits_are_the_high_ones() {
        let raster = Raster::new(1, 1, Channels::Rgb, vec![0x12ff_u16, 0x8000, 0xffff]);
        assert_eq!(*raster.to_eight_bit().pixels, [0x12, 0x80, 0xff]);
    }

    /// A map of a quarter of the size of its image, whose red counts its columns
    /// and whose green counts its rows.
    fn with_gain_map() -> Raster {
        let (width, height) = (WIDTH / 4, HEIGHT / 4);
        let pixels = (0..height).flat_map(|y| (0..width).map(move |x| [x, y, 0]));
        let samples: Vec<u8> = pixels
            .flatten()
            .map(|sample| u8::try_from(sample).expect("a byte"))
            .collect();
        Raster {
            gain_map: Some(GainMap {
                image: Box::new(Raster::new(width, height, Channels::Rgb, samples)),
                metadata: Arc::from(*b"metadata"),
            }),
            ..high_bit_depth()
        }
    }

    fn map(raster: &Raster) -> (u32, u32, &[u8]) {
        let map = raster.gain_map.as_ref().expect("a gain map");
        assert_eq!(*map.metadata, *b"metadata");
        let Samples::U8(samples) = &map.image.samples else {
            panic!("another depth");
        };
        (map.image.width, map.image.height, samples)
    }

    #[test]
    fn a_gain_map_follows_its_image() {
        let original = with_gain_map();
        let part = Rect {
            x: 40,
            y: 20,
            width: 160,
            height: 120,
        };

        let cropped = original.cut(part, 160, 120).expect("a crop");
        let (width, height, samples) = map(&cropped);
        assert_eq!((width, height), (40, 30));
        assert_eq!(samples[..3], [10, 5, 0]);
        assert_eq!(samples[samples.len() - 3..], [49, 34, 0]);

        let turned = cropped.oriented(Orientation::HALF_TURN);
        let (width, height, samples) = map(&turned);
        assert_eq!((width, height), (40, 30));
        assert_eq!(samples[..3], [49, 34, 0]);

        let scaled = original.cut(part, 80, 60).expect("a scaled crop");
        assert_eq!((map(&scaled).0, map(&scaled).1), (20, 15));
        let sliver = original.resized(1, 1).expect("a rendition");
        assert_eq!((map(&sliver).0, map(&sliver).1), (1, 1));
    }

    #[test]
    fn a_gain_map_is_cut_along_an_edge_within_its_pixels() {
        let original = with_gain_map();
        for x in 0..7 {
            let part = Rect {
                x,
                y: 159,
                width: WIDTH - x,
                height: 1,
            };
            let cut = original.cut(part, part.width, 1).expect("a crop");
            assert_eq!(map(&cut).1, 1);
        }
    }
}
