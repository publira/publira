use crate::{Error, Limit, Limits};

/// Collects what a native encoder writes, up to the output limit.
pub(crate) struct Sink {
    bytes: Vec<u8>,
    maximum: usize,
    exceeded: bool,
}

impl Sink {
    pub(crate) fn new(limits: &Limits) -> Self {
        Self {
            bytes: Vec::new(),
            maximum: usize::try_from(limits.output_bytes).unwrap_or(usize::MAX),
            exceeded: false,
        }
    }

    /// Appends `chunk`, or returns false when the encoder has to stop. It
    /// never panics, because a native encoder is what calls it.
    pub(crate) fn write(&mut self, chunk: &[u8]) -> bool {
        if chunk.len() > self.maximum - self.bytes.len() {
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
                maximum: self.maximum as u64,
            });
        }
        failure.map_or(Ok(self.bytes), Err)
    }
}
