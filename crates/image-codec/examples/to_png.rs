//! Writes the image on standard input, of the content type in the first argument,
//! to standard output as a PNG, which keeps its samples and all that says how they
//! are read. The tests of `publira server` read what it delivers through this,
//! because nothing they link decodes an AVIF of more than 8 bits.

use std::error::Error;
use std::io::{Read, Write, stdin, stdout};

use publira_image_codec::{Cancellation, Limits, Quality, TranscodeFormat, transcode};

fn main() -> Result<(), Box<dyn Error>> {
    let content_type = std::env::args().nth(1).ok_or("no content type")?;
    let mut image = Vec::new();
    stdin().read_to_end(&mut image)?;
    let png = transcode(
        &image,
        &content_type,
        TranscodeFormat::Png,
        Quality::new(100).ok_or("no quality")?,
        &Limits::default(),
        &Cancellation::default(),
    )?;
    stdout().write_all(&png.bytes)?;
    Ok(())
}
