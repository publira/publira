//! The HTTP API: `POST /v1/convert`, `/livez`, and `/readyz`.

use std::future::pending;
use std::num::NonZeroU32;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, Request, State};
use axum::http::{HeaderMap, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use bytes::Bytes;
use http_body_util::BodyExt;
use publira_image_codec::{
    Cancellation, Converted, Error, Limits, OutputFormat, Quality, Transform,
};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::watch;
use tokio::time::{sleep, timeout};

use crate::config::Config;
use crate::error::Refusal;
use crate::slots::{JobError, Place, Slots};
use crate::telemetry::RequestSpan;

const NO_STORE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "no-store")];

/// How long the rest of a refused request is read for.
const DISCARD_TIMEOUT: Duration = Duration::from_secs(5);

/// [`publira_image_codec::convert`], or what a test puts in its place.
pub(crate) type Convert = dyn Fn(&[u8], &str, &Transform, &Limits, &Cancellation) -> Result<Converted, Error>
    + Send
    + Sync;

pub(crate) struct Service {
    slots: Slots,
    limits: Limits,
    max_body_bytes: usize,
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
        let max_body_bytes = config.max_body_bytes.get();
        Self {
            slots: Slots::new(config.concurrency.get(), config.queue_depth),
            limits: Limits {
                input_bytes: max_body_bytes as u64,
                ..Limits::default()
            },
            max_body_bytes,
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

    async fn convert(
        &self,
        query: Result<Query<Parameters>, QueryRejection>,
        headers: &HeaderMap,
        body: &mut Body,
        span: &RequestSpan,
    ) -> Result<Rendition, Refusal> {
        let Query(parameters) =
            query.map_err(|rejection| Refusal::invalid_request(rejection.body_text()))?;
        let transform = parameters.transform()?;
        let content_type = headers
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_owned();

        // Before the body is read, so that a request past the queue costs no
        // memory.
        let place = self.slots.admit().ok_or_else(Refusal::overloaded)?;
        let original = read(headers, body, self.max_body_bytes).await?;

        let waiting = span.child("wait for a codec slot");
        let slot = self.slots.codec().await;
        drop(waiting);

        let _converting = span.child("convert");
        let cancellation = CancelOnDrop(Cancellation::default());
        let job = {
            let (convert, limits) = (Arc::clone(&self.convert), self.limits);
            let (cancellation, place) = (cancellation.0.clone(), Arc::clone(&place));
            move || {
                let _place = place;
                convert(&original, &content_type, &transform, &limits, &cancellation)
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
        Ok(Rendition {
            converted,
            _place: place,
        })
    }
}

/// Stops the conversion of a request that is over, however it ended.
struct CancelOnDrop(Cancellation);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

/// A rendition on its way to the caller, which keeps its place until the last
/// byte has been handed to the connection.
struct Rendition {
    converted: Converted,
    _place: Place,
}

impl AsRef<[u8]> for Rendition {
    fn as_ref(&self) -> &[u8] {
        &self.converted.bytes
    }
}

impl IntoResponse for Rendition {
    fn into_response(self) -> Response {
        let content_type = self.converted.format.content_type();
        (
            [(header::CONTENT_TYPE, content_type)],
            Bytes::from_owner(self),
        )
            .into_response()
    }
}

/// The query of `POST /v1/convert`. A parameter this release does not know is
/// refused: a rendition made without what it asks for would look like one
/// made with it.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Parameters {
    format: Format,
    width: Option<NonZeroU32>,
    height: Option<NonZeroU32>,
    quality: Option<u8>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Format {
    WebP,
    Avif,
}

impl Parameters {
    fn transform(&self) -> Result<Transform, Refusal> {
        let quality = self
            .quality
            .map(|quality| {
                Quality::new(quality)
                    .ok_or_else(|| Refusal::invalid_request("quality must be from 1 to 100"))
            })
            .transpose()?;
        Ok(Transform {
            format: match self.format {
                Format::WebP => OutputFormat::WebP,
                Format::Avif => OutputFormat::Avif,
            },
            width: self.width,
            height: self.height,
            quality,
        })
    }
}

/// Reads the original, holding no more than `maximum` bytes of it.
async fn read(headers: &HeaderMap, body: &mut Body, maximum: usize) -> Result<Vec<u8>, Refusal> {
    let declared = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok()?.parse::<usize>().ok())
        .unwrap_or_default();
    if declared > maximum {
        return Err(Refusal::body_too_large(maximum));
    }
    let mut original = Vec::with_capacity(declared);
    while let Some(frame) = body.frame().await {
        let frame = frame.map_err(|error| {
            Refusal::invalid_request(format!("the request body could not be read: {error}"))
        })?;
        let Ok(data) = frame.into_data() else {
            continue;
        };
        if data.len() > maximum - original.len() {
            return Err(Refusal::body_too_large(maximum));
        }
        original.extend_from_slice(&data);
    }
    Ok(original)
}

/// Reads what is left of a refused request and keeps none of it. Closing the
/// connection with bytes unread would reset it, and the caller, still sending,
/// would lose the answer.
async fn discard(mut body: Body) {
    let _ = timeout(DISCARD_TIMEOUT, async {
        while let Some(Ok(_)) = body.frame().await {}
    })
    .await;
}

async fn convert(
    State(service): State<Arc<Service>>,
    query: Result<Query<Parameters>, QueryRejection>,
    request: Request,
) -> Response {
    let (parts, mut body) = request.into_parts();
    let span = RequestSpan::start(&parts.headers);
    let result = tokio::select! {
        biased;
        result = service.convert(query, &parts.headers, &mut body, &span) => result,
        () = sleep(service.request_timeout) => Err(Refusal::deadline_exceeded()),
        () = service.refused() => Err(Refusal::shutting_down()),
    };
    match result {
        Ok(rendition) => {
            span.succeeded(rendition.converted.bytes.len());
            rendition.into_response()
        }
        Err(refusal) => {
            span.refused(&refusal);
            tokio::spawn(discard(body));
            refusal.into_response()
        }
    }
}

pub(crate) fn router(service: Arc<Service>) -> Router {
    Router::new()
        .route("/v1/convert", post(convert))
        .route("/livez", get(async || (NO_STORE, "ok")))
        .route(
            "/readyz",
            get(async || (NO_STORE, Json(json!({ "status": "ok", "checks": {} })))),
        )
        .fallback(async || Refusal::not_found())
        .method_not_allowed_fallback(async || Refusal::method_not_allowed())
        .with_state(service)
}
