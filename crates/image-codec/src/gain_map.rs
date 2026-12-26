//! The gain map of a JPEG: a second JPEG after the first, which a
//! Multi-Picture Format (CIPA DC-007) index points to, and which says how it is
//! applied as ISO 21496-1 or as the XMP of the format before it has it. The
//! metadata is kept in the fractions it is written in, and the pixels of both
//! images are libjpeg-turbo's.

use std::borrow::Cow;
use std::ops::Range;
use std::sync::Arc;

use roxmltree::{Document, Node};

use crate::orientation::Orientation;
use crate::plan::Bounds;
use crate::raster::{GainMap, Raster};
use crate::sink::Sink;
use crate::{Error, InputFormat, Limits, Quality, jpeg};

const START_OF_IMAGE: [u8; 2] = [0xff, 0xd8];
const APP0: u8 = 0xe0;
const APP1: u8 = 0xe1;
const APP2: u8 = 0xe2;

const ISO: &[u8] = b"urn:iso:std:iso:ts:21496:-1\0";
const MPF: &[u8] = b"MPF\0";
const XMP: &[u8] = b"http://ns.adobe.com/xap/1.0/\0";
const XMP_GAIN_MAP: &str = "http://ns.adobe.com/hdr-gain-map/1.0/";
const RDF: &str = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
/// What Apple calls the gain map of its own format, in XMP and in HEIC.
pub(crate) const APPLE: &str = "urn:com:apple:photo:2020:aux:hdrgainmap";

/// The tag of the entries of a Multi-Picture Format index, and the size of one.
const ENTRIES: u16 = 0xb002;
const ENTRY_BYTES: usize = 16;

fn malformed(reason: &str) -> Error {
    Error::malformed(InputFormat::Jpeg, reason)
}

fn unsupported(feature: &'static str) -> Error {
    Error::UnsupportedFeature {
        format: InputFormat::Jpeg,
        feature,
    }
}

/// The marker and the place of the contents of each segment before the first
/// scan.
fn segments(jpeg: &[u8]) -> impl Iterator<Item = (u8, Range<usize>)> {
    const PREFIX: u8 = 0xff;
    const START_OF_SCAN: u8 = 0xda;
    const END_OF_IMAGE: u8 = 0xd9;

    let mut at = START_OF_IMAGE.len();
    std::iter::from_fn(move || {
        loop {
            // Stray bytes are skipped, as libjpeg-turbo skips them.
            at += jpeg.get(at..)?.iter().position(|byte| *byte == PREFIX)?;
            at += jpeg[at..].iter().position(|byte| *byte != PREFIX)?;
            let marker = jpeg[at];
            at += 1;
            match marker {
                START_OF_SCAN | END_OF_IMAGE => return None,
                0x00 | 0x01 | 0xd0..=0xd8 => {}
                _ => {
                    let length = jpeg.get(at..)?.first_chunk::<2>()?;
                    let end = at + usize::from(u16::from_be_bytes(*length));
                    let contents = at + 2..end;
                    jpeg.get(contents.clone())?;
                    at = end;
                    return Some((marker, contents));
                }
            }
        }
    })
}

/// What a JPEG says about a gain map in its segments, whether it is the map or
/// the image it belongs to.
#[derive(Default)]
struct Declared<'a> {
    iso: Option<&'a [u8]>,
    xmp: Option<Cow<'a, str>>,
    /// The Multi-Picture Format index, and where it starts in the file.
    index: Option<(&'a [u8], usize)>,
}

impl<'a> Declared<'a> {
    fn by(jpeg: &'a [u8]) -> Self {
        let mut declared = Self::default();
        for (marker, place) in segments(jpeg) {
            let contents = &jpeg[place.clone()];
            if marker == APP2
                && let Some(metadata) = contents.strip_prefix(ISO)
            {
                declared.iso.get_or_insert(metadata);
            } else if marker == APP2
                && let Some(index) = contents.strip_prefix(MPF)
            {
                declared
                    .index
                    .get_or_insert((index, place.start + MPF.len()));
            } else if marker == APP1
                && let Some(xmp) = contents.strip_prefix(XMP)
            {
                declared
                    .xmp
                    .get_or_insert_with(|| String::from_utf8_lossy(xmp));
            }
        }
        declared
    }

    fn names_a_gain_map(&self) -> bool {
        let xmp = self.xmp.as_deref().unwrap_or_default();
        self.iso.is_some() || xmp.contains(XMP_GAIN_MAP)
    }
}

/// Reads and decodes the gain map of a JPEG, or nothing when it has none.
///
/// `limits` bound the map as they do an image, so the caller takes off what the
/// image holds already.
pub(crate) fn read(jpeg: &[u8], limits: &Limits) -> Result<Option<GainMap>, Error> {
    let base = Declared::by(jpeg);
    let others = match base.index {
        Some((index, start)) => {
            let others = other_images(index).ok_or_else(|| malformed("the index of its images"))?;
            others
                .into_iter()
                .map(|(offset, size)| {
                    let from = start + offset;
                    jpeg.get(from..)?.get(..size)
                })
                .collect()
        }
        None => Vec::new(),
    };
    for image in others {
        // An index left behind when the images after the first were cut off.
        let Some(image) = image.filter(|image| image.starts_with(&START_OF_IMAGE)) else {
            continue;
        };
        let map = Declared::by(image);
        let xmp = map.xmp.as_deref().unwrap_or_default();
        let metadata = if let Some(metadata) = map.iso {
            check(metadata, InputFormat::Jpeg)?;
            metadata.to_vec()
        } else if xmp.contains(XMP_GAIN_MAP) {
            from_xmp(xmp)?
        } else if xmp.contains(APPLE) {
            return Err(unsupported("a gain map in the format of Apple"));
        } else {
            // A thumbnail, or another view.
            continue;
        };
        let (raster, _) = jpeg::decode(image, Orientation::default(), Bounds::default(), limits)?;
        return Ok(Some(GainMap {
            image: Box::new(raster),
            metadata: Arc::from(metadata),
        }));
    }
    if base.names_a_gain_map() {
        return Err(malformed("it names a gain map it does not hold"));
    }
    Ok(None)
}

/// The offset, from the start of the index, and the size of every image but the
/// first.
fn other_images(index: &[u8]) -> Option<Vec<(usize, usize)>> {
    let is_little = match index.first_chunk::<4>()? {
        b"II*\0" => true,
        b"MM\0*" => false,
        _ => return None,
    };
    let short = |at: usize| {
        let bytes = *index.get(at..)?.first_chunk::<2>()?;
        let read = if is_little {
            u16::from_le_bytes
        } else {
            u16::from_be_bytes
        };
        Some(read(bytes))
    };
    let long = |at: usize| {
        let bytes = *index.get(at..)?.first_chunk::<4>()?;
        let read = if is_little {
            u32::from_le_bytes
        } else {
            u32::from_be_bytes
        };
        usize::try_from(read(bytes)).ok()
    };

    let directory = long(4)?;
    let fields = (0..usize::from(short(directory)?)).map(|field| directory + 2 + field * 12);
    for field in fields {
        if short(field)? != ENTRIES {
            continue;
        }
        let (size, start) = (long(field + 4)?, long(field + 8)?);
        index.get(start..)?.get(..size)?;
        let entries = (1..size / ENTRY_BYTES).map(|entry| start + entry * ENTRY_BYTES);
        return entries
            .map(|entry| Some((long(entry + 8)?, long(entry + 4)?)))
            .collect();
    }
    Some(Vec::new())
}

/// The bits of the flags of ISO 21496-1 that say how long the rest is.
pub(crate) const HAS_THREE_CHANNELS: u8 = 0x80;
pub(crate) const USES_BASE_COLOR_SPACE: u8 = 0x40;
pub(crate) const HAS_ONE_DENOMINATOR: u8 = 0x08;

/// Refuses metadata of a version this does not know, or that is cut short. The
/// rest is carried as it is.
pub(crate) fn check(metadata: &[u8], format: InputFormat) -> Result<(), Error> {
    let failure = || Error::malformed(format, "the metadata of its gain map");
    let (header, values) = metadata.split_first_chunk::<5>().ok_or_else(failure)?;
    if header[..2] != [0, 0] {
        return Err(Error::UnsupportedFeature {
            format,
            feature: "a later version of gain map metadata",
        });
    }
    let flags = header[4];
    let channels = if flags & HAS_THREE_CHANNELS == 0 {
        1
    } else {
        3
    };
    let needed = if flags & HAS_ONE_DENOMINATOR == 0 {
        16 + 40 * channels
    } else {
        12 + 20 * channels
    };
    if values.len() < needed {
        return Err(failure());
    }
    Ok(())
}

/// Rewrites the `hdrgm` properties of XMP as ISO 21496-1 has them. Both have the
/// same values, by which the map is applied in the same way.
fn from_xmp(xmp: &str) -> Result<Vec<u8>, Error> {
    let failure = || malformed("the XMP of its gain map");
    let document = Document::parse(xmp.trim_matches(['\0', '\u{feff}'])).map_err(|_| failure())?;
    let properties = document
        .descendants()
        .find(|node| {
            node.has_tag_name((RDF, "Description"))
                && property(*node, "Version").is_some_and(|version| !version.is_empty())
        })
        .ok_or_else(failure)?;

    let text = property(properties, "BaseRenditionIsHDR").unwrap_or_default();
    if text.iter().any(|value| value.eq_ignore_ascii_case("true")) {
        return Err(unsupported("a gain map that makes the SDR rendition"));
    }
    // One value for all channels, or one for each.
    let values = |name: &str, default: Option<f64>| {
        let Some(texts) = property(properties, name) else {
            return default.map(|value| [value; 3]).ok_or_else(failure);
        };
        let numbers: Result<Vec<f64>, _> = texts.iter().map(|text| text.trim().parse()).collect();
        match numbers.map_err(|_| failure())?.as_slice() {
            [value] => Ok([*value; 3]),
            [red, green, blue] => Ok([*red, *green, *blue]),
            _ => Err(failure()),
        }
    };
    let parameters = [
        values("GainMapMin", Some(0.0))?,
        values("GainMapMax", None)?,
        values("Gamma", Some(1.0))?,
        values("OffsetSDR", Some(1.0 / 64.0))?,
        values("OffsetHDR", Some(1.0 / 64.0))?,
    ];
    let headroom = [
        values("HDRCapacityMin", Some(0.0))?[0],
        values("HDRCapacityMax", None)?[0],
    ];
    let mut gammas = parameters[2].iter();
    if headroom.iter().any(|value| *value < 0.0) || gammas.any(|gamma| *gamma <= 0.0) {
        return Err(failure());
    }

    let is_same = parameters
        .iter()
        .all(|[red, green, blue]| red == green && green == blue);
    let (channels, flags) = if is_same {
        (1, USES_BASE_COLOR_SPACE)
    } else {
        (3, USES_BASE_COLOR_SPACE | HAS_THREE_CHANNELS)
    };
    let mut metadata = vec![0, 0, 0, 0, flags];
    let per_channel = (0..channels).flat_map(|channel| parameters.map(|values| values[channel]));
    for value in headroom.into_iter().chain(per_channel) {
        metadata.extend(fraction(value).ok_or_else(failure)?);
    }
    Ok(metadata)
}

/// The values of an `hdrgm` property, which is an attribute, or an element with
/// a text or a list in it.
fn property<'a>(properties: Node<'a, '_>, name: &str) -> Option<Vec<&'a str>> {
    if let Some(value) = properties.attribute((XMP_GAIN_MAP, name)) {
        return Some(vec![value]);
    }
    let element = properties
        .children()
        .find(|node| node.has_tag_name((XMP_GAIN_MAP, name)))?;
    let items = element
        .descendants()
        .filter(|node| node.has_tag_name((RDF, "li")));
    let items: Vec<&str> = items.map(|item| item.text().unwrap_or_default()).collect();
    if items.is_empty() {
        return Some(vec![element.text().unwrap_or_default()]);
    }
    Some(items)
}

/// A numerator and a denominator, of four bytes each. A numerator that is never
/// negative is written the same way.
fn fraction(value: f64) -> Option<[u8; 8]> {
    const DENOMINATOR: u32 = 1_000_000;
    let numerator = (value * f64::from(DENOMINATOR)).round();
    let is_held = (f64::from(i32::MIN)..=f64::from(i32::MAX)).contains(&numerator);
    #[expect(clippy::cast_possible_truncation, reason = "within the range")]
    let numerator = is_held.then_some(numerator as i32)?;
    let mut bytes = [0; 8];
    bytes[..4].copy_from_slice(&numerator.to_be_bytes());
    bytes[4..].copy_from_slice(&DENOMINATOR.to_be_bytes());
    Some(bytes)
}

/// Encodes an opaque image of 8 bits a channel and, when it has one, its gain
/// map after it.
pub(crate) fn encode(raster: &Raster, quality: Quality, limits: &Limits) -> Result<Vec<u8>, Error> {
    let base = jpeg::encode_whole(&raster.to_eight_bit(), quality, limits)?;
    let Some(map) = &raster.gain_map else {
        return Ok(base);
    };
    let image = jpeg::encode_whole(&map.image.to_eight_bit(), quality, limits)?;
    let metadata = segment(&[ISO, &map.metadata])?;

    // What the base says: that it has a gain map of the first version, and where.
    let version = segment(&[ISO, &[0; 4]])?;
    let index_bytes = 4 + MPF.len() + INDEX_BYTES;
    let base_size = base.len() + version.len() + index_bytes;
    let image_size = image.len() + metadata.len();
    let head = after_app0(&base);
    let index_start = head + version.len() + 4 + MPF.len();
    let index = index(base_size, base_size - index_start, image_size)?;
    let index = segment(&[MPF, &index])?;

    let mut sink = Sink::new(limits, 0);
    let (image_head, image_rest) = image.split_at(after_app0(&image));
    for part in [
        &base[..head],
        &version,
        &index,
        &base[head..],
        image_head,
        &metadata,
        image_rest,
    ] {
        if !sink.write(part) {
            break;
        }
    }
    sink.finish(None)
}

/// Where the segments after the JFIF header start.
fn after_app0(jpeg: &[u8]) -> usize {
    segments(jpeg)
        .next()
        .filter(|(marker, _)| *marker == APP0)
        .map_or(START_OF_IMAGE.len(), |(_, contents)| contents.end)
}

/// An `APP2` segment with `parts` in it.
fn segment(parts: &[&[u8]]) -> Result<Vec<u8>, Error> {
    let contents = parts.concat();
    let length = u16::try_from(contents.len() + 2)
        .map_err(|_| Error::processing("the metadata of the gain map is too long"))?;
    let mut segment = vec![0xff, APP2];
    segment.extend(length.to_be_bytes());
    segment.extend(contents);
    Ok(segment)
}

/// The size of [`index`]: the header, three fields, and two entries.
const INDEX_BYTES: usize = 8 + 2 + 3 * 12 + 4 + 2 * ENTRY_BYTES;

/// A Multi-Picture Format index of two images, the second `offset` bytes after
/// the start of the index.
fn index(first: usize, offset: usize, second: usize) -> Result<Vec<u8>, Error> {
    /// The first image is the one to show when only one is.
    const PRIMARY: u32 = 0x0003_0000;
    const LONG: u16 = 4;
    const UNDEFINED: u16 = 7;

    let long = |size: usize| {
        u32::try_from(size).map_err(|_| Error::processing("the image is too large for its index"))
    };
    let mut index = b"MM\0*\0\0\0\x08\0\x03".to_vec();
    let entries_start = long(INDEX_BYTES - 2 * ENTRY_BYTES)?;
    for (tag, kind, count, value) in [
        (0xb000, UNDEFINED, 4, u32::from_be_bytes(*b"0100")),
        (0xb001, LONG, 1, 2),
        (ENTRIES, UNDEFINED, 32, entries_start),
    ] {
        index.extend(u16::to_be_bytes(tag));
        index.extend(kind.to_be_bytes());
        index.extend(u32::to_be_bytes(count));
        index.extend(value.to_be_bytes());
    }
    // No directory follows.
    index.extend([0; 4]);
    for (attributes, size, offset) in [(PRIMARY, first, 0), (0, second, offset)] {
        for value in [attributes, long(size)?, long(offset)?, 0] {
            index.extend(value.to_be_bytes());
        }
    }
    Ok(index)
}
