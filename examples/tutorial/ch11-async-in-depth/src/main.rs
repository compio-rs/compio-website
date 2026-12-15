use std::{
    future::Future,
    io,
    path::Path,
    pin::{Pin, pin},
    task::{Context, Poll},
    time::Duration,
};

use compio::{
    driver::DriverType,
    fs::File,
    io::AsyncReadAt,
    runtime::Runtime,
    time::timeout,
};

// ANCHOR: driver_type
/// Reports which completion driver (`IoUring`, `IOCP`, or `Polling`) backs
/// the current Compio runtime.
pub fn active_driver() -> DriverType {
    Runtime::with_current(|rt| rt.driver_type())
}
// ANCHOR_END: driver_type

// ANCHOR: manual_future
/// A minimal hand-written `Future` that yields `remaining` times before
/// resolving, illustrating how `Future::poll` cooperates with a `Waker`.
pub struct YieldCountdown {
    remaining: usize,
}

impl YieldCountdown {
    pub fn new(remaining: usize) -> Self {
        Self { remaining }
    }
}

impl Future for YieldCountdown {
    type Output = &'static str;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if self.remaining == 0 {
            Poll::Ready("completed")
        } else {
            self.remaining -= 1;
            // Tell the executor this task is ready to be polled again.
            cx.waker().wake_by_ref();
            Poll::Pending
        }
    }
}
// ANCHOR_END: manual_future

// ANCHOR: cancellation_safety
/// Dropping an in-flight completion I/O future is memory-safe in Compio:
/// because the operation *owns* `buf`, the driver keeps `buf` alive until
/// the kernel posts the completion (or cancels it), preventing use-after-free.
pub async fn cancel_read_safely(path: &Path) -> io::Result<()> {
    let file = File::open(path).await?;
    let buf = Vec::with_capacity(4096);

    // Racing a read against a zero-duration timeout may drop the read future
    // right after submitting the SQE / overlapped request to the kernel.
    {
        let read_fut = pin!(file.read_at(buf, 0));
        let _ = timeout(Duration::ZERO, read_fut).await;
    }

    // `file.close().await` waits for any still-in-flight operations on this
    // file descriptor before closing the handle.
    file.close().await
}
// ANCHOR_END: cancellation_safety

#[compio::main]
async fn main() -> io::Result<()> {
    println!("Active Compio driver: {:?}", active_driver());
    let result = YieldCountdown::new(3).await;
    println!("Manual future result: {result}");
    cancel_read_safely(Path::new("Cargo.toml")).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[compio::test]
    async fn demonstrates_driver_future_and_safe_cancellation() {
        let driver = active_driver();
        assert!(driver.is_iouring() || driver.is_iocp() || driver.is_polling());

        assert_eq!(YieldCountdown::new(4).await, "completed");

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.bin");
        std::fs::write(&path, vec![42u8; 8192]).unwrap();
        cancel_read_safely(&path).await.unwrap();
    }
}
