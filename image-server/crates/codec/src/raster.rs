use fast_image_resize::images::{Image, ImageRef};
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};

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

/// A decoded image of 8 bits a channel, its rows packed from the top.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Raster {
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) channels: Channels,
    pub(crate) pixels: Vec<u8>,
    /// The RGB color profile the pixels are in, sRGB when there is none.
    pub(crate) profile: Option<Vec<u8>>,
}

impl Raster {
    pub(crate) fn row_bytes(&self) -> usize {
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

    fn pixel_type(&self) -> PixelType {
        match self.channels {
            Channels::Rgb => PixelType::U8x3,
            Channels::Rgba => PixelType::U8x4,
        }
    }

    pub(crate) fn is_gray(&self) -> bool {
        self.pixels
            .chunks_exact(self.channels.count())
            .all(|pixel| pixel[0] == pixel[1] && pixel[1] == pixel[2])
    }

    /// Lays the image on a background of one gray value.
    pub(crate) fn flattened(mut self, background: u8) -> Self {
        if self.channels == Channels::Rgb {
            return self;
        }
        // In place, so that no other copy of the image is held.
        let count = self.pixels.len() / 4;
        for index in 0..count {
            let alpha = u32::from(self.pixels[index * 4 + 3]);
            for channel in 0..3 {
                let color = u32::from(self.pixels[index * 4 + channel]);
                let mixed = (color * alpha + u32::from(background) * (255 - alpha) + 127) / 255;
                self.pixels[index * 3 + channel] = u8::try_from(mixed).unwrap_or(u8::MAX);
            }
        }
        self.pixels.truncate(count * 3);
        self.channels = Channels::Rgb;
        self
    }

    /// Cuts `part`, which lies within the image, and scales it to a size, by
    /// the kernel `server/internal/imageproc` scales with.
    pub(crate) fn cut(&self, part: Rect, width: u32, height: u32) -> Result<Self, Error> {
        let made = |pixels| Self {
            width,
            height,
            channels: self.channels,
            pixels,
            profile: self.profile.clone(),
        };
        if (width, height) == (part.width, part.height) {
            let count = self.channels.count();
            let (start, length) = (part.x as usize * count, width as usize * count);
            let rows = self.pixels.chunks_exact(self.row_bytes());
            let rows = rows.skip(part.y as usize).take(height as usize);
            let mut pixels = Vec::with_capacity(length * height as usize);
            rows.for_each(|row| pixels.extend_from_slice(&row[start..start + length]));
            return Ok(made(pixels));
        }
        let source = ImageRef::new(self.width, self.height, &self.pixels, self.pixel_type())
            .map_err(Error::processing)?;
        let mut target = Image::new(width, height, self.pixel_type());
        let options = ResizeOptions::new()
            .resize_alg(ResizeAlg::Convolution(FilterType::CatmullRom))
            .crop(
                part.x.into(),
                part.y.into(),
                part.width.into(),
                part.height.into(),
            );
        Resizer::new()
            .resize(&source, &mut target, &options)
            .map_err(Error::processing)?;
        Ok(made(target.into_vec()))
    }

    pub(crate) fn resized(self, width: u32, height: u32) -> Result<Self, Error> {
        if (width, height) == (self.width, self.height) {
            return Ok(self);
        }
        let pixel_type = self.pixel_type();
        let source = Image::from_vec_u8(self.width, self.height, self.pixels, pixel_type)
            .map_err(Error::processing)?;
        let mut target = Image::new(width, height, pixel_type);
        // Colors are weighted by their alpha, so that the color of a fully
        // transparent pixel does not show along the edge of what is opaque.
        let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3));
        Resizer::new()
            .resize(&source, &mut target, &options)
            .map_err(Error::processing)?;
        Ok(Self {
            width,
            height,
            channels: self.channels,
            pixels: target.into_vec(),
            profile: self.profile,
        })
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
        let count = self.channels.count();
        let stored = (self.width as usize, self.height as usize);
        let mut pixels = Vec::with_capacity(self.pixels.len());
        for y in 0..height as usize {
            for x in 0..width as usize {
                let (source_x, source_y) = orientation.source(x, y, stored.0, stored.1);
                let start = (source_y * stored.0 + source_x) * count;
                pixels.extend_from_slice(&self.pixels[start..start + count]);
            }
        }
        Self {
            width,
            height,
            channels: self.channels,
            pixels,
            profile: self.profile,
        }
    }
}
