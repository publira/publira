//! What the Connect services of `publira.image.v1` share, the service
//! `ImageConverterService`, and the health checks beside them.

use std::future::pending;
use std::num::NonZeroU32;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, HttpBody};
use axum::extract::{Request, State};
use axum::http::header;
use axum::middleware::{Next, from_fn_with_state};
use axum::response::Response;
use axum::routing::{any_service, get};
use bytes::Bytes;
use connectrpc::{
    ConnectError, ConnectRpcService, DeadlinePolicy, RequestContext, ServiceRequest, ServiceResult,
};
use http_body_util::BodyExt;
use publira_image_codec::{
    Cancellation, Converted, Cut, Error, Limits, OutputFormat, PUZZLE_VERSION, Puzzle, Quality,
    RENDITION_POLICY_VERSION, Rect, Transform, render_part,
};
use tokio::runtime::Handle;
use tokio::sync::watch;
use tokio::time::timeout;

use crate::config::Config;
use crate::connect::publira::image::v1::{
    IMAGE_CONVERTER_SERVICE_CONVERT_IMAGE_SPEC, IMAGE_CONVERTER_SERVICE_CONVERT_MASTER_SPEC,
    IMAGE_VARIANT_SERVICE_CROP_IMAGE_SPEC, IMAGE_VARIANT_SERVICE_GENERATE_PAGE_VARIANTS_SPEC,
    IMAGE_VARIANT_SERVICE_INSPECT_IMAGE_SPEC, IMAGE_VARIANT_SERVICE_RENDER_EPISODE_PREVIEW_SPEC,
    ImageConverterService, ImageConverterServiceExt, ImageVariantServiceExt,
};
use crate::error::Refusal;
use crate::proto::publira::image::v1::{
    self as proto, ConvertImageRequest, ConvertImageResponse, ConvertMasterRequest,
    ConvertMasterResponse,
};
use crate::slots::{JobError, Place, Slots};
use crate::telemetry::RequestSpan;

const NO_STORE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "no-store")];

/// How long the rest of a refused request is read for.
const DISCARD_TIMEOUT: Duration = Duration::from_secs(5);

/// What a request may hold beside its original.
const MESSAGE_OVERHEAD_BYTES: usize = 64 << 10;

/// [`publira_image_codec::convert`], or what a test puts in its place.
pub(crate) type Convert = dyn Fn(&[u8], &str, &Transform, &Limits, &Cancellation) -> Result<Converted, Error>
    + Send
    + Sync;

pub(crate) struct Service {
    slots: Slots,
    pub(crate) limits: Limits,
    max_message_bytes: usize,
    request_timeout: Duration,
    convert: Arc<Convert>,
    /// Turns true when a stopping service gives up on the requests it holds.
    refusing: watch::Receiver<bool>,
}

impl Service {
    pub(crate) fn new(
        config: &Config,
        convert: Arc<Convert>,
        refusing: watch::Receiver<bool>,
    ) -> Self {
        let max_original_bytes = config.max_original_bytes.get();
        Self {
            slots: Slots::new(config.concurrency.get(), config.queue_depth),
            limits: Limits {
                input_bytes: max_original_bytes as u64,
                ..Limits::default()
            },
            max_message_bytes: max_original_bytes.saturating_add(MESSAGE_OVERHEAD_BYTES),
            request_timeout: config.request_timeout,
            convert,
            refusing,
        }
    }

    async fn refused(&self) {
        let mut refusing = self.refusing.clone();
        if refusing.wait_for(|refusing| *refusing).await.is_err() {
            pending().await
        }
    }

    /// Runs `work` on a codec slot, once one is free, and stops it when the
    /// request is over.
    pub(crate) async fn run<T: Send + 'static>(
        &self,
        Admitted { place, span }: &Admitted,
        work: impl FnOnce(&Cancellation) -> Result<T, Error> + Send + 'static,
    ) -> Result<T, Refusal> {
        let waiting = span.child("wait for a codec slot");
        let slot = self.slots.codec().await;
        drop(waiting);

        let _converting = span.child("convert");
        let cancellation = CancelOnDrop(Cancellation::default());
        let job = {
            let (cancellation, place) = (cancellation.0.clone(), Arc::clone(place));
            move || {
                let _place = place;
                work(&cancellation)
            }
        };
        let made = slot.run(job).await.map_err(|error| match error {
            JobError::Spawn(error) => {
                Refusal::internal(format!("no thread to convert on: {error}"))
            }
            JobError::Panicked(message) => {
                Refusal::internal(format!("the conversion panicked: {message}"))
            }
        })??;
        Ok(made)
    }

    async fn converted(
        &self,
        request: ServiceRequest<'_, ConvertImageRequest>,
        admitted: &Admitted,
    ) -> Result<Converted, Refusal> {
        let transform = transform(request)?;
        let (convert, limits) = (Arc::clone(&self.convert), self.limits);
        let request = request.to_owned_view();
        self.run(admitted, move |cancellation| {
            let request = request.reborrow();
            convert(
                request.original,
                request.content_type,
                &transform,
                &limits,
                cancellation,
            )
        })
        .await
    }

    async fn rendered(
        &self,
        request: ServiceRequest<'_, ConvertMasterRequest>,
        admitted: &Admitted,
    ) -> Result<Converted, Refusal> {
        if request.policy_version != RENDITION_POLICY_VERSION {
            return Err(Refusal::policy_version_mismatch());
        }
        let cut = cut(request)?;
        let limits = self.limits;
        let request = request.to_owned_view();
        self.run(admitted, move |cancellation| {
            let request = request.reborrow();
            render_part(
                request.master,
                request.content_type,
                &cut,
                &limits,
                cancellation,
            )
        })
        .await
    }
}

#[expect(
    refining_impl_trait,
    reason = "nothing names the response types but the generated dispatcher"
)]
impl ImageConverterService for Service {
    async fn convert_image(
        &self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ConvertImageRequest>,
    ) -> ServiceResult<ConvertImageResponse> {
        let admitted = Admitted::of(&ctx);
        admitted.answer(self.converted(request, admitted).await, |converted| {
            ConvertImageResponse {
                image: converted.bytes,
                content_type: converted.content_type.into(),
                puzzle: converted.puzzle.map(puzzle_message).into(),
                ..Default::default()
            }
        })
    }

    async fn convert_master(
        &self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ConvertMasterRequest>,
    ) -> ServiceResult<ConvertMasterResponse> {
        let admitted = Admitted::of(&ctx);
        admitted.answer(self.rendered(request, admitted).await, |rendered| {
            ConvertMasterResponse {
                image: rendered.bytes,
                content_type: rendered.content_type.into(),
                puzzle: rendered.puzzle.map(puzzle_message).into(),
                ..Default::default()
            }
        })
    }
}

fn transform(request: ServiceRequest<'_, ConvertImageRequest>) -> Result<Transform, Refusal> {
    let format = match request.format.as_known() {
        Some(proto::OutputFormat::OUTPUT_FORMAT_WEBP) => OutputFormat::WebP,
        Some(proto::OutputFormat::OUTPUT_FORMAT_AVIF) => OutputFormat::Avif,
        Some(proto::OutputFormat::OUTPUT_FORMAT_JPEG_OR_PNG) => OutputFormat::JpegOrPng,
        Some(proto::OutputFormat::OUTPUT_FORMAT_UNSPECIFIED) | None => {
            return Err(Refusal::invalid_argument("format names no output format"));
        }
    };
    Ok(Transform {
        format,
        width: NonZeroU32::new(request.width),
        height: NonZeroU32::new(request.height),
        quality: quality(request.quality)?,
        puzzle_seed: request.puzzle.as_option().and_then(puzzle_seed),
    })
}

fn cut(request: ServiceRequest<'_, ConvertMasterRequest>) -> Result<Cut, Refusal> {
    let part = request.part.as_option();
    let part = part.ok_or_else(|| Refusal::invalid_argument("part names no part"))?;
    let (Some(width), Some(height)) = (
        NonZeroU32::new(request.width).filter(|width| width.get() <= part.width),
        NonZeroU32::new(request.height).filter(|height| height.get() <= part.height),
    ) else {
        return Err(Refusal::invalid_argument(
            "width and height must be from 1 to those of the part",
        ));
    };
    Ok(Cut {
        part: Rect {
            x: part.x,
            y: part.y,
            width: part.width,
            height: part.height,
        },
        width,
        height,
        quality: quality(request.quality)?,
        puzzle_seed: request.puzzle.as_option().and_then(puzzle_seed),
    })
}

/// The seed of a puzzle this service makes. One of another version is left out, so
/// that the rendition comes out whole.
fn puzzle_seed(request: &proto::PuzzleRequestView<'_>) -> Option<u64> {
    (request.version == PUZZLE_VERSION).then_some(request.seed)
}

fn puzzle_message(puzzle: Puzzle) -> proto::Puzzle {
    proto::Puzzle {
        version: PUZZLE_VERSION,
        width: puzzle.width,
        height: puzzle.height,
        tile: puzzle.tile,
        bleed: puzzle.bleed,
        columns: puzzle.columns,
        slots: puzzle.slots,
        ..Default::default()
    }
}

/// The quality a request names, where zero names none.
fn quality(quality: u32) -> Result<Option<Quality>, Refusal> {
    if quality == 0 {
        return Ok(None);
    }
    let named = u8::try_from(quality).ok().and_then(Quality::new);
    named
        .map(Some)
        .ok_or_else(|| Refusal::invalid_argument("quality must be from 1 to 100"))
}

/// Stops the conversion of a request that is over, however it ended.
struct CancelOnDrop(Cancellation);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

/// What a request is given once the service holds it.
#[derive(Clone)]
pub(crate) struct Admitted {
    place: Place,
    span: Arc<RequestSpan>,
}

impl Admitted {
    pub(crate) fn of(context: &RequestContext) -> &Self {
        context
            .extensions()
            .get()
            .expect("`hold` admits every request")
    }

    /// Answers with the message of what was made, or records why nothing was.
    pub(crate) fn answer<T, M>(
        &self,
        made: Result<T, Refusal>,
        message: impl FnOnce(T) -> M,
    ) -> ServiceResult<M> {
        match made {
            Ok(made) => connectrpc::Response::ok(message(made)),
            Err(refusal) => {
                self.span.refused(&refusal);
                Err(refusal.into())
            }
        }
    }
}

/// Gives a request its place before its body is read, so that one past the
/// queue costs no memory, and takes it back when its answer has been sent.
async fn hold(
    State((service, route)): State<(Arc<Service>, &'static str)>,
    request: Request,
    next: Next,
) -> Response {
    let (mut parts, body) = request.into_parts();
    let span = Arc::new(RequestSpan::start(route, &parts.headers));
    let body = Body::new(Discarding(Some(body)));
    let headers = parts.headers.clone();
    let refuse = |refusal: Refusal| {
        span.refused(&refusal);
        ConnectError::from(refusal)
            .into_http_response(&headers)
            .map(Body::new)
    };

    // The Connect library refuses such a request as well, without a reason.
    let length = headers.get(header::CONTENT_LENGTH);
    let length = length.and_then(|length| length.to_str().ok()?.parse::<usize>().ok());
    if length.is_some_and(|length| length > service.max_message_bytes) {
        return refuse(Refusal::image_too_large(format!(
            "the image exceeds the limit of {} input bytes",
            service.limits.input_bytes
        )));
    }
    let Some(place) = service.slots.admit() else {
        return refuse(Refusal::overloaded());
    };
    parts.extensions.insert(Admitted {
        place: Arc::clone(&place),
        span: Arc::clone(&span),
    });
    let response = tokio::select! {
        biased;
        response = next.run(Request::from_parts(parts, body)) => response,
        () = service.refused() => refuse(Refusal::shutting_down()),
    };
    span.answered(response.status());
    response.map(|body| {
        Body::new(Sending {
            body,
            _place: place,
        })
    })
}

/// The body of a request, which is read to its end even when the service
/// answers before that. Closing the connection with bytes unread would reset
/// it, and the caller, still sending, would lose the answer.
struct Discarding(Option<Body>);

impl HttpBody for Discarding {
    type Data = Bytes;
    type Error = axum::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<http_body::Frame<Bytes>, axum::Error>>> {
        let Some(body) = &mut self.0 else {
            return Poll::Ready(None);
        };
        let frame = Pin::new(body).poll_frame(context);
        if matches!(frame, Poll::Ready(None | Some(Err(_)))) {
            self.0 = None;
        }
        frame
    }

    fn is_end_stream(&self) -> bool {
        self.0.as_ref().is_none_or(HttpBody::is_end_stream)
    }

    fn size_hint(&self) -> http_body::SizeHint {
        self.0
            .as_ref()
            .map_or_else(|| http_body::SizeHint::with_exact(0), HttpBody::size_hint)
    }
}

impl Drop for Discarding {
    fn drop(&mut self) {
        let Some(mut body) = self.0.take().filter(|body| !body.is_end_stream()) else {
            return;
        };
        if let Ok(runtime) = Handle::try_current() {
            runtime.spawn(timeout(DISCARD_TIMEOUT, async move {
                while let Some(Ok(_)) = body.frame().await {}
            }));
        }
    }
}

/// An answer on its way to the caller, which keeps the place of its request
/// until the last byte has been handed to the connection.
struct Sending {
    body: Body,
    _place: Place,
}

impl HttpBody for Sending {
    type Data = Bytes;
    type Error = axum::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<http_body::Frame<Bytes>, axum::Error>>> {
        Pin::new(&mut self.body).poll_frame(context)
    }

    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }

    fn size_hint(&self) -> http_body::SizeHint {
        self.body.size_hint()
    }
}

pub(crate) fn router(service: Arc<Service>) -> Router {
    let limits = connectrpc::Limits::default()
        .with_max_request_body_size(service.max_message_bytes)
        .with_max_message_size(service.max_message_bytes);
    let deadline = DeadlinePolicy::new()
        .with_default_timeout(service.request_timeout)
        .with_max(service.request_timeout);
    let procedures = connectrpc::Router::new();
    let procedures = ImageConverterServiceExt::register(Arc::clone(&service), procedures);
    let procedures = ImageVariantServiceExt::register(Arc::clone(&service), procedures);
    let procedures = ConnectRpcService::new(procedures)
        .with_limits(limits)
        .with_deadline_policy(deadline);

    [
        IMAGE_CONVERTER_SERVICE_CONVERT_IMAGE_SPEC,
        IMAGE_CONVERTER_SERVICE_CONVERT_MASTER_SPEC,
        IMAGE_VARIANT_SERVICE_INSPECT_IMAGE_SPEC,
        IMAGE_VARIANT_SERVICE_GENERATE_PAGE_VARIANTS_SPEC,
        IMAGE_VARIANT_SERVICE_CROP_IMAGE_SPEC,
        IMAGE_VARIANT_SERVICE_RENDER_EPISODE_PREVIEW_SPEC,
    ]
    .into_iter()
    .fold(Router::new(), |router, spec| {
        let hold = from_fn_with_state((Arc::clone(&service), spec.procedure), hold);
        router.route(spec.procedure, any_service(procedures.clone()).layer(hold))
    })
    .route("/livez", get(async || (NO_STORE, "ok")))
    .route(
        "/readyz",
        get(async || {
            let json = [(header::CONTENT_TYPE, "application/json")];
            (NO_STORE, json, r#"{"status":"ok","checks":{}}"#)
        }),
    )
}
