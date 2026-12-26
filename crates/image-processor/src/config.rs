use std::fmt;
use std::net::{Ipv4Addr, SocketAddr};
use std::num::{NonZeroU32, NonZeroUsize};
use std::str::FromStr;
use std::thread;
use std::time::Duration;

const PREFIX: &str = "PUBLIRA_IMAGE_PROCESSOR_";

/// Where the service listens, and what the work it holds is bounded by.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Config {
    pub address: SocketAddr,
    /// The largest original a request may carry.
    pub max_original_bytes: NonZeroUsize,
    /// How many conversions run at once, each on a thread of its own.
    pub concurrency: NonZeroU32,
    /// How many requests may wait beyond those being converted.
    pub queue_depth: u32,
    /// How long a request may take from its headers to its rendition.
    pub request_timeout: Duration,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            address: (Ipv4Addr::UNSPECIFIED, 8090).into(),
            // The largest upload `server/internal/imageproc` accepts.
            max_original_bytes: NonZeroUsize::new(20 << 20).expect("not zero"),
            // `pnpm bench:image-delivery` converts most with one conversion for
            // each CPU: half as many leave CPUs idle, and twice as many
            // convert no more, in a third more memory.
            concurrency: thread::available_parallelism()
                .ok()
                .and_then(|cpus| cpus.try_into().ok())
                .unwrap_or(NonZeroU32::MIN),
            // Four CPUs clear a full queue of the benchmark's conversions in
            // five seconds, and a single one within the timeout below.
            queue_depth: 32,
            // The largest image accepted takes up to 4 seconds on four CPUs, and
            // one full of fine detail took 18 as a WebP on the slowest CPU
            // measured.
            request_timeout: Duration::from_secs(30),
        }
    }
}

impl Config {
    /// Reads the `PUBLIRA_IMAGE_PROCESSOR_*` variables through `lookup`. One
    /// that is unset or blank keeps its default.
    ///
    /// # Errors
    ///
    /// A value that cannot be used, so that a process never runs with a bound
    /// other than the one it was given.
    pub fn read(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, InvalidVariable> {
        let default = Self::default();
        Ok(Self {
            address: parse(
                &lookup,
                "ADDR",
                "an IP address and a port, such as 0.0.0.0:8090",
            )?
            .unwrap_or(default.address),
            max_original_bytes: parse(&lookup, "MAX_ORIGINAL_BYTES", "a number of bytes above 0")?
                .unwrap_or(default.max_original_bytes),
            concurrency: parse(&lookup, "CONCURRENCY", "a number above 0")?
                .unwrap_or(default.concurrency),
            queue_depth: parse(&lookup, "QUEUE_DEPTH", "a number, 0 or more")?
                .unwrap_or(default.queue_depth),
            request_timeout: parse(
                &lookup,
                "REQUEST_TIMEOUT_SECONDS",
                "a number of seconds above 0",
            )?
            .map_or(default.request_timeout, |seconds: NonZeroU32| {
                Duration::from_secs(seconds.get().into())
            }),
        })
    }
}

fn parse<T: FromStr>(
    lookup: impl Fn(&str) -> Option<String>,
    name: &str,
    expected: &'static str,
) -> Result<Option<T>, InvalidVariable> {
    let name = format!("{PREFIX}{name}");
    let value = lookup(&name).unwrap_or_default();
    let value = value.trim();
    if value.is_empty() {
        return Ok(None);
    }
    value.parse().map(Some).map_err(|_| InvalidVariable {
        name,
        value: value.to_owned(),
        expected,
    })
}

/// An environment variable whose value the service cannot use.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvalidVariable {
    pub(crate) name: String,
    pub(crate) value: String,
    pub(crate) expected: &'static str,
}

impl fmt::Display for InvalidVariable {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{} must be {}, not {:?}",
            self.name, self.expected, self.value
        )
    }
}

impl std::error::Error for InvalidVariable {}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(name: &str, value: &str) -> Result<Config, InvalidVariable> {
        Config::read(|asked| (asked == format!("{PREFIX}{name}")).then(|| value.to_owned()))
    }

    #[test]
    fn a_blank_variable_keeps_its_default() {
        assert_eq!(Config::read(|_| None), Ok(Config::default()));
        assert_eq!(Config::read(|_| Some(" ".into())), Ok(Config::default()));
    }

    #[test]
    fn each_bound_has_a_variable() {
        let config = read("ADDR", "[::1]:9000").expect("an address");
        assert_eq!(config.address, "[::1]:9000".parse().expect("an address"));
        let config = read("MAX_ORIGINAL_BYTES", "1024").expect("a size");
        assert_eq!(config.max_original_bytes.get(), 1024);
        let config = read("CONCURRENCY", " 3 ").expect("a number");
        assert_eq!(config.concurrency.get(), 3);
        let config = read("QUEUE_DEPTH", "0").expect("a number");
        assert_eq!(config.queue_depth, 0);
        let config = read("REQUEST_TIMEOUT_SECONDS", "5").expect("a duration");
        assert_eq!(config.request_timeout, Duration::from_secs(5));
    }

    #[test]
    fn a_value_that_cannot_be_used_is_refused() {
        for (name, value) in [
            ("ADDR", ":8090"),
            ("ADDR", "localhost"),
            ("MAX_ORIGINAL_BYTES", "0"),
            ("MAX_ORIGINAL_BYTES", "20MiB"),
            ("CONCURRENCY", "0"),
            ("QUEUE_DEPTH", "-1"),
            ("REQUEST_TIMEOUT_SECONDS", "0"),
            ("REQUEST_TIMEOUT_SECONDS", "30s"),
        ] {
            let refused = read(name, value).expect_err(value);
            let message = refused.to_string();
            assert!(message.starts_with(&format!("{PREFIX}{name} must be ")));
            assert!(message.contains(value), "{message}");
        }
    }
}
