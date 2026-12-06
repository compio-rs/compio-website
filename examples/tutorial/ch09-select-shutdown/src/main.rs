use std::{
    cell::RefCell,
    collections::HashMap,
    future::Future,
    io,
    net::SocketAddr,
    path::{Component, Path, PathBuf},
    pin::pin,
    rc::Rc,
    time::{Duration, Instant},
};

use compio::{
    BufResult,
    buf::{IoBuf, IoBufMut, Slice},
    fs::{File, OpenOptions},
    io::{
        AsyncReadAtExt, AsyncWriteAtExt, AsyncWriteExt,
        framed::{
            Framed,
            codec::Decoder,
            frame::{Frame, Framer},
        },
        util::Splittable,
    },
    net::{TcpListener, TcpStream},
    runtime::{JoinHandle, ResumeUnwind},
    time::{interval, timeout},
};
use futures_util::{FutureExt, StreamExt, select};

#[derive(Clone)]
struct CachedFile {
    content_type: &'static str,
    body: Vec<u8>,
    inserted_at: Instant,
}

#[derive(Default)]
pub struct ServerState {
    cache: HashMap<PathBuf, CachedFile>,
}

type SharedState = Rc<RefCell<ServerState>>;

pub struct AccessLog {
    pub peer: SocketAddr,
    pub path: String,
    pub status: u16,
}

struct HttpRequest {
    method: String,
    path: String,
    keep_alive: bool,
}

struct HttpHeadFramer(usize);

impl<B: IoBufMut> Framer<B> for HttpHeadFramer {
    fn enclose(&mut self, _buf: &mut B) {}

    fn extract(&mut self, buf: &Slice<B>) -> io::Result<Option<Frame>> {
        let bytes = buf.as_init();
        if let Some(pos) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
            return if pos > self.0 {
                Err(io::Error::new(io::ErrorKind::InvalidData, "headers too large"))
            } else {
                Ok(Some(Frame::new(0, pos, 4)))
            };
        }
        if bytes.len() > self.0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "headers too large"));
        }
        Ok(None)
    }
}

struct HttpRequestCodec;

impl<B: IoBuf> Decoder<HttpRequest, B> for HttpRequestCodec {
    type Error = io::Error;

    fn decode(&mut self, buf: &Slice<B>) -> Result<HttpRequest, Self::Error> {
        let head = std::str::from_utf8(buf.as_init())
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        let mut lines = head.split("\r\n");
        let mut parts = lines
            .next()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "empty request"))?
            .split_whitespace();
        let method = parts
            .next()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing method"))?
            .to_owned();
        let path = parts
            .next()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing path"))?
            .to_owned();
        let version = parts.next().unwrap_or("HTTP/1.0");
        let mut keep_alive = version == "HTTP/1.1";
        for line in lines {
            if let Some((k, v)) = line.split_once(':')
                && k.eq_ignore_ascii_case("connection")
            {
                let v = v.trim();
                if v.eq_ignore_ascii_case("close") {
                    keep_alive = false;
                } else if v.eq_ignore_ascii_case("keep-alive") {
                    keep_alive = true;
                }
            }
        }
        Ok(HttpRequest {
            method,
            path,
            keep_alive,
        })
    }
}

// ANCHOR: cache_sweeper
/// Periodically evicts stale cache entries until `stop_rx` closes.
async fn run_cache_sweeper(
    state: SharedState,
    ttl: Duration,
    sweep_every: Duration,
    stop_rx: flume::Receiver<()>,
) {
    let mut ticker = interval(sweep_every);
    let mut stop = pin!(stop_rx.recv_async().fuse());

    loop {
        select! {
            _ = stop => break,
            _ = ticker.tick().fuse() => {
                let now = Instant::now();
                state.borrow_mut().cache.retain(|_, entry| {
                    now.saturating_duration_since(entry.inserted_at) < ttl
                });
            }
        }
    }
}
// ANCHOR_END: cache_sweeper

async fn run_access_logger(log_path: PathBuf, rx: flume::Receiver<AccessLog>) -> io::Result<()> {
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .open(&log_path)
        .await?;
    let mut offset = file.metadata().await?.len();

    while let Ok(entry) = rx.recv_async().await {
        let line = format!("{} {} {}\n", entry.peer, entry.path, entry.status);
        let len = line.len() as u64;
        file.write_all_at(line, offset).await.0?;
        offset += len;
    }

    file.close().await
}

// ANCHOR: connection_timeout
/// Handles one TCP connection with an idle timeout between requests.
///
/// IMPORTANT: If `timeout(..., requests.next())` elapses, we immediately break
/// and drop `requests`; we NEVER poll a cancelled `Framed` or `BufReader` again.
async fn handle_connection(
    stream: TcpStream,
    peer: SocketAddr,
    root: &Path,
    state: &SharedState,
    log_tx: flume::Sender<AccessLog>,
    idle_timeout: Duration,
) -> io::Result<()> {
    let (read_half, mut write_half) = stream.split();
    let mut requests =
        Framed::new::<(), HttpRequest>(HttpRequestCodec, HttpHeadFramer(8192))
            .with_reader(read_half);

    loop {
        let next = match timeout(idle_timeout, requests.next()).await {
            Ok(Some(Ok(req))) => req,
            Ok(Some(Err(_))) | Ok(None) | Err(_) => break,
        };

        let status = serve_request(&mut write_half, root, &next, state).await?;
        let _ = log_tx
            .send_async(AccessLog {
                peer,
                path: next.path,
                status,
            })
            .await;

        if !next.keep_alive {
            break;
        }
    }

    Ok(())
}
// ANCHOR_END: connection_timeout

async fn serve_request<W: AsyncWriteExt>(
    writer: &mut W,
    root: &Path,
    req: &HttpRequest,
    state: &SharedState,
) -> io::Result<u16> {
    if req.method != "GET" {
        write_bytes(writer, "405 Method Not Allowed", "text/plain", b"Method Not Allowed\n".to_vec(), req.keep_alive).await?;
        return Ok(405);
    }

    let Some(file_path) = resolve_safe_path(root, &req.path) else {
        write_bytes(writer, "403 Forbidden", "text/plain", b"Forbidden\n".to_vec(), req.keep_alive).await?;
        return Ok(403);
    };

    if let Some(entry) = state.borrow().cache.get(&file_path).cloned() {
        write_bytes(writer, "200 OK", entry.content_type, entry.body, req.keep_alive).await?;
        return Ok(200);
    }

    let file = match File::open(&file_path).await {
        Ok(f) => f,
        Err(_) => {
            write_bytes(writer, "404 Not Found", "text/plain", b"Not Found\n".to_vec(), req.keep_alive).await?;
            return Ok(404);
        }
    };
    let BufResult(res, body) =
        file.read_to_end_at(Vec::with_capacity(4096), 0).await;
    res?;
    file.close().await?;

    let ctype = content_type(&file_path);
    state.borrow_mut().cache.insert(
        file_path,
        CachedFile {
            content_type: ctype,
            body: body.clone(),
            inserted_at: Instant::now(),
        },
    );
    write_bytes(writer, "200 OK", ctype, body, req.keep_alive).await?;
    Ok(200)
}

async fn write_bytes<W: AsyncWriteExt>(
    writer: &mut W,
    status: &str,
    ctype: &str,
    body: Vec<u8>,
    keep_alive: bool,
) -> io::Result<()> {
    let conn = if keep_alive { "keep-alive" } else { "close" };
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: {conn}\r\n\r\n",
        body.len()
    );
    writer.write_all(header).await.0?;
    writer.write_all(body).await.0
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

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("json") => "application/json",
        _ => "text/plain; charset=utf-8",
    }
}

// ANCHOR: graceful_shutdown
/// Runs `mini-static` until `shutdown` resolves, then drains in-flight
/// connections and flushes background tasks before returning.
pub async fn serve_until<F: Future<Output = ()>>(
    listener: TcpListener,
    root: PathBuf,
    log_path: PathBuf,
    idle_timeout: Duration,
    cache_ttl: Duration,
    shutdown: F,
) -> io::Result<()> {
    let state = Rc::new(RefCell::new(ServerState::default()));
    let (log_tx, log_rx) = flume::bounded::<AccessLog>(256);
    let (stop_tx, stop_rx) = flume::bounded::<()>(1);

    let logger = compio::runtime::spawn(run_access_logger(log_path, log_rx));
    let sweeper = compio::runtime::spawn(run_cache_sweeper(
        Rc::clone(&state),
        cache_ttl,
        cache_ttl / 2,
        stop_rx,
    ));

    let mut active: Vec<JoinHandle<()>> = Vec::new();
    let mut shutdown = pin!(shutdown.fuse());

    loop {
        select! {
            _ = shutdown => break,
            accepted = listener.accept().fuse() => {
                let (stream, peer) = accepted?;
                let root = root.clone();
                let state = Rc::clone(&state);
                let log_tx = log_tx.clone();

                // Prune finished connection handles so the Vec stays bounded.
                active.retain(|h| !h.is_finished());
                active.push(compio::runtime::spawn(async move {
                    let _ = handle_connection(
                        stream,
                        peer,
                        &root,
                        &state,
                        log_tx,
                        idle_timeout,
                    )
                    .await;
                }));
            }
        }
    }

    // 1. Stop the cache sweeper.
    drop(stop_tx);
    let _ = sweeper.await;

    // 2. Drain in-flight connections up to a hard shutdown deadline.
    let drain = async {
        for handle in active {
            let _ = handle.await;
        }
    };
    let _ = timeout(Duration::from_secs(5), drain).await;

    // 3. Drop our last logger sender and wait for queued logs to hit disk.
    drop(log_tx);
    logger.await.resume_unwind().expect("logger cancelled")?;
    Ok(())
}
// ANCHOR_END: graceful_shutdown

// ANCHOR: main
#[compio::main]
async fn main() -> io::Result<()> {
    let root = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| ".".into()));
    let listener = TcpListener::bind("127.0.0.1:8080").await?;
    println!(
        "Serving {} on http://{} (press Ctrl-C to stop)",
        root.display(),
        listener.local_addr()?
    );

    serve_until(
        listener,
        root,
        PathBuf::from("access.log"),
        Duration::from_secs(10),
        Duration::from_secs(60),
        async {
            let _ = compio::signal::ctrl_c().await;
            println!("\nShutting down gracefully...");
        },
    )
    .await
}
// ANCHOR_END: main

#[cfg(test)]
mod tests {
    use compio::io::AsyncReadExt;

    use super::*;

    #[compio::test]
    async fn enforces_idle_timeout_and_graceful_shutdown() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("hello.txt"), "graceful").unwrap();
        let log_path = dir.path().join("access.log");

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (shutdown_tx, shutdown_rx) = flume::bounded::<()>(1);

        let server = compio::runtime::spawn(serve_until(
            listener,
            dir.path().to_path_buf(),
            log_path.clone(),
            Duration::from_millis(80),
            Duration::from_millis(40),
            async move {
                let _ = shutdown_rx.recv_async().await;
            },
        ));

        // 1. Normal request succeeds and logs.
        let mut client = TcpStream::connect(addr).await.unwrap();
        client
            .write_all("GET /hello.txt HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            .await
            .0
            .unwrap();
        let (_, resp) = client.read_to_end(Vec::new()).await.unwrap();
        assert!(String::from_utf8(resp).unwrap().ends_with("graceful"));

        // 2. Idle connection is closed by the server after idle_timeout.
        let mut idle = TcpStream::connect(addr).await.unwrap();
        let (n, _) = idle.read_to_end(Vec::new()).await.unwrap();
        assert_eq!(n, 0);

        // 3. Trigger graceful shutdown and verify logs were flushed to disk.
        drop(shutdown_tx);
        server.await.resume_unwind().unwrap().unwrap();

        let logs = std::fs::read_to_string(&log_path).unwrap();
        assert!(logs.contains("/hello.txt 200"));
    }
}
