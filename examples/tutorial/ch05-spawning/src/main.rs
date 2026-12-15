use std::{
    io,
    path::{Path, PathBuf},
};

use compio::{
    BufResult,
    buf::{IntoInner, IoBufExt},
    fs::File,
    io::{AsyncRead, AsyncReadAt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

// ANCHOR: accept_loop
pub async fn serve(listener: TcpListener, root: PathBuf) -> io::Result<()> {
    loop {
        let (stream, peer) = listener.accept().await?;
        let root = root.clone();

        // Spawn a `!Send` local task on the current Compio runtime.
        compio::runtime::spawn(async move {
            if let Err(err) = handle_connection(stream, &root).await {
                eprintln!("[{peer}] error: {err}");
            }
        })
        .detach();
    }
}
// ANCHOR_END: accept_loop

// ANCHOR: handle_connection
async fn handle_connection(mut stream: TcpStream, root: &Path) -> io::Result<()> {
    let BufResult(res, buf) = stream.read(Vec::with_capacity(4096)).await;
    if res? == 0 {
        return Ok(());
    }

    let request = String::from_utf8_lossy(&buf);
    let Some(req_path) = parse_get_path(&request) else {
        let resp = concat!(
            "HTTP/1.1 400 Bad Request\r\n",
            "Content-Length: 0\r\n",
            "Connection: close\r\n\r\n",
        );
        stream.write_all(resp).await.0?;
        return Ok(());
    };

    let rel = req_path.trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    let file_path = root.join(rel);

    match File::open(&file_path).await {
        Ok(file) => stream_file(&mut stream, file, &file_path).await?,
        Err(_) => {
            let body = "404 Not Found\n";
            let header = format!(
                "HTTP/1.1 404 Not Found\r\n\
                 Content-Type: text/plain\r\n\
                 Content-Length: {}\r\n\
                 Connection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(header).await.0?;
        }
    }

    Ok(())
}
// ANCHOR_END: handle_connection

// ANCHOR: stream_file
async fn stream_file(
    stream: &mut TcpStream,
    file: File,
    path: &Path,
) -> io::Result<()> {
    let meta = file.metadata().await?;
    let header = format!(
        "HTTP/1.1 200 OK\r\n\
         Content-Type: {}\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n",
        content_type(path),
        meta.len()
    );
    stream.write_all(header).await.0?;

    // Stream disk -> socket using a single reusable 16 KiB buffer.
    let mut buf = Vec::with_capacity(16 * 1024);
    let mut offset = 0u64;
    loop {
        buf.clear();
        let (n, returned) = match file.read_at(buf, offset).await {
            BufResult(Ok(0), _) => break,
            BufResult(Ok(n), b) => (n, b),
            BufResult(Err(err), _) => return Err(err),
        };
        let BufResult(res, slice) = stream.write_all(returned.slice(..n)).await;
        res?;
        buf = slice.into_inner();
        offset += n as u64;
    }

    file.close().await?;
    Ok(())
}
// ANCHOR_END: stream_file

// ANCHOR: helpers
fn parse_get_path(request: &str) -> Option<&str> {
    let mut parts = request.lines().next()?.split_whitespace();
    let method = parts.next()?;
    let path = parts.next()?;
    (method == "GET").then_some(path)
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
// ANCHOR_END: helpers

// ANCHOR: main
#[compio::main]
async fn main() -> io::Result<()> {
    let root = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| ".".into()));
    let listener = TcpListener::bind("127.0.0.1:8080").await?;
    println!("Serving {} on http://{}", root.display(), listener.local_addr()?);
    serve(listener, root).await
}
// ANCHOR_END: main

#[cfg(test)]
mod tests {
    use compio::io::AsyncReadExt;
    use compio::runtime::ResumeUnwind;

    use super::*;

    #[compio::test]
    async fn serves_static_files_and_404() {
        let dir = tempfile::tempdir().unwrap();
        let payload = "Hello, mini-static!\n".repeat(2000);
        std::fs::write(dir.path().join("index.html"), &payload).unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let root = dir.path().to_path_buf();

        let server = compio::runtime::spawn(async move { serve(listener, root).await });

        // 200 OK streaming test
        let mut client = TcpStream::connect(addr).await.unwrap();
        client
            .write_all("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .0
            .unwrap();
        let (_, resp) = client.read_to_end(Vec::new()).await.unwrap();
        let resp = String::from_utf8(resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(resp.ends_with(&payload));

        // 404 Not Found test
        let mut client = TcpStream::connect(addr).await.unwrap();
        client
            .write_all("GET /missing.txt HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .await
            .0
            .unwrap();
        let (_, resp) = client.read_to_end(Vec::new()).await.unwrap();
        let resp = String::from_utf8(resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 404 Not Found\r\n"));

        // Demonstrate JoinHandle + ResumeUnwind on a short task
        let handle = compio::runtime::spawn(async { 21 * 2 });
        let value = handle.await.resume_unwind().expect("task was cancelled");
        assert_eq!(value, 42);

        drop(server);
    }
}
