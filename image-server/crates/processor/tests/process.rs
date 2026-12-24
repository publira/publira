//! Runs the service as a process of its own, converting with the real codecs.

mod client;

use std::fs;
use std::io::{BufRead, BufReader, Cursor, Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::num::NonZeroU32;
use std::path::PathBuf;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use client::{ConvertImageRequest, OutputFormat as Format, convert, get, reply, send_held, webp};
use publira_image_codec::{Cancellation, Limits, OutputFormat, Quality, Transform};
use serde_json::Value;

const PATIENCE: Duration = Duration::from_secs(60);

struct Process {
    child: Child,
    address: SocketAddr,
}

impl Process {
    fn start(variables: &[(&str, &str)]) -> Self {
        Self::start_on("127.0.0.1:0", variables)
    }

    /// Starts the service and waits until it says where it listens.
    fn start_on(address: &str, variables: &[(&str, &str)]) -> Self {
        let mut child = command()
            .env("PUBLIRA_IMAGE_PROCESSOR_ADDR", address)
            .env("PUBLIRA_LOG_FORMAT", "json")
            .envs(variables.iter().copied())
            .stdout(Stdio::piped())
            .spawn()
            .expect("the service starts");
        let mut log = BufReader::new(child.stdout.take().expect("a pipe")).lines();
        let address = log
            .by_ref()
            .find_map(|line| {
                let record: Value = serde_json::from_str(&line.ok()?).ok()?;
                record["address"].as_str()?.parse().ok()
            })
            .expect("the service listens");
        // Whatever it logs next must not fill the pipe.
        thread::spawn(move || log.for_each(drop));
        Self { child, address }
    }

    fn signal(&self, name: &str) {
        let status = Command::new("kill")
            .args(["-s", name, &self.child.id().to_string()])
            .status()
            .expect("kill runs");
        assert!(status.success());
    }

    fn wait(&mut self) -> ExitStatus {
        let start = Instant::now();
        loop {
            if let Some(status) = self.child.try_wait().expect("a status") {
                return status;
            }
            assert!(start.elapsed() < PATIENCE, "the service never ended");
            thread::sleep(Duration::from_millis(10));
        }
    }

    /// The most memory the process has held, in bytes.
    fn peak_memory(&self) -> u64 {
        let status = fs::read_to_string(format!("/proc/{}/status", self.child.id()));
        let status = status.expect("the process runs");
        let line = status.lines().find(|line| line.starts_with("VmHWM:"));
        let kilobytes = line.and_then(|line| line.split_whitespace().nth(1));
        kilobytes
            .and_then(|kilobytes| kilobytes.parse::<u64>().ok())
            .expect("a size")
            * 1024
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// The service, without what the environment of the test configures.
fn command() -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_publira-image-processor"));
    command.env_clear();
    command
}

fn fixture(path: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures")
        .join(path);
    fs::read(&path).unwrap_or_else(|error| panic!("read {}: {error}", path.display()))
}

/// A gray PNG `side` pixels wide and high.
fn png(side: u32) -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    let mut encoder = png::Encoder::new(&mut bytes, side, side);
    encoder.set_color(png::ColorType::Rgb);
    let mut writer = encoder.write_header().expect("a header");
    let pixels = vec![128; side as usize * side as usize * 3];
    writer.write_image_data(&pixels).expect("the pixels");
    writer.finish().expect("an end");
    bytes.into_inner()
}

#[test]
fn every_conversion_of_the_codecs_is_reachable() {
    let service = Process::start(&[]);
    let rows: Vec<Value> =
        serde_json::from_slice(&fixture("conversions.json")).expect("conversions.json");
    assert!(!rows.is_empty());
    for row in rows {
        let text = |name: &str| row[name].as_str().expect("a string");
        let number = |name: &str| {
            row[name]
                .as_u64()
                .map(|value| value.try_into().expect("a u32"))
        };
        let (name, format) = (text("delivered"), text("format"));
        let original = fixture(&format!("originals/{}", text("original")));
        let request = ConvertImageRequest {
            format: match format {
                "image/webp" => Format::OUTPUT_FORMAT_WEBP,
                "image/avif" => Format::OUTPUT_FORMAT_AVIF,
                other => panic!("{other} is not encoded"),
            }
            .into(),
            width: number("width").unwrap_or_default(),
            height: number("height").unwrap_or_default(),
            quality: number("quality").unwrap_or_default(),
            ..webp(text("contentType"), &original)
        };
        let converted = convert(service.address, &request).converted();

        let quality = number("quality").map(|quality| u8::try_from(quality).expect("a u8"));
        let transform = Transform {
            format: match format {
                "image/webp" => OutputFormat::WebP,
                "image/avif" => OutputFormat::Avif,
                other => panic!("{other} is not encoded"),
            },
            width: number("width").and_then(NonZeroU32::new),
            height: number("height").and_then(NonZeroU32::new),
            quality: quality.map(|quality| Quality::new(quality).expect("1 to 100")),
        };
        let expected = publira_image_codec::convert(
            &original,
            text("contentType"),
            &transform,
            &Limits::default(),
            &Cancellation::default(),
        )
        .unwrap_or_else(|error| panic!("{name}: {error}"));
        assert_eq!(converted.content_type, format, "{name}");
        assert!(
            converted.image == expected.bytes,
            "{name}: another rendition"
        );
    }
}

#[test]
fn an_image_that_cannot_be_converted_is_refused_by_its_class() {
    let service = Process::start(&[("PUBLIRA_IMAGE_PROCESSOR_MAX_ORIGINAL_BYTES", "1000000")]);
    let photo = fixture("originals/photo.jpg");
    let animation = fixture("originals/animation.gif");
    let palette = fixture("originals/palette.png");
    let wide = png(6400);
    let large = vec![0; 1_000_001];
    let invalid = "invalid_argument";
    for (request, code, reason) in [
        (webp("image/bmp", &photo), invalid, "UNSUPPORTED_FORMAT"),
        (webp("image/png", &photo), invalid, "UNSUPPORTED_FORMAT"),
        (
            ConvertImageRequest {
                format: Format::OUTPUT_FORMAT_AVIF.into(),
                ..webp("image/png", &palette)
            },
            invalid,
            "UNSUPPORTED_CONVERSION",
        ),
        (webp("image/gif", &animation), invalid, "ANIMATED_IMAGE"),
        (
            webp("image/jpeg", &photo[..photo.len() / 2]),
            invalid,
            "MALFORMED_IMAGE",
        ),
        (webp("image/png", &wide), "resource_exhausted", ""),
        (webp("image/jpeg", &large), "resource_exhausted", ""),
    ] {
        let reply = convert(service.address, &request);
        let error = (code.into(), reason.into());
        assert_eq!(reply.error(), error, "{}", request.content_type);
    }
}

/// The bound `README.md` gives an operator: what each running conversion
/// takes, and twice an original for each request held.
#[test]
fn memory_stays_bounded_under_more_requests_than_are_admitted() {
    const CONCURRENCY: u64 = 2;
    const QUEUE: u64 = 4;
    const SIDE: u32 = 3000;
    const BODY: usize = 16 << 20;

    let service = Process::start(&[
        ("PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY", "2"),
        ("PUBLIRA_IMAGE_PROCESSOR_QUEUE_DEPTH", "4"),
    ]);
    // What follows the end of a PNG is not read by its decoder.
    let mut original = png(SIDE);
    original.resize(BODY, 0);
    let request = webp("image/png", &original);

    let address = service.address;
    let statuses: Vec<u16> = thread::scope(|scope| {
        let requests: Vec<_> = (0..40)
            .map(|_| scope.spawn(|| convert(address, &request).status))
            .collect();
        requests
            .into_iter()
            .map(|request| request.join().expect("a reply"))
            .collect()
    });
    let converted = statuses.iter().filter(|status| **status == 200).count() as u64;
    let refused = statuses.iter().filter(|status| **status == 503).count();
    assert!(converted >= CONCURRENCY + QUEUE, "{statuses:?}");
    assert_eq!(converted as usize + refused, statuses.len(), "{statuses:?}");
    assert!(refused > 0, "{statuses:?}");

    let pixels = u64::from(SIDE) * u64::from(SIDE);
    // A WebP takes about 13 bytes a pixel, for a photograph.
    let bound = CONCURRENCY * pixels * 16 + (CONCURRENCY + QUEUE) * 2 * BODY as u64 + (64 << 20);
    let peak = service.peak_memory();
    println!("peak {} MiB of {} MiB", peak >> 20, bound >> 20);
    assert!(peak < bound, "{peak} bytes held, past {bound}");
}

/// A native crash is a signal that ends the process, as `abort` in a codec is.
#[test]
fn a_native_crash_fails_the_requests_in_flight_and_a_restart_serves_again() {
    let mut service = Process::start(&[
        ("PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY", "1"),
        ("PUBLIRA_IMAGE_PROCESSOR_QUEUE_DEPTH", "1"),
    ]);
    let address = service.address;
    let original = png(6000);
    let held = [(); 2].map(|()| send_held(address, &webp("image/png", &original)));

    service.signal("ABRT");
    assert!(!service.wait().success());
    for request in held {
        assert!(reply(request).is_none(), "answered by a crashed service");
    }

    let restarted = Process::start_on(&address.to_string(), &[]);
    assert_eq!(get(restarted.address, "/readyz").status, 200);
    let photo = fixture("originals/photo.jpg");
    let reply = convert(address, &webp("image/jpeg", &photo));
    assert_eq!(reply.status, 200);
}

#[test]
fn the_health_checks_answer_and_a_termination_lets_a_conversion_finish() {
    let mut service = Process::start(&[]);
    let live = get(service.address, "/livez");
    assert_eq!((live.status, live.body), (200, b"ok".to_vec()));
    let ready = get(service.address, "/readyz");
    let body: Value = serde_json::from_slice(&ready.body).expect("JSON");
    assert_eq!((ready.status, body["status"].as_str()), (200, Some("ok")));

    let request = send_held(service.address, &webp("image/png", &png(2000)));
    service.signal("TERM");
    assert_eq!(reply(request).expect("an answer").status, 200);
    assert!(service.wait().success());
}

#[test]
fn a_variable_that_cannot_be_used_keeps_the_service_from_starting() {
    for (name, value) in [
        ("PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY", "0"),
        ("PUBLIRA_LOG_FORMAT", "xml"),
    ] {
        let output = command().env(name, value).output().expect("it runs");
        assert!(!output.status.success());
        let error = String::from_utf8(output.stderr).expect("text");
        assert!(error.contains(name) && error.contains(value), "{error}");
    }
    let output = command()
        .env("PUBLIRA_TRACING_ENABLED", "true")
        .env("OTEL_EXPORTER_OTLP_PROTOCOL", "grpc")
        .output()
        .expect("it runs");
    assert!(!output.status.success());
    let error = String::from_utf8(output.stderr).expect("text");
    assert!(error.contains("OTEL_EXPORTER_OTLP_PROTOCOL"), "{error}");
}

/// Answers every export, and hands over the bodies.
fn collector() -> (String, mpsc::Receiver<Vec<u8>>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("a port");
    let endpoint = format!("http://{}", listener.local_addr().expect("an address"));
    let (sender, exports) = mpsc::channel();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = BufReader::new(stream.expect("a connection"));
            let mut length = 0;
            loop {
                let mut line = String::new();
                stream.read_line(&mut line).expect("a head");
                if let Some(value) = line.to_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().expect("a length");
                }
                if line.trim().is_empty() {
                    break;
                }
            }
            let mut body = vec![0; length];
            stream.read_exact(&mut body).expect("a body");
            stream
                .get_mut()
                .write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-length: 0\r\n\r\n")
                .expect("an answer");
            let _ = sender.send(body);
        }
    });
    (endpoint, exports)
}

#[test]
fn the_trace_of_the_caller_goes_on_through_the_service() {
    let (endpoint, exports) = collector();
    let mut service = Process::start(&[
        ("PUBLIRA_TRACING_ENABLED", "true"),
        ("PUBLIRA_DEPLOYMENT_ENVIRONMENT", "production"),
        ("OTEL_EXPORTER_OTLP_ENDPOINT", &endpoint),
        ("OTEL_EXPORTER_OTLP_PROTOCOL", "http/protobuf"),
    ]);
    let photo = fixture("originals/photo.jpg");
    let reply = convert(service.address, &webp("image/jpeg", &photo));
    assert_eq!(reply.status, 200);
    assert_eq!(get(service.address, "/readyz").status, 200);
    service.signal("TERM");
    assert!(service.wait().success());

    let export: Vec<u8> = exports.try_iter().flatten().collect();
    let count = |needle: &[u8]| {
        export
            .windows(needle.len())
            .filter(|window| *window == needle)
            .count()
    };
    // The trace and the span of the `traceparent` the client sends, which is
    // sampled, whatever this service would have done with a trace of its own.
    let trace = 0x0af7_6519_16cd_43dd_8448_eb21_1c80_319c_u128.to_be_bytes();
    let parent = 0xb7ad_6b71_6920_3331_u64.to_be_bytes();
    assert_eq!(count(&trace), 3, "a request, its wait, and its conversion");
    assert_eq!(count(&parent), 1, "the request alone is the caller's child");
    assert!(count(b"publira-image-processor") > 0);
    assert!(count(b"POST /publira.image.v1.ImageConverterService/ConvertImage") > 0);
    assert!(count(b"wait for a codec slot") > 0);
    assert_eq!(count(b"/readyz"), 0, "a health check is not traced");
}
