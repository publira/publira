use crate::{Error, heif, jxl};

/// Fails unless the native codecs built in are those this crate names: libde265
/// for HEVC, libaom for AV1 at any depth, both ways, and one release of libjxl.
///
/// A library built with another set of codecs links just as well, and would
/// decode an upload with one nobody reviewed, or refuse it only when it comes.
///
/// # Errors
///
/// [`Error::Processing`] says which codec is not the expected one.
pub fn verify_codecs() -> Result<(), Error> {
    heif::verify()?;
    jxl::verify()
}
