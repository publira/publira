//! The image processing service: converts the images it is sent, and reaches
//! for nothing itself.

mod config;
mod error;
mod logging;
mod server;
mod service;
mod slots;
mod telemetry;
#[cfg(test)]
mod tests;

use std::env;
use std::error::Error;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use tokio::net::TcpListener;
use tokio::signal::unix::{SignalKind, signal};
use tokio::sync::watch;

use config::Config;
use server::Grace;
use service::Service;

/// How long the last spans are given to reach the collector.
const FLUSH_TIMEOUT: Duration = Duration::from_secs(3);

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("publira-image-processor: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), Box<dyn Error>> {
    let lookup = |name: &str| env::var(name).ok();
    logging::install(lookup)?;
    let config = Config::read(lookup)?;
    let runtime = tokio::runtime::Runtime::new()?;
    let tracing = telemetry::install(runtime.handle())?;

    let served = runtime.block_on(listen(config));
    if let Some(provider) = tracing
        && let Err(error) = provider.shutdown_with_timeout(FLUSH_TIMEOUT)
    {
        tracing::warn!(%error, "the last spans were not exported");
    }
    runtime.shutdown_background();
    served
}

async fn listen(config: Config) -> Result<(), Box<dyn Error>> {
    let mut interrupt = signal(SignalKind::interrupt())?;
    let mut terminate = signal(SignalKind::terminate())?;
    let stop = async move {
        tokio::select! {
            _ = interrupt.recv() => {}
            _ = terminate.recv() => {}
        }
    };

    let (refusing, refused) = watch::channel(false);
    let convert = Arc::new(publira_image_codec::convert);
    let service = Arc::new(Service::new(&config, convert, refused));
    let listener = TcpListener::bind(config.address).await?;
    tracing::info!(
        address = %listener.local_addr()?,
        concurrency = config.concurrency,
        queue_depth = config.queue_depth,
        max_body_bytes = config.max_body_bytes,
        request_timeout = ?config.request_timeout,
        "listening"
    );
    server::serve(
        listener,
        service::router(service),
        config.request_timeout,
        stop,
        refusing,
        Grace::default(),
    )
    .await?;
    Ok(())
}
