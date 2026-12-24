//! OpenTelemetry tracing, configured as `server/internal/tracing` is: off
//! until `PUBLIRA_TRACING_ENABLED` turns it on, with the exporter, the sampler,
//! and the resource taken from the variables of the OpenTelemetry SDK.

use std::env;
use std::fmt::Debug;
use std::sync::OnceLock;
use std::time::Duration;

use async_trait::async_trait;
use axum::http::{HeaderMap, Request, Response, StatusCode};
use bytes::Bytes;
use hyper_rustls::HttpsConnectorBuilder;
use opentelemetry::global::{self, BoxedSpan};
use opentelemetry::trace::{SpanKind, Status, TraceContextExt, TraceId, Tracer};
use opentelemetry::{Context, KeyValue};
use opentelemetry_http::hyper::HyperClient;
use opentelemetry_http::{HeaderExtractor, HttpClient, HttpError};
use opentelemetry_otlp::{Protocol, SpanExporter, WithExportConfig, WithHttpConfig};
use opentelemetry_sdk::Resource;
use opentelemetry_sdk::propagation::TraceContextPropagator;
use opentelemetry_sdk::resource::{EnvResourceDetector, TelemetryResourceDetector};
use opentelemetry_sdk::trace::{Sampler, SdkTracerProvider};
use tokio::runtime::Handle;

use crate::config::InvalidVariable;
use crate::connect::publira::image::v1::IMAGE_CONVERTER_SERVICE_CONVERT_IMAGE_SPEC;
use crate::error::Refusal;

/// `publira server` reports its image routes as `publira-image-server`.
pub(crate) const SERVICE_NAME: &str = "publira-image-processor";

const ROUTE: &str = IMAGE_CONVERTER_SERVICE_CONVERT_IMAGE_SPEC.procedure;

/// The share of root spans sampled outside development, as in
/// `server/internal/tracing`.
const PRODUCTION_SAMPLE_RATIO: f64 = 0.1;

const EXPORT_TIMEOUT: Duration = Duration::from_secs(10);

fn variable(name: &str) -> Option<String> {
    let value = env::var(name).ok()?;
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

/// Installs the tracer provider when tracing is on. The caller shuts it down
/// for the last spans to be exported.
pub(crate) fn install(
    runtime: &Handle,
) -> Result<Option<SdkTracerProvider>, Box<dyn std::error::Error>> {
    let enabled = variable("PUBLIRA_TRACING_ENABLED")
        .is_some_and(|value| matches!(value.to_lowercase().as_str(), "1" | "t" | "true"));
    if !enabled {
        return Ok(None);
    }

    let builder = SdkTracerProvider::builder();
    let builder = match variable("OTEL_TRACES_EXPORTER").as_deref() {
        None | Some("otlp") => builder.with_batch_exporter(otlp_exporter(runtime)?),
        Some("console") => {
            builder.with_simple_exporter(opentelemetry_stdout::SpanExporter::default())
        }
        Some("none") => return Ok(None),
        Some(value) => {
            return Err(InvalidVariable {
                name: "OTEL_TRACES_EXPORTER".into(),
                value: value.into(),
                expected: "otlp, console, or none",
            }
            .into());
        }
    };

    let environment = variable("PUBLIRA_DEPLOYMENT_ENVIRONMENT")
        .map_or_else(|| "development".into(), |value| value.to_lowercase());
    let builder = if variable("OTEL_TRACES_SAMPLER").is_some() {
        builder
    } else {
        let root = if environment == "development" {
            Sampler::AlwaysOn
        } else {
            Sampler::TraceIdRatioBased(PRODUCTION_SAMPLE_RATIO)
        };
        builder.with_sampler(Sampler::ParentBased(Box::new(root)))
    };
    let provider = builder.with_resource(resource(environment)).build();

    global::set_text_map_propagator(TraceContextPropagator::new());
    global::set_tracer_provider(provider.clone());
    Ok(Some(provider))
}

fn resource(environment: String) -> Resource {
    let builder = Resource::builder_empty()
        .with_service_name(SERVICE_NAME)
        .with_attribute(KeyValue::new("deployment.environment.name", environment))
        // After the defaults, so that OTEL_RESOURCE_ATTRIBUTES wins over them.
        .with_detectors(&[
            Box::new(TelemetryResourceDetector),
            Box::new(EnvResourceDetector::new()),
        ]);
    match variable("OTEL_SERVICE_NAME") {
        Some(name) => builder.with_service_name(name),
        None => builder,
    }
    .build()
}

fn otlp_exporter(runtime: &Handle) -> Result<SpanExporter, Box<dyn std::error::Error>> {
    for name in [
        "OTEL_EXPORTER_OTLP_TRACES_PROTOCOL",
        "OTEL_EXPORTER_OTLP_PROTOCOL",
    ] {
        if let Some(value) = variable(name) {
            if value == "http/protobuf" {
                break;
            }
            return Err(InvalidVariable {
                name: name.into(),
                value,
                expected: "http/protobuf",
            }
            .into());
        }
    }
    let timeout = [
        "OTEL_EXPORTER_OTLP_TRACES_TIMEOUT",
        "OTEL_EXPORTER_OTLP_TIMEOUT",
    ]
    .into_iter()
    .find_map(variable)
    .and_then(|value| value.parse().ok())
    .map_or(EXPORT_TIMEOUT, Duration::from_millis);

    let exporter = SpanExporter::builder()
        .with_http()
        .with_protocol(Protocol::HttpBinary);
    #[expect(
        deprecated,
        reason = "ring lacks post-quantum key exchange, which spans do not need, and the \
                  provider that has it compiles one more C library"
    )]
    let provider = rustls::crypto::ring::default_provider();
    let exporter = match HttpsConnectorBuilder::new().with_provider_and_native_roots(provider) {
        Ok(connector) => {
            let connector = connector.https_or_http().enable_http1().build();
            exporter.with_http_client(OnRuntime {
                client: HyperClient::new(connector, timeout, None),
                runtime: runtime.clone(),
            })
        }
        // An image without root certificates still reaches a collector over
        // plain HTTP.
        Err(error) => {
            tracing::warn!(%error, "no root certificates: spans are exported over http only");
            exporter.with_http_client(OnRuntime {
                client: HyperClient::with_default_connector(timeout, None),
                runtime: runtime.clone(),
            })
        }
    };
    Ok(exporter.build()?)
}

/// Sends each request on the Tokio runtime: the batch processor exports from a
/// thread of its own, where a hyper client finds no reactor.
#[derive(Debug)]
struct OnRuntime<C> {
    client: C,
    runtime: Handle,
}

#[async_trait]
impl<C: HttpClient + Clone + 'static> HttpClient for OnRuntime<C> {
    async fn send_bytes(&self, request: Request<Bytes>) -> Result<Response<Bytes>, HttpError> {
        let client = self.client.clone();
        self.runtime
            .spawn(async move { client.send_bytes(request).await })
            .await?
    }
}

/// The span of one conversion request, a child of the caller's. It ends when
/// it is dropped, whether the request was answered or the caller hung up.
pub(crate) struct RequestSpan {
    context: Context,
    refused: OnceLock<()>,
}

impl RequestSpan {
    pub(crate) fn start(headers: &HeaderMap) -> Self {
        let caller = global::get_text_map_propagator(|propagator| {
            propagator.extract(&HeaderExtractor(headers))
        });
        let tracer = global::tracer(SERVICE_NAME);
        let span = tracer
            .span_builder(format!("POST {ROUTE}"))
            .with_kind(SpanKind::Server)
            .with_attributes([
                KeyValue::new("http.request.method", "POST"),
                KeyValue::new("http.route", ROUTE),
                KeyValue::new("url.path", ROUTE),
            ])
            .start_with_context(&tracer, &caller);
        Self {
            context: caller.with_span(span),
            refused: OnceLock::new(),
        }
    }

    pub(crate) fn child(&self, name: &'static str) -> BoxedSpan {
        global::tracer(SERVICE_NAME).start_with_context(name, &self.context)
    }

    /// Records the status of the answer. One that is an error `refused` has not
    /// recorded comes from the Connect library: a request past its lifetime, or
    /// one it could not read.
    pub(crate) fn answered(&self, status: StatusCode) {
        self.context.span().set_attribute(KeyValue::new(
            "http.response.status_code",
            i64::from(status.as_u16()),
        ));
        if self.refused.get().is_none() && (status.is_client_error() || status.is_server_error()) {
            let message = status.canonical_reason().unwrap_or_default();
            self.record(status.as_str(), message, status.is_server_error());
        }
    }

    pub(crate) fn refused(&self, refusal: &Refusal) {
        let _ = self.refused.set(());
        let Refusal {
            code,
            reason,
            message,
        } = refusal;
        let kind = reason.unwrap_or(code.as_str());
        self.record(kind, message, code.http_status().is_server_error());
    }

    /// Records an error on the span and in the log. An image that cannot be
    /// converted is the caller's to report.
    fn record(&self, kind: &str, message: &str, failed: bool) {
        let span = self.context.span();
        span.set_attribute(KeyValue::new("error.type", kind.to_owned()));
        let trace_id = span.span_context().trace_id();
        let trace_id = (trace_id != TraceId::INVALID).then(|| trace_id.to_string());
        if failed {
            span.set_status(Status::error(message.to_owned()));
            tracing::warn!(error = kind, trace_id, "request failed: {message}");
        } else {
            tracing::debug!(error = kind, trace_id, "request refused: {message}");
        }
    }
}
