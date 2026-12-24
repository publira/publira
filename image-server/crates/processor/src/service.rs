//! The Connect service `publira.image.v1.ImageConverterService`, and the health
//! checks beside it.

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
    Cancellation, Converted, Error, Limits, OutputFormat, Quality, Transform,
};
use tokio::runtime::Handle;
use tokio::sync::watch;
use tokio::time::timeout;

use crate::config::Config;
use crate::connect::publira::image::v1::{
    IMAGE_CONVERTER_SERVICE_CONVERT_IMAGE_SPEC, ImageConverterService, ImageConverterServiceExt,
};
use crate::error::Refusal;
use crate::proto::publira::image::v1::{self as proto, ConvertImageRequest, ConvertImageResponse};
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
    limits: Limits,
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

    async fn converted(
        &self,
        request: ServiceRequest<'_, ConvertImageRequest>,
        Admitted { place, span }: &Admitted,
    ) -> Result<Converted, Refusal> {
        let transform = transform(request)?;

        let waiting = span.child("wait for a codec slot");
        let slot = self.slots.codec().await;
        drop(waiting);

        let _converting = span.child("convert");
        let cancellation = CancelOnDrop(Cancellation::default());
        let job = {
            let (convert, limits) = (Arc::clone(&self.convert), self.limits);
            let (cancellation, place) = (cancellation.0.clone(), Arc::clone(place));
            let request = request.to_owned_view();
            move || {
                let _place = place;
                let request = request.reborrow();
                convert(
                    request.original,
                    request.content_type,
                    &transform,
                    &limits,
                    &cancellation,
                )
            }
        };
        let converted = slot.run(job).await.map_err(|error| match error {
            JobError::Spawn(error) => {
                Refusal::internal(format!("no thread to convert on: {error}"))
            }
            JobError::Panicked(message) => {
                Refusal::internal(format!("the conversion panicked: {message}"))
            }
        })??;
        Ok(converted)
    }
}

impl ImageConverterService for Service {
    #[expect(
        refining_impl_trait,
        reason = "nothing names the response type but the generated dispatcher"
    )]
    async fn convert_image(
        &self,
        ctx: RequestContext,
        request: ServiceRequest<'_, ConvertImageRequest>,
    ) -> ServiceResult<ConvertImageResponse> {
        let admitted = ctx
            .extensions()
            .get::<Admitted>()
            .expect("`hold` admits every request");
        match self.converted(request, admitted).await {
            Ok(converted) => connectrpc::Response::ok(ConvertImageResponse {
                image: converted.bytes,
                content_type: converted.format.content_type().into(),
                ..Default::default()
            }),
            Err(refusal) => {
                admitted.span.refused(&refusal);
                Err(refusal.into())
            }
        }
    }
}

fn transform(request: ServiceRequest<'_, ConvertImageRequest>) -> Result<Transform, Refusal> {
    let format = match request.format.as_known() {
        Some(proto::OutputFormat::OUTPUT_FORMAT_WEBP) => OutputFormat::WebP,
        Some(proto::OutputFormat::OUTPUT_FORMAT_AVIF) => OutputFormat::Avif,
        Some(proto::OutputFormat::OUTPUT_FORMAT_UNSPECIFIED) | None => {
            return Err(Refusal::invalid_argument("format names no output format"));
        }
    };
    let quality = match request.quality {
        0 => None,
        quality => Some(
            u8::try_from(quality)
                .ok()
                .and_then(Quality::new)
                .ok_or_else(|| Refusal::invalid_argument("quality must be from 1 to 100"))?,
        ),
    };
    Ok(Transform {
        format,
        width: NonZeroU32::new(request.width),
        height: NonZeroU32::new(request.height),
        quality,
    })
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
struct Admitted {
    place: Place,
    span: Arc<RequestSpan>,
}

/// Gives a request its place before its body is read, so that one past the
/// queue costs no memory, and takes it back when its answer has been sent.
async fn hold(State(service): State<Arc<Service>>, request: Request, next: Next) -> Response {
    let (mut parts, body) = request.into_parts();
    let span = Arc::new(RequestSpan::start(&parts.headers));
    let body = Body::new(Discarding(Some(body)));
    let headers = parts.headers.clone();
    let refuse = |refusal: Refusal| {
        span.refused(&refusal);
        ConnectError::from(refusal)
            .into_http_response(&headers)
            .map(Body::new)
    };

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
    let converter =
        ConnectRpcService::new(Arc::clone(&service).register(connectrpc::Router::new()))
            .with_limits(limits)
            .with_deadline_policy(deadline);

    Router::new()
        .route(
            IMAGE_CONVERTER_SERVICE_CONVERT_IMAGE_SPEC.procedure,
            any_service(converter).layer(from_fn_with_state(service, hold)),
        )
        .route("/livez", get(async || (NO_STORE, "ok")))
        .route(
            "/readyz",
            get(async || {
                let json = [(header::CONTENT_TYPE, "application/json")];
                (NO_STORE, json, r#"{"status":"ok","checks":{}}"#)
            }),
        )
}
