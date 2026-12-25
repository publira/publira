use std::collections::HashMap;
use std::io::{Cursor, Write};

use png::{BitDepth, ColorType, DecodingError, Filter, Transformations};

use crate::color::rgb_profile;
use crate::orientation::Orientation;
use crate::plan::{Bounds, Plan};
use crate::raster::{Channels, Raster};
use crate::sink::Sink;
use crate::{Animation, Cancellation, Error, InputFormat, Limit, Limits};

type Decoder<'a> = png::Decoder<Cursor<&'a [u8]>>;

fn failure(error: DecodingError, limits: &Limits) -> Error {
    match error {
        DecodingError::LimitsExceeded => Error::LimitExceeded {
            limit: Limit::DecodedBytes,
            maximum: limits.decoded_bytes,
        },
        error => Error::malformed(InputFormat::Png, error),
    }
}

fn read_header<'a>(png: &'a [u8], limits: &Limits) -> Result<(Decoder<'a>, u32, u32), Error> {
    let memory = usize::try_from(limits.decoded_bytes).unwrap_or(usize::MAX);
    let mut decoder =
        png::Decoder::new_with_limits(Cursor::new(png), png::Limits { bytes: memory });
    decoder.set_ignore_text_chunk(true);
    // Palettes, small gray depths, and tRNS come out as 8-bit samples, and
    // 16-bit ones keep their high byte.
    decoder.set_transformations(Transformations::EXPAND | Transformations::STRIP_16);
    let header = decoder
        .read_header_info()
        .map_err(|error| failure(error, limits))?;
    let (width, height) = (header.width, header.height);
    limits.check_size(width, height)?;
    Ok((decoder, width, height))
}

pub(crate) fn size(png: &[u8], limits: &Limits) -> Result<(u32, u32), Error> {
    read_header(png, limits).map(|(_, width, height)| (width, height))
}

pub(crate) fn decode(
    png: &[u8],
    orientation: Orientation,
    bounds: Bounds,
    animation: Animation,
    limits: &Limits,
) -> Result<(Raster, Plan), Error> {
    let error = |error| failure(error, limits);
    let (decoder, width, height) = read_header(png, limits)?;
    let mut reader = decoder.read_info().map_err(error)?;
    if animation == Animation::Refused && reader.info().animation_control.is_some() {
        return Err(Error::Animated {
            format: InputFormat::Png,
        });
    }
    let size = reader
        .output_buffer_size()
        .ok_or(DecodingError::LimitsExceeded)
        .map_err(error)?;
    let (color, _) = reader.output_color_type();
    let pixels = u64::from(width) * u64::from(height);
    let widened = match color {
        ColorType::Grayscale => pixels * 3,
        ColorType::GrayscaleAlpha => pixels * 4,
        ColorType::Rgb | ColorType::Rgba | ColorType::Indexed => 0,
    };
    // The profile is stored compressed, and held by the reader and as a copy.
    let profile = reader
        .info()
        .icc_profile
        .as_ref()
        .map_or(0, |profile| profile.len() as u64 * 2);
    limits.check(Limit::DecodedBytes, size as u64 + widened + profile)?;

    let mut samples = vec![0; size];
    reader.next_frame(&mut samples).map_err(error)?;
    let (channels, pixels) = match color {
        ColorType::Rgb => (Channels::Rgb, samples),
        ColorType::Rgba => (Channels::Rgba, samples),
        ColorType::Grayscale => (
            Channels::Rgb,
            samples.iter().flat_map(|&gray| [gray; 3]).collect(),
        ),
        ColorType::GrayscaleAlpha => (
            Channels::Rgba,
            samples
                .as_chunks::<2>()
                .0
                .iter()
                .flat_map(|&[gray, alpha]| [gray, gray, gray, alpha])
                .collect(),
        ),
        ColorType::Indexed => return Err(Error::processing("the palette was not expanded")),
    };

    let profile = reader.info().icc_profile.as_deref().map(<[u8]>::to_vec);
    let raster = Raster {
        width,
        height,
        channels,
        pixels,
        profile: rgb_profile(profile),
    };
    Ok((raster, Plan::new(width, height, orientation, bounds)))
}

/// How the pixels of a PNG are written, the most compact way that loses none.
/// A scan stored as gray or with a palette would otherwise grow several times
/// over once its pixels are read as RGB.
enum Layout {
    Palette {
        colors: Vec<[u8; 4]>,
        indexes: HashMap<[u8; 4], u8>,
    },
    Gray,
    Rgb,
    Rgba,
}

impl Layout {
    fn of(raster: &Raster) -> Self {
        let mut colors = Vec::new();
        let mut indexes = HashMap::new();
        let mut last = None;
        let mut has_palette = true;
        for color in pixels(&raster.pixels, raster.channels) {
            if last == Some(color) || indexes.contains_key(&color) {
                last = Some(color);
                continue;
            }
            let Ok(index) = u8::try_from(colors.len()) else {
                has_palette = false;
                break;
            };
            indexes.insert(color, index);
            colors.push(color);
            last = Some(color);
        }

        // Past 16 colors an index takes the byte a gray sample does.
        if has_palette && colors.len() <= 16 {
            return Self::Palette { colors, indexes };
        }
        let is_opaque = raster.channels == Channels::Rgb
            || pixels(&raster.pixels, raster.channels).all(|color| color[3] == 255);
        if is_opaque && raster.is_gray() {
            Self::Gray
        } else if has_palette {
            Self::Palette { colors, indexes }
        } else if is_opaque {
            Self::Rgb
        } else {
            Self::Rgba
        }
    }

    fn color(&self) -> ColorType {
        match self {
            Self::Palette { .. } => ColorType::Indexed,
            Self::Gray => ColorType::Grayscale,
            Self::Rgb => ColorType::Rgb,
            Self::Rgba => ColorType::Rgba,
        }
    }

    fn depth(&self) -> BitDepth {
        match self {
            Self::Palette { colors, .. } => match colors.len() {
                0..=2 => BitDepth::One,
                3..=4 => BitDepth::Two,
                5..=16 => BitDepth::Four,
                _ => BitDepth::Eight,
            },
            Self::Gray | Self::Rgb | Self::Rgba => BitDepth::Eight,
        }
    }

    /// Writes one row of pixels into `packed`.
    fn pack(&self, row: &[u8], channels: Channels, packed: &mut Vec<u8>) {
        packed.clear();
        let pixels = pixels(row, channels);
        match self {
            Self::Palette { indexes, .. } => {
                let bits = self.depth() as usize;
                let mut last = ([0; 4], None);
                for (x, color) in pixels.enumerate() {
                    let index = match last {
                        (same, Some(index)) if same == color => index,
                        _ => indexes[&color],
                    };
                    last = (color, Some(index));
                    // The leftmost pixel takes the highest bits of its byte.
                    let offset = x * bits % 8;
                    if offset == 0 {
                        packed.push(0);
                    }
                    if let Some(byte) = packed.last_mut() {
                        *byte |= index << (8 - bits - offset);
                    }
                }
            }
            Self::Gray => packed.extend(pixels.map(|color| color[0])),
            Self::Rgb => packed.extend(pixels.flat_map(|[red, green, blue, _]| [red, green, blue])),
            Self::Rgba => packed.extend_from_slice(row),
        }
    }
}

fn pixels(samples: &[u8], channels: Channels) -> impl Iterator<Item = [u8; 4]> {
    samples
        .chunks_exact(channels.count())
        .map(|pixel| [pixel[0], pixel[1], pixel[2], *pixel.get(3).unwrap_or(&255)])
}

/// Encodes an image without its color profile.
pub(crate) fn encode(
    raster: &Raster,
    limits: &Limits,
    used: u64,
    cancellation: &Cancellation,
) -> Result<Vec<u8>, Error> {
    let layout = Layout::of(raster);
    let mut sink = Sink::new(limits, used);
    let written = write(raster, &layout, &mut sink, cancellation);
    cancellation.check()?;
    sink.finish(written.err().map(Error::processing))
}

fn write(
    raster: &Raster,
    layout: &Layout,
    sink: &mut Sink,
    cancellation: &Cancellation,
) -> Result<(), png::EncodingError> {
    let mut encoder = png::Encoder::new(sink, raster.width, raster.height);
    encoder.set_color(layout.color());
    encoder.set_depth(layout.depth());
    if let Layout::Palette { colors, .. } = layout {
        let palette: Vec<u8> = colors
            .iter()
            .flat_map(|&[red, green, blue, _]| [red, green, blue])
            .collect();
        encoder.set_palette(palette);
        if colors.iter().any(|color| color[3] < 255) {
            let alphas: Vec<u8> = colors.iter().map(|color| color[3]).collect();
            encoder.set_trns(alphas);
        }
        // The difference between two indexes says nothing about their colors.
        encoder.set_filter(Filter::NoFilter);
    }
    let mut writer = encoder.write_header()?;
    let mut stream = writer.stream_writer()?;
    let mut packed = Vec::new();
    for row in raster.pixels.chunks_exact(raster.row_bytes()) {
        // The caller reports the cancellation this leaves an incomplete image
        // for.
        if cancellation.is_cancelled() {
            break;
        }
        layout.pack(row, raster.channels, &mut packed);
        stream.write_all(&packed)?;
    }
    stream.finish()?;
    writer.finish()
}
