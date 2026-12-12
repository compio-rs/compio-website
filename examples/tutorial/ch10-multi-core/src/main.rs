use std::{
    io,
    net::SocketAddr,
    num::NonZeroUsize,
    path::{Component, Path, PathBuf},
    sync::Arc,
};

use compio::{
    BufResult,
    dispatcher::Dispatcher,
    fs::File,
    io::{AsyncRead, AsyncReadAtExt, AsyncWriteExt},
    net::{TcpListener, TcpSocket, TcpStream},
    runtime::ResumeUnwind,
};
use futures_util::{StreamExt, stream::FuturesUnordered};

// ANCHOR: spawn_blocking_etag
/// Computes a 64-bit FNV-1a ETag on Compio's blocking thread pool so CPU-bound
/// hashing never stalls the async completion event loop.
pub async fn compute_etag(bytes: Vec<u8>) -> (String, Vec<u8>) {
    compio::runtime::spawn_blocking(move || {
        let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
        for &b in &bytes {
            hash ^= u64::from(b);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
        (format!("\"{hash:016x}\""), bytes)
    })
    .await
    .resume_unwind()
    .expect("blocking ETag task was cancelled")
}
// ANCHOR_END: spawn_blocking_etag

// ANCHOR: dispatcher_serve
/// Accepts connections on the main runtime and dispatches each `TcpStream`
/// onto a worker thread running its own single-threaded Compio runtime.
///
/// Requires the `"sync"` feature so `TcpStream` is `Send`.
pub async fn serve_with_dispatcher(
    listener: TcpListener,
    root: Arc<PathBuf>,
    workers: NonZeroUsize,
    max_requests: Option<usize>,
) -> io::Result<()> {
    let dispatcher = Dispatcher::builder()
        .worker_threads(workers)
        .thread_names(|i| format!("mini-static-worker-{i}"))
        .build()?;

    let mut pending = FuturesUnordered::new();
    let mut accepted = 0usize;

    loop {
        if let Some(limit) = max_requests
            && accepted >= limit
        {
            break;
        }
        let (stream, _peer) = listener.accept().await?;
        accepted += 1;
        let root = Arc::clone(&root);

        let rx = dispatcher
            .dispatch(async move || handle_connection(stream, &root).await)
            .map_err(|_| io::Error::other("all dispatcher worker threads exited"))?;
        pending.push(rx);
    }

    while pending.next().await.is_some() {}
    dispatcher.join().await
}
// ANCHOR_END: dispatcher_serve

// ANCHOR: reuseport_listener
/// Creates a `TcpListener` configured with `SO_REUSEADDR` (and `SO_REUSEPORT`
/// on supported Unix platforms) so multiple OS threads (each running its own
/// `compio::runtime::Runtime`) can accept on the same port with zero shared locks.
pub async fn bind_reuseport(addr: SocketAddr) -> io::Result<TcpListener> {
    let socket = match addr {
        SocketAddr::V4(_) => TcpSocket::new_v4().await?,
        SocketAddr::V6(_) => TcpSocket::new_v6().await?,
    };
    socket.set_reuseaddr(true)?;
    #[cfg(all(
        unix,
        not(target_os = "solaris"),
        not(target_os = "illumos"),
        not(target_os = "cygwin"),
    ))]
    socket.set_reuseport(true)?;
    socket.bind(addr).await?;
    socket.listen(128).await
}
// ANCHOR_END: reuseport_listener

async fn handle_connection(mut stream: TcpStream, root: &Path) -> io::Result<()> {
    let BufResult(res, buf) = stream.read(Vec::with_capacity(4096)).await;
    if res? == 0 {
        return Ok(());
    }

    let req = String::from_utf8_lossy(&buf);
    let url_path = req
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .unwrap_or("/");

    let Some(file_path) = resolve_safe_path(root, url_path) else {
        stream
            .write_all("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await
            .0?;
        return Ok(());
    };

    let Ok(file) = File::open(&file_path).await else {
        stream
            .write_all("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await
            .0?;
        return Ok(());
    };

    let BufResult(res, body) =
        file.read_to_end_at(Vec::with_capacity(4096), 0).await;
    res?;
    file.close().await?;

    let (etag, body) = compute_etag(body).await;
    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nETag: {etag}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header).await.0?;
    stream.write_all(body).await.0
}

fn resolve_safe_path(root: &Path, url_path: &str) -> Option<PathBuf> {
    let clean = url_path.split('?').next().unwrap_or(url_path);
    let trimmed = clean.trim_start_matches('/');
    let rel = if trimmed.is_empty() { "index.html" } else { trimmed };
    let mut out = root.to_path_buf();
    for c in Path::new(rel).components() {
        match c {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

#[compio::main]
async fn main() -> io::Result<()> {
    let root = Arc::new(PathBuf::from(
        std::env::args().nth(1).unwrap_or_else(|| ".".into()),
    ));
    let workers = std::thread::available_parallelism().unwrap_or(NonZeroUsize::MIN);
    let listener = TcpListener::bind("127.0.0.1:8080").await?;
    println!(
        "Serving {} on http://{} across {} worker runtimes",
        root.display(),
        listener.local_addr()?,
        workers
    );
    serve_with_dispatcher(listener, root, workers, None).await
}

#[cfg(test)]
mod tests {
    use std::net::Ipv4Addr;

    use compio::io::AsyncReadExt;

    use super::*;

    #[compio::test]
    async fn dispatches_requests_with_blocking_etag() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("note.txt"), "multi-core compio").unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let root = Arc::new(dir.path().to_path_buf());
        let workers = NonZeroUsize::new(2).unwrap();

        let server = compio::runtime::spawn(serve_with_dispatcher(
            listener,
            root,
            workers,
            Some(4),
        ));

        for _ in 0..4 {
            let mut client = TcpStream::connect(addr).await.unwrap();
            client
                .write_all("GET /note.txt HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
                .await
                .0
                .unwrap();
            let (_, resp) = client.read_to_end(Vec::new()).await.unwrap();
            let text = String::from_utf8(resp).unwrap();
            assert!(text.contains("HTTP/1.1 200 OK"));
            assert!(text.contains("ETag: \""));
            assert!(text.ends_with("multi-core compio"));
        }

        server.await.resume_unwind().unwrap().unwrap();
    }

    #[compio::test]
    async fn binds_reuseport_listener() {
        let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, 0));
        let listener = bind_reuseport(addr).await.unwrap();
        assert_ne!(listener.local_addr().unwrap().port(), 0);
    }
}
