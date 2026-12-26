//! Bounds the requests the service holds and the conversions it runs.

use std::any::Any;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::{io, thread};

use tokio::sync::{OwnedSemaphorePermit, Semaphore, oneshot};

/// A request's place among those the service holds. It is shared by whatever
/// still keeps the memory of that request: the original while a codec reads
/// it, and the rendition until it has been sent.
pub(crate) type Place = Arc<OwnedSemaphorePermit>;

/// The right to run one conversion.
pub(crate) struct CodecSlot {
    _permit: OwnedSemaphorePermit,
}

pub(crate) struct Slots {
    places: Arc<Semaphore>,
    codec: Arc<Semaphore>,
}

#[derive(Debug)]
pub(crate) enum JobError {
    /// No thread could be started.
    Spawn(io::Error),
    Panicked(String),
}

impl Slots {
    pub(crate) fn new(concurrency: u32, queue_depth: u32) -> Self {
        Self {
            places: Arc::new(Semaphore::new(concurrency as usize + queue_depth as usize)),
            codec: Arc::new(Semaphore::new(concurrency as usize)),
        }
    }

    /// Takes a place, or `None` at once when every one is taken.
    pub(crate) fn admit(&self) -> Option<Place> {
        Arc::clone(&self.places)
            .try_acquire_owned()
            .ok()
            .map(Arc::new)
    }

    /// Waits for a codec slot, first come, first served.
    pub(crate) async fn codec(&self) -> CodecSlot {
        let permit = Arc::clone(&self.codec).acquire_owned().await;
        CodecSlot {
            _permit: permit.expect("the semaphore is never closed"),
        }
    }
}

impl CodecSlot {
    /// Runs `job` on a thread of its own, which keeps the slot until the job
    /// is over, whether or not anyone still waits for it: a native codec
    /// cannot be interrupted everywhere, and a slot given up before its thread
    /// is done would let more conversions run than there are slots.
    pub(crate) async fn run<T: Send + 'static>(
        self,
        job: impl FnOnce() -> T + Send + 'static,
    ) -> Result<T, JobError> {
        let (sender, receiver) = oneshot::channel();
        thread::Builder::new()
            .name("codec".into())
            .spawn(move || {
                let result = catch_unwind(AssertUnwindSafe(job))
                    .map_err(|panic| JobError::Panicked(message(panic.as_ref())));
                drop(self);
                // Nobody is left to tell when the request has ended.
                let _ = sender.send(result);
            })
            .map_err(JobError::Spawn)?;
        receiver.await.expect("the thread always answers")
    }
}

fn message(panic: &(dyn Any + Send)) -> String {
    panic
        .downcast_ref::<&str>()
        .map(ToString::to_string)
        .or_else(|| panic.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "a panic without a message".into())
}
