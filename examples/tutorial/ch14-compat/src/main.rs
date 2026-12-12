use std::{
    io::{self, Read as _, Write as _},
    pin::pin,
};

use compio::{
    io::compat::{AsyncStream, SyncStream},
    net::{TcpListener, TcpStream},
};

// ANCHOR: futures_compat
/// Bridges a `compio::net::TcpStream` to `futures_util::io::{AsyncRead, AsyncWrite}`
/// using `compio::io::compat::AsyncStream`.
pub async fn echo_with_futures_io(stream: TcpStream) -> io::Result<String> {
    use futures_util::io::{AsyncReadExt, AsyncWriteExt};

    let mut compat = pin!(AsyncStream::new(stream));
    let mut buf = [0u8; 64];
    let n = compat.read(&mut buf).await?;
    compat.write_all(&buf[..n]).await?;
    compat.flush().await?;
    Ok(String::from_utf8_lossy(&buf[..n]).into_owned())
}
// ANCHOR_END: futures_compat

// ANCHOR: tokio_compat
/// Bridges a `compio::net::TcpStream` to `tokio::io::{AsyncRead, AsyncWrite}`
/// via `PollFd` + `tokio_util::compat`, with no Tokio runtime required!
pub async fn read_line_with_tokio_io(stream: TcpStream) -> io::Result<String> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio_util::compat::FuturesAsyncReadCompatExt;

    // `into_poll_fd()` implements `futures_util::io::{AsyncRead, AsyncWrite}`,
    // and `.compat()` adapts it to `tokio::io::{AsyncRead, AsyncWrite}`.
    let tokio_stream = stream.into_poll_fd()?.compat();
    let mut reader = BufReader::new(tokio_stream);
    let mut line = String::new();
    reader.read_line(&mut line).await?;

    let mut inner = reader.into_inner();
    inner.write_all(b"ACK\n").await?;
    inner.flush().await?;
    Ok(line)
}
// ANCHOR_END: tokio_compat

// ANCHOR: sync_compat
/// Drives a synchronous `std::io::{Read, Write}` consumer over a Compio stream
/// using `SyncStream`: catch `WouldBlock`, refill/flush asynchronously, retry.
pub async fn echo_with_sync_stream(stream: TcpStream) -> io::Result<String> {
    let mut sync_stream = SyncStream::new(stream);
    let mut buf = [0u8; 64];

    let n = loop {
        match sync_stream.read(&mut buf) {
            Ok(n) => break n,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                sync_stream.fill_read_buf().await?;
            }
            Err(e) => return Err(e),
        }
    };

    sync_stream.write_all(&buf[..n])?;
    sync_stream.flush_write_buf().await?;
    Ok(String::from_utf8_lossy(&buf[..n]).into_owned())
}
// ANCHOR_END: sync_compat

#[compio::main]
async fn main() -> io::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;

    let server = compio::runtime::spawn(async move {
        let (stream, _) = listener.accept().await?;
        read_line_with_tokio_io(stream).await
    });

    let mut client = TcpStream::connect(addr).await?;
    compio::io::AsyncWriteExt::write_all(&mut client, "GET / HTTP/1.1\n")
        .await
        .0?;
    let line = server.await.unwrap()?;
    println!("Read via tokio::io::BufReader: {}", line.trim());
    Ok(())
}

#[cfg(test)]
mod tests {
    use compio::io::{AsyncReadExt, AsyncWriteExt};

    use super::*;

    #[compio::test]
    async fn futures_io_compat_roundtrip() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = compio::runtime::spawn(async move {
            let (s, _) = listener.accept().await.unwrap();
            echo_with_futures_io(s).await.unwrap()
        });

        let mut client = TcpStream::connect(addr).await.unwrap();
        client.write_all("hello futures").await.0.unwrap();
        let (_, echoed) = client.read_exact(Vec::with_capacity(13)).await.unwrap();
        assert_eq!(echoed, b"hello futures");
        assert_eq!(server.await.unwrap(), "hello futures");
    }

    #[compio::test]
    async fn tokio_io_compat_roundtrip() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = compio::runtime::spawn(async move {
            let (s, _) = listener.accept().await.unwrap();
            read_line_with_tokio_io(s).await.unwrap()
        });

        let mut client = TcpStream::connect(addr).await.unwrap();
        client.write_all("hello tokio\n").await.0.unwrap();
        let (_, ack) = client.read_exact(Vec::with_capacity(4)).await.unwrap();
        assert_eq!(ack, b"ACK\n");
        assert_eq!(server.await.unwrap(), "hello tokio\n");
    }

    #[compio::test]
    async fn sync_stream_compat_roundtrip() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = compio::runtime::spawn(async move {
            let (s, _) = listener.accept().await.unwrap();
            echo_with_sync_stream(s).await.unwrap()
        });

        let mut client = TcpStream::connect(addr).await.unwrap();
        client.write_all("hello std::io").await.0.unwrap();
        let (_, echoed) = client.read_exact(Vec::with_capacity(13)).await.unwrap();
        assert_eq!(echoed, b"hello std::io");
        assert_eq!(server.await.unwrap(), "hello std::io");
    }
}
