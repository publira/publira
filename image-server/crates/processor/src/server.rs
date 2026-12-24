//! Listens, and stops within a bound.

use std::future::Future;
use std::io;
use std::pin::Pin;
use std::time::Duration;

use axum::Router;
use axum::serve::Listener;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, watch};
use tokio::time::sleep;
use tokio_io_timeout::TimeoutStream;

/// How long a stopping service goes on with the requests it holds, and then
/// how long it takes to refuse those that are left. Together with the flush of
/// the spans they stay under the 30 seconds `publira server` stops within.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Grace {
    pub(crate) finish: Duration,
    pub(crate) refuse: Duration,
}

impl Default for Grace {
    fn default() -> Self {
        Self {
            finish: Duration::from_secs(24),
            refuse: Duration::from_secs(2),
        }
    }
}

/// Serves `router` until `stop` resolves, then takes no more connections and
/// ends once every request it holds is answered or `grace` has run out.
pub(crate) async fn serve(
    listener: TcpListener,
    router: Router,
    write_timeout: Duration,
    stop: impl Future<Output = ()> + Send + 'static,
    refusing: watch::Sender<bool>,
    grace: Grace,
) -> io::Result<()> {
    let (stopping, stopped) = oneshot::channel();
    let listener = Bounded {
        listener,
        write_timeout,
    };
    let server = axum::serve(listener, router).with_graceful_shutdown(async move {
        stop.await;
        tracing::info!("stopping");
        let _ = stopping.send(());
    });
    let expired = async {
        if stopped.await.is_err() {
            std::future::pending::<()>().await;
        }
        sleep(grace.finish).await;
        tracing::warn!("refusing the requests that did not finish in time");
        refusing.send_replace(true);
        sleep(grace.refuse).await;
    };
    tokio::select! {
        result = server => result,
        () = expired => {
            tracing::warn!("closing the connections that are left");
            Ok(())
        }
    }
}

/// Gives up on a connection whose peer has stopped reading, which would
/// otherwise keep a rendition in memory, and its request's place, for good.
struct Bounded {
    listener: TcpListener,
    write_timeout: Duration,
}

impl Listener for Bounded {
    type Io = Pin<Box<TimeoutStream<TcpStream>>>;
    type Addr = std::net::SocketAddr;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        let (stream, address) = Listener::accept(&mut self.listener).await;
        let mut stream = TimeoutStream::new(stream);
        stream.set_write_timeout(Some(self.write_timeout));
        (Box::pin(stream), address)
    }

    fn local_addr(&self) -> io::Result<Self::Addr> {
        self.listener.local_addr()
    }
}
