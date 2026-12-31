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

use buffa::Message;
use client::proto::{
    ConvertMasterRequest, ConvertMasterResponse, CropImageRequest, CropImageResponse, CropRect,
    GeneratePageVariantsRequest, GeneratePageVariantsResponse, ImageVariant, InspectImageRequest,
    InspectImageResponse, PuzzleRequest, RenderEpisodePreviewRequest, RenderEpisodePreviewResponse,
    VariantFormat, VariantShape,
};
use client::{
    ConvertImageRequest, OutputFormat as Format, Reply, convert, get, reply, send_head_to,
    send_held, webp,
};
use publira_image_codec::{
    Cancellation, Cut, Limits, OutputFormat, PUZZLE_VERSION, Quality, RENDITION_POLICY_VERSION,
    Rect, Transform, render_part,
};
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
        .join("../image-codec/fixtures")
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
fn the_healthcheck_asks_the_service_at_its_address() {
    let mut service = Process::start(&[]);
    let healthcheck = |address: SocketAddr| {
        let mut command = command();
        command.arg("healthcheck");
        command.env("PUBLIRA_IMAGE_PROCESSOR_ADDR", address.to_string());
        command.output().expect("the healthcheck runs")
    };
    let answer = healthcheck(service.address);
    assert!(answer.status.success(), "{answer:?}");

    service.signal("TERM");
    assert!(service.wait().success());
    assert!(!healthcheck(service.address).status.success());
}

#[test]
fn an_unknown_argument_is_refused() {
    let output = command().arg("health").output().expect("the service runs");
    assert!(!output.status.success());
    let message = String::from_utf8_lossy(&output.stderr);
    assert!(message.contains("healthcheck"), "{message}");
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
            puzzle_seed: None,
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
fn a_rendition_is_cut_into_tiles_when_the_version_is_known() {
    let service = Process::start(&[]);
    let puzzle = |version| PuzzleRequest {
        version,
        seed: 3,
        ..Default::default()
    };
    let page = |version| ConvertImageRequest {
        format: Format::OUTPUT_FORMAT_JPEG_OR_PNG.into(),
        puzzle: puzzle(version).into(),
        ..webp("image/png", &fixture("puzzle/page.png"))
    };
    let made = convert(service.address, &page(PUZZLE_VERSION)).converted();
    let described = made.puzzle.as_option().expect("a puzzle");
    assert_eq!(described.version, PUZZLE_VERSION);
    assert_eq!((described.width, described.height), (150, 97));
    assert_eq!(
        (described.tile, described.bleed, described.columns),
        (32, 8, 5)
    );
    assert_eq!(described.slots.len(), 20);
    // Whole, it fits the box already.
    let whole = convert(service.address, &page(PUZZLE_VERSION + 1));
    assert_eq!(whole.error().1, "DELIVER_AS_STORED");

    let master = |version| ConvertMasterRequest {
        master: fixture("hdr/hlg-10bit.png"),
        content_type: "image/png".into(),
        part: CropRect {
            width: 64,
            height: 48,
            ..Default::default()
        }
        .into(),
        width: 40,
        height: 30,
        policy_version: RENDITION_POLICY_VERSION,
        puzzle: puzzle(version).into(),
        ..Default::default()
    };
    let made: ConvertMasterResponse = make(service.address, &master(PUZZLE_VERSION)).message();
    let described = made.puzzle.as_option().expect("a puzzle");
    assert_eq!((described.width, described.height), (40, 30));
    let whole: ConvertMasterResponse = make(service.address, &master(PUZZLE_VERSION + 1)).message();
    assert!(whole.puzzle.as_option().is_none());
}

#[test]
fn an_answer_names_the_one_of_jpeg_and_png_it_holds() {
    let service = Process::start(&[]);
    for (name, content_type, expected) in [
        ("photo.jpg", "image/jpeg", "image/jpeg"),
        ("transparent.png", "image/png", "image/png"),
        ("still.gif", "image/gif", "image/png"),
        ("photo.webp", "image/webp", "image/jpeg"),
        ("transparent.webp", "image/webp", "image/png"),
        ("photo.avif", "image/avif", "image/jpeg"),
        ("transparent.avif", "image/avif", "image/png"),
    ] {
        let request = ConvertImageRequest {
            format: Format::OUTPUT_FORMAT_JPEG_OR_PNG.into(),
            width: 100,
            ..webp(content_type, &fixture(&format!("originals/{name}")))
        };
        let converted = convert(service.address, &request).converted();
        assert_eq!(converted.content_type, expected, "{name}");
        let start: &[u8] = match expected {
            "image/png" => b"\x89PNG",
            _ => b"\xff\xd8\xff",
        };
        assert!(converted.image.starts_with(start), "{name}");
    }
}

#[test]
fn an_image_that_cannot_be_converted_is_refused_by_its_class() {
    let service = Process::start(&[("PUBLIRA_IMAGE_PROCESSOR_MAX_ORIGINAL_BYTES", "1000000")]);
    let photo = fixture("originals/photo.jpg");
    let animation = fixture("originals/animation.gif");
    let wide = png(6400);
    let large = vec![0; 1_000_001];
    let invalid = "invalid_argument";
    for (request, code, reason) in [
        (webp("image/bmp", &photo), invalid, "UNSUPPORTED_FORMAT"),
        (webp("image/png", &photo), invalid, "UNSUPPORTED_FORMAT"),
        (webp("image/gif", &animation), invalid, "ANIMATED_IMAGE"),
        (
            ConvertImageRequest {
                format: Format::OUTPUT_FORMAT_JPEG_OR_PNG.into(),
                ..webp("image/jpeg", &photo)
            },
            invalid,
            "DELIVER_AS_STORED",
        ),
        (
            webp("image/jpeg", &photo[..photo.len() / 2]),
            invalid,
            "MALFORMED_IMAGE",
        ),
        (
            webp("image/png", &wide),
            "resource_exhausted",
            "IMAGE_TOO_LARGE",
        ),
        (
            webp("image/jpeg", &large),
            "resource_exhausted",
            "IMAGE_TOO_LARGE",
        ),
    ] {
        let reply = convert(service.address, &request);
        let error = (code.into(), reason.into());
        assert_eq!(reply.error(), error, "{}", request.content_type);
    }
}

/// A request `make` sends to its procedure.
trait VariantRequest: Message {
    const PROCEDURE: &'static str;
}

impl VariantRequest for ConvertMasterRequest {
    const PROCEDURE: &'static str = "/publira.image.v1.ImageConverterService/ConvertMaster";
}

impl VariantRequest for InspectImageRequest {
    const PROCEDURE: &'static str = "/publira.image.v1.ImageVariantService/InspectImage";
}

impl VariantRequest for GeneratePageVariantsRequest {
    const PROCEDURE: &'static str = "/publira.image.v1.ImageVariantService/GeneratePageVariants";
}

impl VariantRequest for CropImageRequest {
    const PROCEDURE: &'static str = "/publira.image.v1.ImageVariantService/CropImage";
}

impl VariantRequest for RenderEpisodePreviewRequest {
    const PROCEDURE: &'static str = "/publira.image.v1.ImageVariantService/RenderEpisodePreview";
}

fn make<R: VariantRequest>(address: SocketAddr, request: &R) -> Reply {
    let body = request.encode_to_vec();
    let headers = format!("content-length: {}\r\n", body.len());
    let mut stream = send_head_to(address, R::PROCEDURE, &headers);
    stream.write_all(&body).expect("the body is sent");
    reply(stream).expect("an answer")
}

/// The variants the service answers with for a row of `variants.json`.
fn variants(address: SocketAddr, row: &Value, image: Vec<u8>) -> Vec<ImageVariant> {
    let content_type = row["contentType"].as_str().expect("a string").to_owned();
    let number = |row: &Value, name: &str| {
        let value = row.get(name).and_then(Value::as_u64).unwrap_or_default();
        u32::try_from(value).expect("a u32")
    };
    match row["build"].as_str().expect("a string") {
        "BuildVariants" => {
            let request = GeneratePageVariantsRequest {
                image,
                content_type,
                widths: vec![480, 960, 1440],
                ..Default::default()
            };
            let response: GeneratePageVariantsResponse = make(address, &request).message();
            response.variants
        }
        "BuildEpisodePreview" => {
            let request = RenderEpisodePreviewRequest {
                image,
                ..Default::default()
            };
            let response: RenderEpisodePreviewResponse = make(address, &request).message();
            vec![response.preview.into_option().expect("a preview")]
        }
        _ => {
            let crop = row.get("crop").map(|crop| CropRect {
                x: number(crop, "X"),
                y: number(crop, "Y"),
                width: number(crop, "Width"),
                height: number(crop, "Height"),
                ..Default::default()
            });
            let shapes = row["shapes"].as_array().expect("shapes").iter();
            let shapes = shapes.map(|shape| VariantShape {
                aspect_width: number(shape, "aspectWidth"),
                aspect_height: number(shape, "aspectHeight"),
                max_width: number(shape, "maxWidth"),
                max_height: number(shape, "maxHeight"),
                format: match shape["format"].as_str() {
                    Some("image/jpeg") => VariantFormat::VARIANT_FORMAT_JPEG,
                    Some("image/png") => VariantFormat::VARIANT_FORMAT_PNG,
                    other => panic!("{other:?} is not a format"),
                }
                .into(),
                ..Default::default()
            });
            let request = CropImageRequest {
                image,
                content_type,
                crop: crop.into(),
                shapes: shapes.collect(),
                ..Default::default()
            };
            let response: CropImageResponse = make(address, &request).message();
            response.variants
        }
    }
}

/// The codec's own tests compare the pixels; the formats and the sizes say that
/// each part of a request reaches it.
#[test]
fn every_variant_of_the_codecs_is_reachable() {
    let service = Process::start(&[]);
    let rows: Vec<Value> =
        serde_json::from_slice(&fixture("variants.json")).expect("variants.json");
    assert!(!rows.is_empty());
    for row in rows {
        let name = row["name"].as_str().expect("a string");
        let original = row["original"].as_str().expect("a string");
        let original = fixture(&format!("originals/{original}"));
        let made = variants(service.address, &row, original);
        let expected = row["variants"].as_array().expect("variants");
        assert_eq!(made.len(), expected.len(), "{name}");
        for (variant, expected) in made.iter().zip(expected) {
            let made = (&*variant.content_type, variant.width, variant.height);
            let side = |name: &str| expected[name].as_u64().expect("a number");
            assert_eq!(expected["contentType"], made.0, "{name}");
            assert_eq!(
                (made.1.into(), made.2.into()),
                (side("width"), side("height"))
            );
            let signature: &[u8] = match made.0 {
                "image/png" => b"\x89PNG",
                _ => b"\xff\xd8\xff",
            };
            assert!(variant.image.starts_with(signature), "{name}");
        }
    }
}

#[test]
fn an_upload_is_inspected_or_refused_by_its_class() {
    let service = Process::start(&[("PUBLIRA_IMAGE_PROCESSOR_MAX_ORIGINAL_BYTES", "1000000")]);
    let photo = fixture("originals/photo.jpg");
    let inspect = |content_type: &str, image: &[u8]| {
        let request = InspectImageRequest {
            image: image.to_vec(),
            content_type: content_type.into(),
            ..Default::default()
        };
        make(service.address, &request)
    };
    let inspected: InspectImageResponse = inspect("", &photo).message();
    let size = (inspected.width, inspected.height);
    assert_eq!((&*inspected.content_type, size), ("image/jpeg", (480, 320)));

    let (invalid, exhausted) = ("invalid_argument", "resource_exhausted");
    let animations =
        ["webp", "gif", "png"].map(|kind| fixture(&format!("originals/animation.{kind}")));
    let [webp, gif, apng] = &animations;
    for (content_type, image, code, reason) in [
        ("text/plain", &photo[..], invalid, "UNSUPPORTED_FORMAT"),
        ("image/bmp", b"BM", invalid, "UNSUPPORTED_FORMAT"),
        ("image/jpeg", &photo[..99], invalid, "MALFORMED_IMAGE"),
        ("image/webp", webp, invalid, "ANIMATED_IMAGE"),
        ("image/gif", gif, invalid, "ANIMATED_IMAGE"),
        ("image/png", apng, invalid, "ANIMATED_IMAGE"),
        ("image/png", &png(6400), exhausted, "IMAGE_TOO_LARGE"),
        (
            "image/png",
            &vec![0; 1_000_001],
            exhausted,
            "IMAGE_TOO_LARGE",
        ),
    ] {
        let error = inspect(content_type, image).error();
        assert_eq!(error, (code.into(), reason.into()), "{content_type}");
    }
}

#[test]
fn a_request_for_variants_there_are_not_is_refused() {
    let service = Process::start(&[]);
    let photo = fixture("originals/photo.jpg");
    let shape = VariantShape {
        format: VariantFormat::VARIANT_FORMAT_PNG.into(),
        ..Default::default()
    };
    let crop = |crop: Option<CropRect>, shapes: Vec<VariantShape>| {
        let request = CropImageRequest {
            image: photo.clone(),
            crop: crop.into(),
            shapes,
            ..Default::default()
        };
        make(service.address, &request)
    };
    let part = |x| CropRect {
        x,
        width: 480,
        height: 320,
        ..Default::default()
    };
    let invalid = |reason: &str| ("invalid_argument".to_owned(), reason.to_owned());

    let made: CropImageResponse = crop(Some(part(0)), vec![shape.clone(); 16]).message();
    assert_eq!(made.variants.len(), 16);
    let outside = crop(Some(part(1)), vec![shape.clone()]);
    assert_eq!(outside.error(), invalid("INVALID_CROP"));
    for shapes in [
        vec![],
        vec![shape.clone(); 17],
        vec![VariantShape::default()],
        vec![VariantShape {
            aspect_width: 3,
            ..shape
        }],
    ] {
        assert_eq!(crop(None, shapes).error(), invalid(""));
    }
    for widths in [vec![0], vec![1; 17]] {
        let request = GeneratePageVariantsRequest {
            image: photo.clone(),
            widths,
            ..Default::default()
        };
        assert_eq!(make(service.address, &request).error(), invalid(""));
    }
}

#[test]
fn a_master_comes_with_the_variants_when_it_is_asked_for() {
    let service = Process::start(&[]);
    let image = fixture("hdr/hlg-10bit.png");
    let crop = CropRect {
        x: 8,
        y: 4,
        width: 20,
        height: 30,
        ..Default::default()
    };
    for with_master in [false, true] {
        let request = GeneratePageVariantsRequest {
            image: image.clone(),
            with_master,
            ..Default::default()
        };
        let page: GeneratePageVariantsResponse = make(service.address, &request).message();
        let request = CropImageRequest {
            image: image.clone(),
            crop: crop.clone().into(),
            shapes: vec![VariantShape {
                format: VariantFormat::VARIANT_FORMAT_JPEG.into(),
                ..Default::default()
            }],
            with_master,
            ..Default::default()
        };
        let cropped: CropImageResponse = make(service.address, &request).message();

        for master in [page.master, cropped.master] {
            let master = master.into_option();
            assert_eq!(master.is_some(), with_master);
            if let Some(master) = master {
                let size = (master.width, master.height);
                assert_eq!((&*master.content_type, size), ("image/jxl", (64, 48)));
                assert!(master.image.starts_with(b"\xff\x0a"));
            }
        }
        let whole = CropRect {
            width: 64,
            height: 48,
            ..Default::default()
        };
        assert_eq!(page.variants[0].part.as_option(), Some(&whole));
        assert_eq!(cropped.variants[0].part.as_option(), Some(&crop));
    }
}

#[test]
fn a_part_of_a_master_is_converted_by_the_policy_asked_for() {
    let service = Process::start(&[]);
    let master = fixture("hdr/hlg-10bit.png");
    let request = ConvertMasterRequest {
        master: master.clone(),
        content_type: "image/png".into(),
        part: CropRect {
            x: 8,
            y: 4,
            width: 40,
            height: 30,
            ..Default::default()
        }
        .into(),
        width: 20,
        height: 15,
        quality: 80,
        policy_version: RENDITION_POLICY_VERSION,
        ..Default::default()
    };
    let made: ConvertMasterResponse = make(service.address, &request).message();
    let cut = Cut {
        part: Rect {
            x: 8,
            y: 4,
            width: 40,
            height: 30,
        },
        width: NonZeroU32::new(20).expect("not zero"),
        height: NonZeroU32::new(15).expect("not zero"),
        quality: Quality::new(80),
        puzzle_seed: None,
    };
    let expected = render_part(
        &master,
        "image/png",
        &cut,
        &Limits::default(),
        &Cancellation::default(),
    );
    assert_eq!(made.content_type, "image/avif");
    assert!(made.image == expected.expect("a rendition").bytes);

    let invalid = "invalid_argument";
    let outside = CropRect {
        x: 25,
        width: 40,
        height: 30,
        ..Default::default()
    };
    for (request, code, reason) in [
        (
            ConvertMasterRequest {
                policy_version: RENDITION_POLICY_VERSION + 1,
                ..request.clone()
            },
            "failed_precondition",
            "POLICY_VERSION_MISMATCH",
        ),
        (
            ConvertMasterRequest {
                master: fixture("hdr/srgb.png"),
                ..request.clone()
            },
            invalid,
            "UNSUPPORTED_CONVERSION",
        ),
        (
            ConvertMasterRequest {
                part: outside.into(),
                ..request.clone()
            },
            invalid,
            "INVALID_CROP",
        ),
        (
            ConvertMasterRequest {
                part: None.into(),
                ..request.clone()
            },
            invalid,
            "",
        ),
        (
            ConvertMasterRequest {
                width: 41,
                ..request.clone()
            },
            invalid,
            "",
        ),
        (
            ConvertMasterRequest {
                height: 0,
                ..request.clone()
            },
            invalid,
            "",
        ),
        (
            ConvertMasterRequest {
                quality: 101,
                ..request
            },
            invalid,
            "",
        ),
    ] {
        let error = make(service.address, &request).error();
        assert_eq!(error, (code.into(), reason.into()));
    }
}

/// The variants of a page are made one after the other from a page decoded
/// once, so they take less than the bound of one conversion.
#[test]
fn the_variants_of_a_large_page_stay_within_the_memory_of_one_conversion() {
    const SIDE: u32 = 5000;

    let service = Process::start(&[("PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY", "1")]);
    let request = GeneratePageVariantsRequest {
        image: png(SIDE),
        widths: vec![480, 960, 1440, SIDE - 1],
        ..Default::default()
    };
    let made: GeneratePageVariantsResponse = make(service.address, &request).message();
    assert_eq!(made.variants.len(), 5);

    // The page, its largest variant, and what a resize holds between its two
    // passes, at three bytes a pixel each.
    let bound = u64::from(SIDE) * u64::from(SIDE) * 12 + (64 << 20);
    let peak = service.peak_memory();
    println!("peak {} MiB of {} MiB", peak >> 20, bound >> 20);
    assert!(peak < bound, "{peak} bytes held, past {bound}");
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
    let request = InspectImageRequest {
        image: photo,
        ..Default::default()
    };
    assert_eq!(make(service.address, &request).status, 200);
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
    assert_eq!(count(&trace), 6, "each request, its wait, and its work");
    assert_eq!(count(&parent), 2, "a request alone is the caller's child");
    assert!(count(b"publira-image-processor") > 0);
    assert!(count(b"POST /publira.image.v1.ImageConverterService/ConvertImage") > 0);
    assert!(count(b"POST /publira.image.v1.ImageVariantService/InspectImage") > 0);
    assert!(count(b"wait for a codec slot") > 0);
    assert_eq!(count(b"/readyz"), 0, "a health check is not traced");
}
