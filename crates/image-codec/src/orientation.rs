use std::io::Cursor;

use exif::{Exif, In, Reader, Tag};

/// How a stored image is turned to be displayed, as EXIF numbers it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Orientation(u8);

impl Default for Orientation {
    fn default() -> Self {
        Self(1)
    }
}

impl Orientation {
    #[cfg(test)]
    pub(crate) const HALF_TURN: Self = Self(3);

    /// Reads the orientation a JPEG or a PNG records. An image without one, or
    /// with one that cannot be read, is displayed as it is stored.
    pub(crate) fn read(image: &[u8]) -> Self {
        Self::found(|reader| reader.read_from_container(&mut Cursor::new(image)))
    }

    /// Reads the orientation of EXIF data that is out of its container.
    pub(crate) fn of_exif(data: &[u8]) -> Self {
        Self::found(|reader| reader.read_raw(data.to_vec()))
    }

    fn found(read: impl FnOnce(&Reader) -> Result<Exif, exif::Error>) -> Self {
        let mut reader = Reader::new();
        // A tag that cannot be read does not take the orientation with it.
        reader.continue_on_error(true);
        read(&reader)
            .or_else(|error| error.distill_partial_result(|_| ()))
            .ok()
            .and_then(|exif| {
                let field = exif.get_field(Tag::Orientation, In::PRIMARY)?;
                field.value.get_uint(0)
            })
            .and_then(|value| u8::try_from(value).ok())
            .filter(|value| (1..=8).contains(value))
            .map_or_else(Self::default, Self)
    }

    /// Whether the displayed width is the stored height.
    pub(crate) fn swaps_sides(self) -> bool {
        self.0 >= 5
    }

    /// Where the displayed pixel at (`x`, `y`) is stored, in an image stored
    /// as `width` by `height`.
    pub(crate) fn source(self, x: usize, y: usize, width: usize, height: usize) -> (usize, usize) {
        let (right, bottom) = (width - 1, height - 1);
        match self.0 {
            2 => (right - x, y),
            3 => (right - x, bottom - y),
            4 => (x, bottom - y),
            5 => (y, x),
            6 => (y, bottom - x),
            7 => (right - y, bottom - x),
            8 => (right - y, x),
            _ => (x, y),
        }
    }

    pub(crate) fn is_upright(self) -> bool {
        self.0 == 1
    }
}
