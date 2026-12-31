//! What holds whatever is converted: the bounds, the refusals, and the stop,
//! with a conversion the tests control in place of the codecs.

#[path = "../tests/client/mod.rs"]
mod client;

use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle, sleep};
use std::time::{Duration, Instant};

use connectrpc::ErrorCode;
use publira_image_codec::{Cancellation, Converted, Error, InputFormat, Limit, OutputFormat, Rect};
use tokio::net::TcpListener;
use tokio::runtime::Runtime;
use tokio::sync::{oneshot, watch};

use crate::config::Config;
use crate::error::Refusal;
use crate::server::{self, Grace};
use crate::service::{self, Service};
use client::{
    ConvertImageRequest, OutputFormat as Format, Reply, convert, reply, send, send_held, webp,
};

/// Longer than anything a test waits for takes on a loaded machine.
const PATIENCE: Duration = Duration::from_secs(20);

struct Running {
    address: SocketAddr,
    stop: Option<oneshot::Sender<()>>,
    ended: Receiver<()>,
    _runtime: Runtime,
}

impl Running {
    fn start(
        config: &Config,
        grace: Grace,
        convert: impl Fn(&[u8], &Cancellation) -> Result<Vec<u8>, Error> + Send + Sync + 'static,
    ) -> Self {
        let runtime = Runtime::new().expect("a runtime");
        let listener = runtime
            .block_on(TcpListener::bind("127.0.0.1:0"))
            .expect("a port");
        let address = listener.local_addr().expect("an address");
        let (refusing, refused) = watch::channel(false);
        let convert = Arc::new(
            move |original: &[u8], _: &str, _: &_, _: &_, cancellation: &Cancellation| {
                convert(original, cancellation).map(|bytes| Converted {
                    bytes,
                    content_type: "image/webp",
                    width: 1,
                    height: 1,
                    puzzle: None,
                })
            },
        );
        let router = service::router(Arc::new(Service::new(config, convert, refused)));
        let (stop, stopped) = oneshot::channel::<()>();
        let (ending, ended) = mpsc::channel();
        let write_timeout = config.request_timeout;
        runtime.spawn(async move {
            let stop = async {
                let _ = stopped.await;
            };
            server::serve(listener, router, write_timeout, stop, refusing, grace)
                .await
                .expect("the service stops cleanly");
            let _ = ending.send(());
        });
        Self {
            address,
            stop: Some(stop),
            ended,
            _runtime: runtime,
        }
    }

    fn stop(&mut self) {
        let _ = self.stop.take().expect("stopped once").send(());
    }

    fn request(&self) -> JoinHandle<Reply> {
        let address = self.address;
        thread::spawn(move || convert(address, &request()))
    }

    /// Asks again until a place is free.
    fn converts_again(&self) {
        let start = Instant::now();
        while convert(self.address, &request()).status != 200 {
            assert!(start.elapsed() < PATIENCE, "the slot was never freed");
            sleep(Duration::from_millis(20));
        }
    }
}

fn request() -> ConvertImageRequest {
    webp("image/jpeg", b"original")
}

fn config(concurrency: u32, queue_depth: u32) -> Config {
    Config {
        concurrency: concurrency.try_into().expect("not zero"),
        queue_depth,
        ..Config::default()
    }
}

/// Conversions that each wait for the test to let them go.
struct Gate {
    started: Receiver<()>,
    release: Sender<()>,
}

impl Gate {
    fn new() -> (Self, impl Fn() + Send + Sync + 'static) {
        let (starting, started) = mpsc::channel();
        let (release, released) = mpsc::channel();
        let released = Mutex::new(released);
        let pass = move || {
            starting.send(()).expect("the test runs");
            let released = released.lock().expect("no conversion panics");
            released.recv().expect("the test runs");
        };
        (Self { started, release }, pass)
    }

    fn wait_for_start(&self) {
        self.started
            .recv_timeout(PATIENCE)
            .expect("a conversion starts");
    }

    fn release(&self) {
        self.release.send(()).expect("the service runs");
    }
}

/// Stands for a codec that looks at its cancellation.
fn until_cancelled(cancellation: &Cancellation) -> Result<Vec<u8>, Error> {
    let start = Instant::now();
    while !cancellation.is_cancelled() {
        assert!(start.elapsed() < PATIENCE, "never cancelled");
        sleep(Duration::from_millis(5));
    }
    Err(Error::Cancelled)
}

/// Blocks the first conversion until it is cancelled, and makes the others.
fn first_until_cancelled(
    starting: Sender<()>,
) -> impl Fn(&[u8], &Cancellation) -> Result<Vec<u8>, Error> + Send + Sync {
    let count = AtomicU32::new(0);
    move |_: &[u8], cancellation: &Cancellation| {
        if count.fetch_add(1, Ordering::Relaxed) > 0 {
            return Ok(vec![0]);
        }
        starting.send(()).expect("the test runs");
        until_cancelled(cancellation)
    }
}

#[test]
fn requests_wait_up_to_the_queue_depth_and_are_refused_beyond_it() {
    let (gate, pass) = Gate::new();
    let running = Arc::new(AtomicU32::new(0));
    let most = Arc::new(AtomicU32::new(0));
    let service = {
        let (running, most) = (Arc::clone(&running), Arc::clone(&most));
        Running::start(&config(2, 3), Grace::default(), move |_, _| {
            most.fetch_max(running.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
            pass();
            running.fetch_sub(1, Ordering::SeqCst);
            Ok(vec![1, 2, 3])
        })
    };

    let held: Vec<TcpStream> = (0..5)
        .map(|_| send_held(service.address, &request()))
        .collect();
    gate.wait_for_start();
    gate.wait_for_start();

    // More than the sockets buffer, so that an answer given before the
    // original was read is not lost.
    let refused = convert(service.address, &webp("image/jpeg", &vec![0; 16 << 20]));
    assert_eq!(refused.error(), ("unavailable".into(), "OVERLOADED".into()));

    for _ in 0..5 {
        gate.release();
    }
    for request in held {
        let reply = reply(request).expect("an answer");
        let converted = reply.converted();
        assert_eq!(converted.image, [1, 2, 3]);
        assert_eq!(converted.content_type, "image/webp");
    }
    assert_eq!(most.load(Ordering::SeqCst), 2);
}

#[test]
fn a_caller_that_hangs_up_frees_its_slot() {
    let (starting, started) = mpsc::channel();
    let convert = first_until_cancelled(starting);
    let service = Running::start(&config(1, 0), Grace::default(), convert);
    let request = send(service.address, &request());
    started.recv_timeout(PATIENCE).expect("a conversion starts");
    drop(request);
    service.converts_again();
}

#[test]
fn a_request_past_its_lifetime_is_answered_and_frees_its_slot() {
    let (starting, _started) = mpsc::channel();
    let convert = first_until_cancelled(starting);
    let config = Config {
        request_timeout: Duration::from_millis(300),
        ..config(1, 0)
    };
    let service = Running::start(&config, Grace::default(), convert);
    let reply = client::convert(service.address, &request());
    assert_eq!(reply.error(), ("deadline_exceeded".into(), String::new()));
    service.converts_again();
}

/// A codec that cannot be interrupted keeps its slot, so that there are never
/// more conversions than slots, and its place, so that the original it still
/// reads is counted.
#[test]
fn a_conversion_that_outlives_its_request_keeps_its_slot() {
    let (gate, pass) = Gate::new();
    let config = Config {
        request_timeout: Duration::from_millis(300),
        ..config(1, 0)
    };
    let service = Running::start(&config, Grace::default(), move |_, _| {
        pass();
        Ok(vec![0])
    });
    let reply = convert(service.address, &request());
    assert_eq!(reply.error(), ("deadline_exceeded".into(), String::new()));
    gate.wait_for_start();

    let reply = convert(service.address, &request());
    assert_eq!(reply.error(), ("unavailable".into(), "OVERLOADED".into()));
    gate.release();
    gate.release();
    gate.release();
    service.converts_again();
}

#[test]
fn a_caller_that_does_not_read_its_rendition_frees_its_place() {
    let config = Config {
        request_timeout: Duration::from_millis(300),
        ..config(1, 0)
    };
    // More than the sockets buffer.
    let service = Running::start(&config, Grace::default(), |_, _| Ok(vec![0; 64 << 20]));
    let unread = send(service.address, &request());
    let mut peeked = [0];
    unread.peek(&mut peeked).expect("the answer begins");
    let refused = convert(service.address, &request());
    assert_eq!(refused.error(), ("unavailable".into(), "OVERLOADED".into()));
    service.converts_again();
    drop(unread);
}

#[test]
fn a_panic_fails_its_own_request_alone() {
    let count = AtomicU32::new(0);
    let service = Running::start(&config(1, 0), Grace::default(), move |_, _| {
        assert!(count.fetch_add(1, Ordering::Relaxed) > 0, "a defect");
        Ok(vec![0])
    });
    let reply = convert(service.address, &request());
    assert_eq!(reply.error(), ("internal".into(), String::new()));
    service.converts_again();
}

#[test]
fn an_original_past_the_limit_is_refused() {
    let config = Config {
        max_original_bytes: 1000.try_into().expect("not zero"),
        ..config(1, 0)
    };
    let service = Running::start(&config, Grace::default(), |original, _| {
        Ok(original.len().to_string().into())
    });
    let reply = convert(service.address, &webp("image/jpeg", &[0; 1000]));
    assert_eq!(reply.converted().image, b"1000");
    let reply = convert(service.address, &webp("image/jpeg", &vec![0; 16 << 20]));
    let too_large = ("resource_exhausted".into(), "IMAGE_TOO_LARGE".into());
    assert_eq!(reply.error(), too_large);

    // No length to refuse it by before it is read.
    let mut chunked = client::send_head(service.address, "transfer-encoding: chunked\r\n");
    let body = "0".repeat(100_000);
    write!(chunked, "{:x}\r\n{body}\r\n0\r\n\r\n", body.len()).expect("the body is sent");
    let reply = client::reply(chunked).expect("an answer");
    assert_eq!(reply.error(), ("resource_exhausted".into(), String::new()));
}

#[test]
fn a_request_that_asks_for_something_unknown_is_refused() {
    let service = Running::start(&config(1, 0), Grace::default(), |_, _| Ok(vec![0]));
    for request in [
        ConvertImageRequest {
            format: Format::OUTPUT_FORMAT_UNSPECIFIED.into(),
            ..request()
        },
        ConvertImageRequest {
            format: 99.into(),
            ..request()
        },
        ConvertImageRequest {
            quality: 101,
            ..request()
        },
        ConvertImageRequest {
            quality: 257,
            ..request()
        },
    ] {
        let reply = convert(service.address, &request);
        let error = ("invalid_argument".into(), String::new());
        assert_eq!(reply.error(), error, "{request:?}");
    }
    let mut unreadable = client::send_head(service.address, "content-length: 3\r\n");
    unreadable.write_all(b"\x0a\xff\x00").expect("it is sent");
    let reply = client::reply(unreadable).expect("an answer");
    assert_eq!(reply.error().0, "invalid_argument");
    assert_eq!(client::get(service.address, "/v2").status, 404);
}

#[test]
fn each_codec_error_has_an_answer_of_its_class() {
    let format = InputFormat::Png;
    for (error, code, reason) in [
        (
            Error::UnsupportedFormat {
                declared: "image/bmp".into(),
                sniffed: None,
            },
            ErrorCode::InvalidArgument,
            Some("UNSUPPORTED_FORMAT"),
        ),
        (
            Error::UnsupportedConversion {
                input: format,
                output: OutputFormat::Avif,
            },
            ErrorCode::InvalidArgument,
            Some("UNSUPPORTED_CONVERSION"),
        ),
        (
            Error::UnsupportedFeature {
                format,
                feature: "a feature",
            },
            ErrorCode::InvalidArgument,
            Some("UNSUPPORTED_FEATURE"),
        ),
        (
            Error::Animated { format },
            ErrorCode::InvalidArgument,
            Some("ANIMATED_IMAGE"),
        ),
        (
            Error::DeliverAsStored { reason: "a reason" },
            ErrorCode::InvalidArgument,
            Some("DELIVER_AS_STORED"),
        ),
        (
            Error::Malformed {
                format,
                reason: "cut short".into(),
            },
            ErrorCode::InvalidArgument,
            Some("MALFORMED_IMAGE"),
        ),
        (
            Error::LimitExceeded {
                limit: Limit::Pixels,
                maximum: 1,
            },
            ErrorCode::ResourceExhausted,
            Some("IMAGE_TOO_LARGE"),
        ),
        (
            Error::LimitExceeded {
                limit: Limit::OutputBytes,
                maximum: 1,
            },
            ErrorCode::ResourceExhausted,
            None,
        ),
        (
            Error::InvalidCrop {
                crop: Rect {
                    x: 0,
                    y: 0,
                    width: 2,
                    height: 1,
                },
                width: 1,
                height: 1,
            },
            ErrorCode::InvalidArgument,
            Some("INVALID_CROP"),
        ),
        (
            Error::UnencodableSize {
                content_type: "image/webp",
                width: 1,
                height: 1,
            },
            ErrorCode::ResourceExhausted,
            None,
        ),
        (
            Error::Processing {
                reason: "a defect".into(),
            },
            ErrorCode::Internal,
            None,
        ),
    ] {
        let message = error.to_string();
        let refusal = Refusal::from(error);
        assert_eq!((refusal.code, refusal.reason), (code, reason));
        assert_eq!(refusal.message, message);
    }
}

#[test]
fn a_stopping_service_finishes_what_it_holds() {
    let (gate, pass) = Gate::new();
    let mut service = Running::start(&config(1, 1), Grace::default(), move |_, _| {
        pass();
        Ok(vec![0])
    });
    let held = [(); 2].map(|()| send_held(service.address, &request()));
    gate.wait_for_start();

    service.stop();
    let start = Instant::now();
    while TcpStream::connect(service.address).is_ok() {
        assert!(start.elapsed() < PATIENCE, "still taking connections");
        sleep(Duration::from_millis(5));
    }
    gate.release();
    gate.release();
    for request in held {
        assert_eq!(reply(request).expect("an answer").status, 200);
    }
    service
        .ended
        .recv_timeout(PATIENCE)
        .expect("the service ends");
}

#[test]
fn a_stopping_service_refuses_what_it_cannot_finish_in_time() {
    let (starting, started) = mpsc::channel();
    let convert = first_until_cancelled(starting);
    let grace = Grace {
        finish: Duration::from_millis(200),
        refuse: PATIENCE,
    };
    let mut service = Running::start(&config(1, 0), grace, convert);
    let request = service.request();
    started.recv_timeout(PATIENCE).expect("a conversion starts");
    service.stop();
    let reply = request.join().expect("a reply");
    assert_eq!(
        reply.error(),
        ("unavailable".into(), "SHUTTING_DOWN".into())
    );
    service
        .ended
        .recv_timeout(PATIENCE)
        .expect("the service ends");
}

#[test]
fn a_stopping_service_leaves_a_connection_that_never_ends() {
    let grace = Grace {
        finish: Duration::from_millis(100),
        refuse: Duration::from_millis(100),
    };
    let mut service = Running::start(&config(1, 0), grace, |_, _| Ok(vec![0; 64 << 20]));
    let unread = send(service.address, &request());
    let mut peeked = [0];
    unread.peek(&mut peeked).expect("the answer begins");
    service.stop();
    service
        .ended
        .recv_timeout(PATIENCE)
        .expect("the service ends");
}
