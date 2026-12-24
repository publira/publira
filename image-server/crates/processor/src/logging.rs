use tracing_subscriber::filter::LevelFilter;
use tracing_subscriber::fmt;

use crate::config::InvalidVariable;

const FORMAT: &str = "PUBLIRA_LOG_FORMAT";
const LEVEL: &str = "PUBLIRA_LOG_LEVEL";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Format {
    Text,
    Json,
}

fn read(lookup: impl Fn(&str) -> Option<String>) -> Result<(Format, LevelFilter), InvalidVariable> {
    let value = |name| lookup(name).unwrap_or_default().trim().to_lowercase();
    let invalid = |name: &str, value, expected| InvalidVariable {
        name: name.into(),
        value,
        expected,
    };
    let format = match value(FORMAT) {
        value if value.is_empty() || value == "text" => Format::Text,
        value if value == "json" => Format::Json,
        value => return Err(invalid(FORMAT, value, "text or json")),
    };
    let level = match value(LEVEL).as_str() {
        "debug" => LevelFilter::DEBUG,
        "" | "info" => LevelFilter::INFO,
        "warn" => LevelFilter::WARN,
        "error" => LevelFilter::ERROR,
        value => {
            return Err(invalid(LEVEL, value.into(), "debug, info, warn, or error"));
        }
    };
    Ok((format, level))
}

/// Writes every record to standard output, in the format and from the level
/// the variables `publira server` reads name.
pub(crate) fn install(lookup: impl Fn(&str) -> Option<String>) -> Result<(), InvalidVariable> {
    let (format, level) = read(lookup)?;
    let subscriber = fmt().with_max_level(level).with_ansi(false);
    match format {
        Format::Text => subscriber.init(),
        Format::Json => subscriber.json().flatten_event(true).init(),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_values(format: &str, level: &str) -> Result<(Format, LevelFilter), InvalidVariable> {
        read(|name| Some(if name == FORMAT { format } else { level }.into()))
    }

    #[test]
    fn the_format_and_the_level_are_read_as_the_server_reads_them() {
        assert_eq!(read(|_| None), Ok((Format::Text, LevelFilter::INFO)));
        assert_eq!(
            read_values("JSON", " warn "),
            Ok((Format::Json, LevelFilter::WARN))
        );
        assert!(read_values("xml", "").is_err());
        assert!(read_values("", "loud").is_err());
    }
}
