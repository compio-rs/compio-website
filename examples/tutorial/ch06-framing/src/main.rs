use std::{
    io,
    path::{Component, Path, PathBuf},
};

use compio::{
    BufResult,
    buf::{IntoInner, IoBuf, IoBufExt, IoBufMut, Slice},
    fs::File,
    io::{
        AsyncReadAt, AsyncWriteExt,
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

// ANCHOR: http_request
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpRequest {
    pub method: String,
    pub path: String,
    pub keep_alive: bool,
}
// ANCHOR_END: http_request

// ANCHOR: framer
/// Splits a byte stream on `\r\n\r\n` while capping header size to prevent DoS.
pub struct HttpHeadFramer {
    max_len: usize,
}

impl HttpHeadFramer {
    pub fn new(max_len: usize) -> Self {
        Self { max_len }
    }
}

impl<B: IoBufMut> Framer<B> for HttpHeadFramer {
    fn enclose(&mut self, _buf: &mut B) {}

    fn extract(&mut self, buf: &Slice<B>) -> io::Result<Option<Frame>> {
        let bytes = buf.as_init();
        if let Some(pos) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
            if pos > self.max_len {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "HTTP headers exceed maximum length",
                ));
            }
            return Ok(Some(Frame::new(0, pos, 4)));
        }
        if bytes.len() > self.max_len {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "HTTP headers exceed maximum length",
            ));
        }
        Ok(None)
    }
}
// ANCHOR_END: framer

// ANCHOR: codec
/// Decodes one `\r\n\r\n`-delimited HTTP/1.1 header block into an `HttpRequest`.
pub struct HttpRequestCodec;

impl<B: IoBuf> Decoder<HttpRequest, B> for HttpRequestCodec {
    type Error = io::Error;

    fn decode(&mut self, buf: &Slice<B>) -> Result<HttpRequest, Self::Error> {
        let head = std::str::from_utf8(buf.as_init())
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        let mut lines = head.split("\r\n");

        let request_line = lines
            .next()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "empty request"))?;
        let mut parts = request_line.split_whitespace();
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
            if let Some((name, value)) = line.split_once(':')
                && name.eq_ignore_ascii_case("connection")
            {
                let v = value.trim();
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
// ANCHOR_END: codec

// ANCHOR: safe_path
/// Resolves a URL path inside `root`, rejecting lexical directory traversal
/// (`..`) and absolute/prefix components. Assumes a trusted document root
/// without untrusted symlinks.
pub fn resolve_safe_path(root: &Path, url_path: &str) -> Option<PathBuf> {
    let clean = url_path.split('?').next().unwrap_or(url_path);
    let trimmed = clean.trim_start_matches('/');
    let rel = if trimmed.is_empty() { "index.html" } else { trimmed };

    let mut out = root.to_path_buf();
    for component in Path::new(rel).components() {
        match component {
            Component::Normal(seg) => out.push(seg),
            Component::CurDir => {}
            Component::ParentDir
            | Component::RootDir
            | Component::Prefix(_) => return None,
        }
    }
    Some(out)
}
// ANCHOR_END: safe_path

// ANCHOR: handle_connection
pub async fn handle_connection(stream: TcpStream, root: &Path) -> io::Result<()> {
    // Split into zero-lock read and write halves; wrap only reads in `Framed`.
    let (read_half, mut write_half) = stream.split();
    let mut requests =
        Framed::new::<(), HttpRequest>(HttpRequestCodec, HttpHeadFramer::new(8192))
            .with_reader(read_half);

    while let Some(req) = requests.next().await {
        let req = match req {
            Ok(req) => req,
            Err(_) => {
                write_simple(
                    &mut write_half,
                    "400 Bad Request",
                    "Bad Request\n",
                    false,
                )
                .await?;
                break;
            }
        };

        if req.method != "GET" {
            write_simple(
                &mut write_half,
                "405 Method Not Allowed",
                "Method Not Allowed\n",
                req.keep_alive,
            )
            .await?;
        } else if let Some(file_path) = resolve_safe_path(root, &req.path) {
            match File::open(&file_path).await {
                Ok(file) => {
                    stream_file(&mut write_half, file, &file_path, req.keep_alive)
                        .await?
                }
                Err(_) => {
                    write_simple(
                        &mut write_half,
                        "404 Not Found",
                        "Not Found\n",
                        req.keep_alive,
                    )
                    .await?
                }
            }
        } else {
            write_simple(
                &mut write_half,
                "403 Forbidden",
                "Forbidden\n",
                req.keep_alive,
            )
            .await?;
        }

        if !req.keep_alive {
            break;
        }
    }

    Ok(())
}
// ANCHOR_END: handle_connection

async fn write_simple<W: AsyncWriteExt>(
    writer: &mut W,
    status: &str,
    body: &str,
    keep_alive: bool,
) -> io::Result<()> {
    let conn = if keep_alive { "keep-alive" } else { "close" };
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: {conn}\r\n\r\n{body}",
        body.len()
    );
    writer.write_all(resp).await.0
}

async fn stream_file<W: AsyncWriteExt>(
    writer: &mut W,
    file: File,
    path: &Path,
    keep_alive: bool,
) -> io::Result<()> {
    let meta = file.metadata().await?;
    let conn = if keep_alive { "keep-alive" } else { "close" };
    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: {conn}\r\n\r\n",
        content_type(path),
        meta.len()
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

    file.close().await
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

pub async fn serve(listener: TcpListener, root: PathBuf) -> io::Result<()> {
    loop {
        let (stream, peer) = listener.accept().await?;
        let root = root.clone();
        compio::runtime::spawn(async move {
            if let Err(err) = handle_connection(stream, &root).await {
                eprintln!("[{peer}] error: {err}");
            }
        })
        .detach();
    }
}

#[compio::main]
async fn main() -> io::Result<()> {
    let root = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| ".".into()));
    let listener = TcpListener::bind("127.0.0.1:8080").await?;
    println!("Serving {} on http://{}", root.display(), listener.local_addr()?);
    serve(listener, root).await
}

#[cfg(test)]
mod tests {
    use compio::io::AsyncReadExt;

    use super::*;

    #[compio::test]
    async fn handles_fragmented_and_keep_alive_requests() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), "alpha").unwrap();
        std::fs::write(dir.path().join("b.txt"), "beta").unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let root = dir.path().to_path_buf();
        let server = compio::runtime::spawn(async move { serve(listener, root).await });

        let mut client = TcpStream::connect(addr).await.unwrap();
        // Send first request split across two separate writes (keep-alive by default in HTTP/1.1)
        client.write_all("GET /a.txt HTTP/1.1\r\n").await.0.unwrap();
        client.write_all("Host: localhost\r\n\r\n").await.0.unwrap();
        // Second request on the same TCP connection, followed by traversal attempt with Connection: close
        client
            .write_all(
                "GET /b.txt HTTP/1.1\r\nHost: localhost\r\n\r\n\
                 GET /../secret HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
            )
            .await
            .0
            .unwrap();

        let (_, resp) = client.read_to_end(Vec::new()).await.unwrap();
        let text = String::from_utf8(resp).unwrap();
        assert!(text.contains("alpha"));
        assert!(text.contains("beta"));
        assert!(text.contains("403 Forbidden"));

        drop(server);
    }
}
