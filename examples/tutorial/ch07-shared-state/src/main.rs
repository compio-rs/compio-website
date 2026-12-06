use std::{
    cell::RefCell,
    collections::HashMap,
    io,
    path::{Component, Path, PathBuf},
    rc::Rc,
};

use compio::{
    BufResult,
    buf::{IntoInner, IoBuf, IoBufExt, IoBufMut, Slice},
    fs::File,
    io::{
        AsyncReadAt, AsyncReadAtExt, AsyncWriteExt,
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

// ANCHOR: state
#[derive(Clone)]
pub struct CachedFile {
    pub content_type: &'static str,
    pub body: Vec<u8>,
}

#[derive(Default)]
pub struct ServerState {
    pub cache: HashMap<PathBuf, CachedFile>,
    pub total_requests: u64,
    pub cache_hits: u64,
    pub bytes_served: u64,
}

/// Thread-local shared state: no `Arc`, no `Mutex`, no atomic contention.
pub type SharedState = Rc<RefCell<ServerState>>;
// ANCHOR_END: state

#[derive(Debug, Clone)]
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

// ANCHOR: borrow_scope
async fn serve_path<W: AsyncWriteExt>(
    writer: &mut W,
    root: &Path,
    url_path: &str,
    keep_alive: bool,
    state: &SharedState,
) -> io::Result<()> {
    // 1. Check special stats endpoint. Scope the borrow tightly before `.await`.
    if url_path == "/_stats" {
        let body = {
            let st = state.borrow();
            format!(
                "requests={} cache_hits={} bytes_served={}\n",
                st.total_requests, st.cache_hits, st.bytes_served
            )
        };
        return write_bytes(
            writer,
            "200 OK",
            "text/plain; charset=utf-8",
            body.into_bytes(),
            keep_alive,
        )
        .await;
    }

    let Some(file_path) = resolve_safe_path(root, url_path) else {
        return write_bytes(
            writer,
            "403 Forbidden",
            "text/plain",
            b"Forbidden\n".to_vec(),
            keep_alive,
        )
        .await;
    };

    // 2. Cache lookup: borrow ends here and is NEVER held across `.await`.
    let cached = {
        let mut st = state.borrow_mut();
        st.total_requests += 1;
        if let Some(entry) = st.cache.get(&file_path).cloned() {
            st.cache_hits += 1;
            st.bytes_served += entry.body.len() as u64;
            Some(entry)
        } else {
            None
        }
    };

    if let Some(entry) = cached {
        return write_bytes(
            writer,
            "200 OK",
            entry.content_type,
            entry.body,
            keep_alive,
        )
        .await;
    }

    // 3. Cache miss: perform async file I/O with NO active RefCell borrow.
    let file = match File::open(&file_path).await {
        Ok(f) => f,
        Err(_) => {
            return write_bytes(
                writer,
                "404 Not Found",
                "text/plain",
                b"Not Found\n".to_vec(),
                keep_alive,
            )
            .await;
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

        // Populate cache after I/O finishes, then drop borrow before writing socket.
        {
            let mut st = state.borrow_mut();
            st.bytes_served += body.len() as u64;
            st.cache.insert(
                file_path,
                CachedFile {
                    content_type: ctype,
                    body: body.clone(),
                },
            );
        }

        write_bytes(writer, "200 OK", ctype, body, keep_alive).await
    } else {
        let served = stream_file(writer, file, ctype, meta.len(), keep_alive).await?;
        state.borrow_mut().bytes_served += served;
        Ok(())
    }
}
// ANCHOR_END: borrow_scope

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

// ANCHOR: serve
pub async fn serve(
    listener: TcpListener,
    root: PathBuf,
    state: SharedState,
) -> io::Result<()> {
    loop {
        let (stream, peer) = listener.accept().await?;
        let root = root.clone();
        let state = Rc::clone(&state);

        // `Rc<RefCell<_>>` is `!Send`; `compio::runtime::spawn` accepts it directly.
        compio::runtime::spawn(async move {
            let (read_half, mut write_half) = stream.split();
            let mut requests =
                Framed::new::<(), HttpRequest>(HttpRequestCodec, HttpHeadFramer(8192))
                    .with_reader(read_half);

            while let Some(Ok(req)) = requests.next().await {
                if req.method != "GET" {
                    let _ = write_bytes(
                        &mut write_half,
                        "405 Method Not Allowed",
                        "text/plain",
                        b"Method Not Allowed\n".to_vec(),
                        req.keep_alive,
                    )
                    .await;
                } else if let Err(err) = serve_path(
                    &mut write_half,
                    &root,
                    &req.path,
                    req.keep_alive,
                    &state,
                )
                .await
                {
                    eprintln!("[{peer}] error: {err}");
                    break;
                }
                if !req.keep_alive {
                    break;
                }
            }
        })
        .detach();
    }
}
// ANCHOR_END: serve

#[compio::main]
async fn main() -> io::Result<()> {
    let root = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| ".".into()));
    let listener = TcpListener::bind("127.0.0.1:8080").await?;
    let state = Rc::new(RefCell::new(ServerState::default()));
    println!("Serving {} on http://{}", root.display(), listener.local_addr()?);
    serve(listener, root, state).await
}

#[cfg(test)]
mod tests {
    use compio::io::AsyncReadExt;

    use super::*;

    async fn get(addr: std::net::SocketAddr, path: &str) -> String {
        let mut s = TcpStream::connect(addr).await.unwrap();
        s.write_all(format!("GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"))
            .await
            .0
            .unwrap();
        let (_, resp) = s.read_to_end(Vec::new()).await.unwrap();
        String::from_utf8(resp).unwrap()
    }

    #[compio::test]
    async fn caches_files_and_tracks_stats() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("hello.txt"), "cached body").unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let state = Rc::new(RefCell::new(ServerState::default()));
        let root = dir.path().to_path_buf();
        let server = compio::runtime::spawn({
            let state = Rc::clone(&state);
            async move { serve(listener, root, state).await }
        });

        let r1 = get(addr, "/hello.txt").await;
        assert!(r1.ends_with("cached body"));

        let r2 = get(addr, "/hello.txt").await;
        assert!(r2.ends_with("cached body"));

        let stats = get(addr, "/_stats").await;
        assert!(stats.contains("requests=2 cache_hits=1 bytes_served=22"));

        drop(server);
    }
}
