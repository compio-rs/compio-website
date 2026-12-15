use std::{
    cell::RefCell,
    collections::HashMap,
    io,
    net::SocketAddr,
    path::{Component, Path, PathBuf},
    rc::Rc,
};

use compio::{
    BufResult,
    buf::{IntoInner, IoBuf, IoBufExt, IoBufMut, Slice},
    fs::{File, OpenOptions},
    io::{
        AsyncReadAt, AsyncReadAtExt, AsyncWriteAtExt, AsyncWriteExt,
        framed::{
            Framed,
            codec::Decoder,
            frame::{Frame, Framer},
        },
        util::Splittable,
    },
    net::{TcpListener, TcpStream},
};
use futures_util::StreamExt;

const MAX_CACHE_FILE_SIZE: u64 = 64 * 1024;

// ANCHOR: log_types
#[derive(Debug, Clone)]
pub struct AccessLog {
    pub peer: SocketAddr,
    pub method: String,
    pub path: String,
    pub status: u16,
    pub bytes: u64,
}
// ANCHOR_END: log_types

// ANCHOR: logger_task
/// Owns the access-log file and appends formatted entries received from `rx`.
/// Exits cleanly and closes the file once all `flume::Sender` clones are dropped.
pub async fn run_access_logger(
    log_path: PathBuf,
    rx: flume::Receiver<AccessLog>,
) -> io::Result<()> {
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .open(&log_path)
        .await?;
    let mut offset = file.metadata().await?.len();

    while let Ok(entry) = rx.recv_async().await {
        let line = format!(
            "{} {} {} {} {}\n",
            entry.peer, entry.method, entry.path, entry.status, entry.bytes
        );
        let len = line.len() as u64;
        file.write_all_at(line, offset).await.0?;
        offset += len;
    }

    file.close().await
}
// ANCHOR_END: logger_task

#[derive(Clone)]
struct CachedFile {
    content_type: &'static str,
    body: Vec<u8>,
}

#[derive(Default)]
struct ServerState {
    cache: HashMap<PathBuf, CachedFile>,
}

type SharedState = Rc<RefCell<ServerState>>;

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

// ANCHOR: handle_connection
async fn handle_connection(
    stream: TcpStream,
    peer: SocketAddr,
    root: &Path,
    state: &SharedState,
    log_tx: flume::Sender<AccessLog>,
) -> io::Result<()> {
    let (read_half, mut write_half) = stream.split();
    let mut requests =
        Framed::new::<(), HttpRequest>(HttpRequestCodec, HttpHeadFramer(8192))
            .with_reader(read_half);

    while let Some(Ok(req)) = requests.next().await {
        let (status, bytes) =
            serve_request(&mut write_half, root, &req, state).await?;

        // Send log entry over the bounded channel (backpressure if disk lags).
        let _ = log_tx
            .send_async(AccessLog {
                peer,
                method: req.method,
                path: req.path,
                status,
                bytes,
            })
            .await;

        if !req.keep_alive {
            break;
        }
    }
    Ok(())
}
// ANCHOR_END: handle_connection

async fn serve_request<W: AsyncWriteExt>(
    writer: &mut W,
    root: &Path,
    req: &HttpRequest,
    state: &SharedState,
) -> io::Result<(u16, u64)> {
    if req.method != "GET" {
        let body = b"Method Not Allowed\n".to_vec();
        let len = body.len() as u64;
        write_bytes(writer, "405 Method Not Allowed", "text/plain", body, req.keep_alive).await?;
        return Ok((405, len));
    }

    let Some(file_path) = resolve_safe_path(root, &req.path) else {
        let body = b"Forbidden\n".to_vec();
        let len = body.len() as u64;
        write_bytes(writer, "403 Forbidden", "text/plain", body, req.keep_alive).await?;
        return Ok((403, len));
    };

    let cached = { state.borrow().cache.get(&file_path).cloned() };
    if let Some(entry) = cached {
        let len = entry.body.len() as u64;
        write_bytes(writer, "200 OK", entry.content_type, entry.body, req.keep_alive).await?;
        return Ok((200, len));
    }

    let file = match File::open(&file_path).await {
        Ok(f) => f,
        Err(_) => {
            let body = b"Not Found\n".to_vec();
            let len = body.len() as u64;
            write_bytes(writer, "404 Not Found", "text/plain", body, req.keep_alive).await?;
            return Ok((404, len));
        }
    };
    let meta = file.metadata().await?;
    let ctype = content_type(&file_path);

    if meta.len() <= MAX_CACHE_FILE_SIZE {
        let cap = meta.len() as usize;
        let BufResult(res, body) =
            file.read_to_end_at(Vec::with_capacity(cap), 0).await;
        res?;
        file.close().await?;
        let len = body.len() as u64;
        state.borrow_mut().cache.insert(
            file_path,
            CachedFile {
                content_type: ctype,
                body: body.clone(),
            },
        );
        write_bytes(writer, "200 OK", ctype, body, req.keep_alive).await?;
        Ok((200, len))
    } else {
        let len = stream_file(writer, file, ctype, meta.len(), req.keep_alive).await?;
        Ok((200, len))
    }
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

async fn stream_file<W: AsyncWriteExt>(
    writer: &mut W,
    file: File,
    ctype: &str,
    len: u64,
    keep_alive: bool,
) -> io::Result<u64> {
    let conn = if keep_alive { "keep-alive" } else { "close" };
    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {len}\r\nConnection: {conn}\r\n\r\n"
    );
    writer.write_all(header).await.0?;

    let mut buf = Vec::with_capacity(16 * 1024);
    let mut offset = 0u64;
    loop {
        buf.clear();
        let (n, returned) = match file.read_at(buf, offset).await {
            BufResult(Ok(0), _) => break,
            BufResult(Ok(n), b) => (n, b),
            BufResult(Err(err), _) => return Err(err),
        };
        let BufResult(res, slice) = writer.write_all(returned.slice(..n)).await;
        res?;
        buf = slice.into_inner();
        offset += n as u64;
    }
    file.close().await?;
    Ok(offset)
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

// ANCHOR: main
#[compio::main]
async fn main() -> io::Result<()> {
    let root = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| ".".into()));
    let log_path = PathBuf::from("access.log");

    let (log_tx, log_rx) = flume::bounded::<AccessLog>(256);
    let _logger = compio::runtime::spawn(run_access_logger(log_path, log_rx));

    let listener = TcpListener::bind("127.0.0.1:8080").await?;
    let state = Rc::new(RefCell::new(ServerState::default()));
    println!("Serving {} on http://{}", root.display(), listener.local_addr()?);

    loop {
        let (stream, peer) = listener.accept().await?;
        let root = root.clone();
        let state = Rc::clone(&state);
        let log_tx = log_tx.clone();
        compio::runtime::spawn(async move {
            let _ = handle_connection(stream, peer, &root, &state, log_tx).await;
        })
        .detach();
    }
}
// ANCHOR_END: main

#[cfg(test)]
mod tests {
    use compio::io::AsyncReadExt;
    use compio::runtime::ResumeUnwind;

    use super::*;

    #[compio::test]
    async fn writes_access_log_entries_via_channel() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("index.html"), "<h1>Hi</h1>").unwrap();
        let log_path = dir.path().join("access.log");

        let (log_tx, log_rx) = flume::bounded::<AccessLog>(16);
        let logger_handle = compio::runtime::spawn(run_access_logger(log_path.clone(), log_rx));

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let state = Rc::new(RefCell::new(ServerState::default()));

        let root = dir.path().to_path_buf();
        let server_handle = compio::runtime::spawn(async move {
            for _ in 0..2 {
                let (stream, peer) = listener.accept().await.unwrap();
                handle_connection(stream, peer, &root, &state, log_tx.clone())
                    .await
                    .unwrap();
            }
        });

        for path in ["/index.html", "/missing"] {
            let mut client = TcpStream::connect(addr).await.unwrap();
            client
                .write_all(format!("GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"))
                .await
                .0
                .unwrap();
            let _ = client.read_to_end(Vec::new()).await.unwrap();
        }

        // Wait for server task (which drops the last `log_tx` clone), then join logger.
        server_handle.await.resume_unwind().unwrap();
        logger_handle.await.resume_unwind().unwrap().unwrap();

        let log_text = std::fs::read_to_string(&log_path).unwrap();
        assert!(log_text.contains("GET /index.html 200 11"));
        assert!(log_text.contains("GET /missing 404 10"));
    }
}
