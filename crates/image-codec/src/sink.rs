use std::io;

use crate::{Error, Limit, Limits};

/// Collects what an encoder writes, up to the output limit.
pub(crate) struct Sink {
    bytes: Vec<u8>,
    /// What the output limit leaves for this image.
    room: usize,
    maximum: u64,
    exceeded: bool,
}

impl Sink {
    /// `used` is what the images made before this one, of the same original,
    /// have taken of the limit.
    pub(crate) fn new(limits: &Limits, used: u64) -> Self {
        let room = limits.output_bytes.saturating_sub(used);
        Self {
            bytes: Vec::new(),
            room: usize::try_from(room).unwrap_or(usize::MAX),
            maximum: limits.output_bytes,
            exceeded: false,
        }
    }

    /// Appends `chunk`, or returns false when the encoder has to stop. It
    /// never panics, because a native encoder is what calls it.
    pub(crate) fn write(&mut self, chunk: &[u8]) -> bool {
        if chunk.len() > self.room - self.bytes.len() {
            self.exceeded = true;
            return false;
        }
        if self.bytes.try_reserve(chunk.len()).is_err() {
            return false;
        }
        self.bytes.extend_from_slice(chunk);
        true
    }

    /// What was written, or why the encoder stopped, `failure` when it was not
    /// the limit.
    pub(crate) fn finish(self, failure: Option<Error>) -> Result<Vec<u8>, Error> {
        if self.exceeded {
            return Err(Error::LimitExceeded {
                limit: Limit::OutputBytes,
                maximum: self.maximum,
            });
        }
        failure.map_or(Ok(self.bytes), Err)
    }
}

impl io::Write for Sink {
    fn write(&mut self, chunk: &[u8]) -> io::Result<usize> {
        if Self::write(self, chunk) {
            Ok(chunk.len())
        } else {
            Err(io::ErrorKind::OutOfMemory.into())
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
