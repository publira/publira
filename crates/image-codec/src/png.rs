use std::borrow::Cow;
use std::collections::HashMap;
use std::io::{Cursor, Write};

use png::chunk::ChunkType;
use png::{
    BitDepth, ColorType, DecodingError, Filter, Info, SourceChromaticities, Transformations,
};

use crate::color::{
    CodePoints, ColorDescription, ContentLight, Luminance, MasteringDisplay, describes_gray,
};
use crate::orientation::Orientation;
use crate::plan::{Bounds, Plan};
use crate::raster::{Channels, EightBit, Raster, Samples, each_depth, narrowed, widened};
use crate::sink::Sink;
use crate::{Animation, Cancellation, Error, InputFormat, Limit, Limits};

/// Where the chunks of a PNG start.
const SIGNATURE_BYTES: usize = 8;

/// The signature and the header chunk, which comes first and is always 13 bytes
/// long.
const HEADER_BYTES: usize = SIGNATURE_BYTES + 4 + 4 + 13 + 4;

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
    decoder.set_transformations(Transformations::EXPAND);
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

/// Whether the PNG holds more than one image. The one every decoder shows is a
/// frame of the animation only when a frame control chunk comes before it, and
/// is an image beside the frames otherwise.
pub(crate) fn is_animated(png: &[u8], limits: &Limits) -> bool {
    let Ok((decoder, ..)) = read_header(png, limits) else {
        return false;
    };
    decoder.read_info().is_ok_and(|reader| {
        let info = reader.info();
        info.animation_control.is_some_and(|animation| {
            let beside = u32::from(info.frame_control.is_none());
            animation.num_frames.saturating_add(beside) > 1
        })
    })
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
    let (color, depth) = reader.output_color_type();
    let pixels = u64::from(width) * u64::from(height);
    let sample = if depth == BitDepth::Sixteen { 2 } else { 1 };
    let widened = match color {
        ColorType::Grayscale => pixels * 3 * sample,
        ColorType::GrayscaleAlpha => pixels * 4 * sample,
        ColorType::Rgb | ColorType::Rgba | ColorType::Indexed => 0,
    };
    // The profile is stored compressed, and held by the reader and as a copy.
    let profile = reader
        .info()
        .icc_profile
        .as_ref()
        .map_or(0, |profile| profile.len() as u64 * 2);
    limits.check(Limit::DecodedBytes, size as u64 + widened + profile)?;

    let samples = if depth == BitDepth::Sixteen {
        let mut samples = vec![0_u16; size / 2];
        let bytes = bytemuck::cast_slice_mut(&mut samples);
        reader.next_frame(bytes).map_err(error)?;
        for sample in &mut samples {
            *sample = u16::from_be(*sample);
        }
        Samples::U16(samples)
    } else {
        let mut samples = vec![0; size];
        reader.next_frame(&mut samples).map_err(error)?;
        Samples::U8(samples)
    };
    let channels = match color {
        ColorType::Rgb | ColorType::Grayscale => Channels::Rgb,
        ColorType::Rgba | ColorType::GrayscaleAlpha => Channels::Rgba,
        ColorType::Indexed => return Err(Error::processing("the palette was not expanded")),
    };
    let samples = each_depth!(samples, samples => widened_to_color(samples, color));

    let info = reader.info();
    let depth = significant_bits(&samples, info.sbit.as_deref());
    let raster = Raster {
        depth,
        color: color_description(info),
        ..Raster::new(width, height, channels, samples)
    };
    Ok((raster, Plan::new(width, height, orientation, bounds)))
}

fn color_description(info: &Info<'_>) -> ColorDescription {
    let code_points = info.coding_independent_code_points;
    let content = info.content_light_level.map(|light| ContentLight {
        maximum: light.max_content_light_level,
        average: light.max_frame_average_light_level,
    });
    let mastering = info.mastering_display_color_volume.map(|display| {
        let SourceChromaticities {
            white,
            red,
            green,
            blue,
        } = display.chromaticities;
        // The chunk holds two bytes in units of 0.00002, which the decoder
        // doubles.
        let halved = |(x, y): (png::ScaledFloat, png::ScaledFloat)| {
            [x, y].map(|value| u16::try_from(value.into_scaled() / 2).unwrap_or(u16::MAX))
        };
        MasteringDisplay {
            red: halved(red),
            green: halved(green),
            blue: halved(blue),
            white: halved(white),
            maximum: display.max_luminance,
            minimum: display.min_luminance,
        }
    });
    ColorDescription {
        code_points: code_points.map(|points| CodePoints {
            primaries: points.color_primaries,
            transfer: points.transfer_function,
            matrix: points.matrix_coefficients,
            is_full_range: points.is_video_full_range_image,
        }),
        luminance: Luminance {
            content,
            mastering,
            range: None,
        },
        lacks_gamma: code_points.is_none()
            && info.icc_profile.is_none()
            && info.srgb.is_none()
            && !is_srgb(info),
        ..ColorDescription::of_profile(info.icc_profile.as_deref())
    }
}

/// Whether the `gAMA` and `cHRM` chunks, as far as there are any, have the values
/// an encoder writes for sRGB.
fn is_srgb(info: &Info<'_>) -> bool {
    /// In units of 0.00001, for an encoder that rounds.
    const TOLERANCE: u32 = 100;
    let is_near = |value: png::ScaledFloat, expected: u32| {
        value.into_scaled().abs_diff(expected) <= TOLERANCE
    };
    let is_at = |(x, y): (png::ScaledFloat, png::ScaledFloat), expected: (u32, u32)| {
        is_near(x, expected.0) && is_near(y, expected.1)
    };
    info.gama_chunk.is_none_or(|gamma| is_near(gamma, 45_455))
        && info.chrm_chunk.is_none_or(|chromaticities| {
            is_at(chromaticities.white, (31_270, 32_900))
                && is_at(chromaticities.red, (64_000, 33_000))
                && is_at(chromaticities.green, (30_000, 60_000))
                && is_at(chromaticities.blue, (15_000, 6_000))
        })
}

/// How many of its bits a 16-bit image uses, as its `sBIT` chunk has it. What is
/// scaled to 16 bits any other way than [`widened`] does it keeps all 16, or
/// its samples would change.
fn significant_bits(samples: &Samples, stated: Option<&[u8]>) -> u8 {
    let Samples::U16(samples) = samples else {
        return 8;
    };
    let depth = stated
        .and_then(|stated| stated.iter().copied().max())
        .filter(|depth| (9..16).contains(depth));
    depth
        .filter(|&depth| {
            let mut samples = samples.iter();
            samples.all(|&sample| widened(narrowed(sample, depth), depth) == sample)
        })
        .unwrap_or(16)
}

/// Repeats a gray sample for each color, and leaves the samples of a color image.
fn widened_to_color<S: Copy>(samples: Vec<S>, color: ColorType) -> Vec<S> {
    match color {
        ColorType::Grayscale => samples.iter().flat_map(|&gray| [gray; 3]).collect(),
        ColorType::GrayscaleAlpha => {
            let (pixels, _) = samples.as_chunks::<2>();
            let pixels = pixels.iter();
            pixels
                .flat_map(|&[gray, alpha]| [gray, gray, gray, alpha])
                .collect()
        }
        ColorType::Rgb | ColorType::Rgba | ColorType::Indexed => samples,
    }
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
    /// The layout of an image written with its color profile, which describes
    /// either gray samples or RGB ones.
    fn with_profile(raster: &EightBit<'_>) -> Self {
        match raster.profile {
            Some(profile) if describes_gray(profile) => Self::Gray,
            profile => Self::of(raster, profile.is_none()),
        }
    }

    /// The most compact layout, among them that of gray samples when
    /// `may_be_gray`.
    fn of(raster: &EightBit<'_>, may_be_gray: bool) -> Self {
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
        if may_be_gray && is_opaque && raster.is_gray() {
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
    raster: &EightBit<'_>,
    limits: &Limits,
    used: u64,
    cancellation: &Cancellation,
) -> Result<Vec<u8>, Error> {
    let layout = Layout::of(raster, true);
    let mut sink = Sink::new(limits, used);
    let written = write(raster, &layout, None, &mut sink, cancellation);
    cancellation.check()?;
    sink.finish(written.err().map(Error::processing))
}

/// Encodes an image with its color profile and with `color`, the
/// [`stored_color`] of the PNG it was made of. An image whose profile describes
/// gray samples is opaque and gray.
pub(crate) fn encode_with_color(
    raster: &EightBit<'_>,
    color: &[u8],
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Vec<u8>, Error> {
    let layout = Layout::with_profile(raster);
    let mut sink = Sink::new(limits, color.len() as u64);
    let written = write(raster, &layout, raster.profile, &mut sink, cancellation);
    cancellation.check()?;
    let mut png = sink.finish(written.err().map(Error::processing))?;
    png.splice(HEADER_BYTES..HEADER_BYTES, color.iter().copied());
    Ok(png)
}

/// The chunks, each whole, that say what the samples of a PNG stand for beside
/// its color profile. What they say holds for the image at any size.
pub(crate) fn stored_color(png: &[u8]) -> Vec<u8> {
    let mut found = Vec::new();
    let mut rest = png.get(SIGNATURE_BYTES..).unwrap_or_default();
    while let Some((length, named)) = rest.split_first_chunk::<4>() {
        // The name and the checksum are not in the length.
        let whole = usize::try_from(u32::from_be_bytes(*length))
            .ok()
            .and_then(|length| length.checked_add(12));
        let Some((chunk, after)) = whole.and_then(|whole| rest.split_at_checked(whole)) else {
            break;
        };
        match &named[..4] {
            b"IDAT" => break,
            b"cICP" | b"cHRM" | b"gAMA" | b"sRGB" => found.extend_from_slice(chunk),
            _ => {}
        }
        rest = after;
    }
    found
}

fn write(
    raster: &EightBit<'_>,
    layout: &Layout,
    profile: Option<&[u8]>,
    sink: &mut Sink,
    cancellation: &Cancellation,
) -> Result<(), png::EncodingError> {
    let mut info = Info::with_size(raster.width, raster.height);
    info.icc_profile = profile.map(Cow::Borrowed);
    let mut encoder = png::Encoder::with_info(sink, info)?;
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

/// Encodes an image at its own depth, with everything a PNG holds of its color.
pub(crate) fn encode_whole(
    raster: &Raster,
    limits: &Limits,
    cancellation: &Cancellation,
) -> Result<Vec<u8>, Error> {
    let mut sink = Sink::new(limits, 0);
    let written = write_whole(raster, &mut sink, cancellation);
    cancellation.check()?;
    sink.finish(written.err().map(Error::processing))
}

fn write_whole(
    raster: &Raster,
    sink: &mut Sink,
    cancellation: &Cancellation,
) -> Result<(), png::EncodingError> {
    let mut info = Info::with_size(raster.width, raster.height);
    info.color_type = match raster.channels {
        Channels::Rgb => ColorType::Rgb,
        Channels::Rgba => ColorType::Rgba,
    };
    info.bit_depth = match raster.samples {
        Samples::U8(_) => BitDepth::Eight,
        Samples::U16(_) => BitDepth::Sixteen,
    };
    info.icc_profile = raster.color.profile.as_deref().map(Cow::Borrowed);
    let mut writer = png::Encoder::with_info(sink, info)?.write_header()?;
    for (name, data) in color_chunks(raster) {
        writer.write_chunk(ChunkType(name), &data)?;
    }

    let mut stream = writer.stream_writer()?;
    let row = raster.width as usize * raster.channels.count();
    match &raster.samples {
        Samples::U8(samples) => {
            for row in samples.chunks_exact(row) {
                if cancellation.is_cancelled() {
                    break;
                }
                stream.write_all(row)?;
            }
        }
        Samples::U16(samples) => {
            let mut bytes = Vec::with_capacity(row * 2);
            for row in samples.chunks_exact(row) {
                if cancellation.is_cancelled() {
                    break;
                }
                bytes.clear();
                bytes.extend(row.iter().flat_map(|sample| sample.to_be_bytes()));
                stream.write_all(&bytes)?;
            }
        }
    }
    stream.finish()?;
    writer.finish()
}

/// The chunks the encoder has no field for, or does not write.
fn color_chunks(raster: &Raster) -> Vec<([u8; 4], Vec<u8>)> {
    let ColorDescription {
        code_points,
        luminance,
        ..
    } = &raster.color;
    let mut chunks = Vec::new();
    if (9..16).contains(&raster.depth) {
        chunks.push((*b"sBIT", vec![raster.depth; raster.channels.count()]));
    }
    if let Some(points) = code_points {
        let is_full_range = u8::from(points.is_full_range);
        let data = [
            points.primaries,
            points.transfer,
            points.matrix,
            is_full_range,
        ];
        chunks.push((*b"cICP", data.to_vec()));
    }
    if let Some(display) = luminance.mastering {
        let places = [display.red, display.green, display.blue, display.white];
        let places = places.into_iter().flatten().flat_map(u16::to_be_bytes);
        let bounds = [display.maximum, display.minimum].into_iter();
        let data = places.chain(bounds.flat_map(u32::to_be_bytes));
        chunks.push((*b"mDCV", data.collect()));
    }
    if let Some(light) = luminance.content {
        let data = [light.maximum, light.average].into_iter();
        chunks.push((*b"cLLI", data.flat_map(u32::to_be_bytes).collect()));
    }
    chunks
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A row of pixels in the color space of `points`, with `samples` of 16 bits.
    fn sixteen_bit_png(color: ColorType, samples: &[u16], points: [u8; 4]) -> Vec<u8> {
        let width = u32::try_from(samples.len() / color.samples()).expect("a short row");
        let mut png = Vec::new();
        let mut encoder = png::Encoder::new(&mut png, width, 1);
        encoder.set_color(color);
        encoder.set_depth(BitDepth::Sixteen);
        let mut writer = encoder.write_header().expect("a header");
        writer
            .write_chunk(png::chunk::ChunkType(*b"cICP"), &points)
            .expect("the code points");
        let bytes: Vec<u8> = samples.iter().flat_map(|s| s.to_be_bytes()).collect();
        writer.write_image_data(&bytes).expect("the pixels");
        writer.finish().expect("an image");
        png
    }

    #[test]
    fn a_sixteen_bit_image_is_read_whole_with_its_code_points() {
        for (color, stored, channels, read) in [
            (
                ColorType::Grayscale,
                &[0x0102, 0xfffe][..],
                Channels::Rgb,
                &[0x0102, 0x0102, 0x0102, 0xfffe, 0xfffe, 0xfffe][..],
            ),
            (
                ColorType::GrayscaleAlpha,
                &[0x0102, 0x8001],
                Channels::Rgba,
                &[0x0102, 0x0102, 0x0102, 0x8001],
            ),
            (
                ColorType::Rgb,
                &[0x0102, 0x0304, 0xfffe],
                Channels::Rgb,
                &[0x0102, 0x0304, 0xfffe],
            ),
            (
                ColorType::Rgba,
                &[0x0102, 0x0304, 0xfffe, 0x8001],
                Channels::Rgba,
                &[0x0102, 0x0304, 0xfffe, 0x8001],
            ),
        ] {
            // BT.2020 and HLG.
            let png = sixteen_bit_png(color, stored, [9, 18, 0, 1]);
            let (raster, _) = decode(
                &png,
                Orientation::default(),
                Bounds::default(),
                Animation::Refused,
                &Limits::default(),
            )
            .expect("an image");
            assert_eq!(raster.channels, channels, "{color:?}");
            assert_eq!(raster.samples, Samples::U16(read.to_vec()), "{color:?}");
            let code_points = CodePoints {
                primaries: 9,
                transfer: 18,
                matrix: 0,
                is_full_range: true,
            };
            assert_eq!(raster.color.code_points, Some(code_points), "{color:?}");
        }
    }
}
