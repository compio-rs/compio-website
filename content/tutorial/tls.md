# TLS (HTTPS)

Now let's upgrade `mini-static` to serve files over **HTTPS** using `compio::tls` backed by `rustls`.

> [!WARNING] Compio 0.20 TLS API Change
> Starting in **Compio 0.20 (`0.20.0-beta.1`)**, `compio-tls` was redesigned to operate directly on **`futures_util::io::{AsyncRead, AsyncWrite} + Unpin`** streams (such as a `PollFd` produced by `TcpStream::into_poll_fd()`), rather than wrapping `compio::io::{AsyncRead, AsyncWrite}` through an internal `SyncStream` buffer. This eliminates redundant double buffering for TLS records and integrates cleanly with `futures-rustls` and `h2`. If you are on Compio 0.19, see the legacy behavior in [TLS Reference](/reference/compio/tls).

Enable `rustls` and `ring` on [`compio`](https://crates.io/crates/compio/0.20.0-beta.1), add [`futures-util`](https://crates.io/crates/futures-util/0.3.34) with its `io` feature, and add [`rcgen`](https://crates.io/crates/rcgen/0.14.11) so our example can generate a self-signed certificate for `localhost`:

```toml include=examples/tutorial/ch12-tls/Cargo.toml#deps
```

## 1. Building a `TlsAcceptor` with `rustls`

`compio::tls::TlsAcceptor` wraps either an `Arc<rustls::ServerConfig>` (when the `rustls` feature is enabled) or a `native_tls::TlsAcceptor`. Let's generate a self-signed certificate for local testing and build a `TlsAcceptor`:

```rust include=examples/tutorial/ch12-tls/src/main.rs#self_signed
```

In production you would load your PEM certificate chain and private key from disk (using `compio::fs::File` and `rustls-pemfile`) instead of calling `rcgen`.

## 2. Converting `TcpStream` to `PollFd` and accepting TLS

Why does Compio 0.20 use `stream.into_poll_fd()?` for TLS?

TLS libraries like `rustls` manage their own encrypted/decrypted byte buffers internally and expect a poll-based `AsyncRead` / `AsyncWrite` transport. Converting a `compio::net::TcpStream` into a readiness-driven **`compio::runtime::fd::PollFd`** via `into_poll_fd()` gives `rustls` a zero-extra-copy `futures_util::{AsyncRead, AsyncWrite}` stream driven by Compio's own proactor (`IORING_OP_POLL_ADD` on `io_uring`, readiness polling on `kqueue`/`epoll`).

Meanwhile, we still read the static file from disk using Compio's native completion-based `compio::fs::File`:

```rust include=examples/tutorial/ch12-tls/src/main.rs#tls_connection
```

Look how naturally both worlds compose inside one async task:
- **Network TLS I/O**: `poll_stream` -> `acceptor.accept(poll_stream).await?` -> `tls.read(&mut req_buf).await?` / `tls.write_all(&response).await?` using `futures_util::io::{AsyncReadExt, AsyncWriteExt}`.
- **Disk file I/O**: `File::open(&file_path).await` -> `file.read_to_end_at(...)` using true completion-based async file I/O!

> [!TIP] Coming from Tokio?
> In Tokio you typically pair `tokio::net::TcpStream` with `tokio-rustls::TlsAcceptor`. In Compio 0.20, the pattern is just as concise: call `stream.into_poll_fd()?` once on the accepted `TcpStream`, hand it to `compio::tls::TlsAcceptor::accept`, and read/write the returned `TlsStream` via `futures_util::io` (or `tokio::io` in `0.20.0-beta.2+` with `io-compat-tokio`).

## 3. Testing with `TlsConnector`

The test in `ch12-tls` builds a matching `compio::tls::TlsConnector` trusting our in-memory self-signed cert, performs a full TLS handshake over loopback, requests `/secret.txt`, and verifies the decrypted HTTP response:

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch12-tls
```

Writing an HTTP/1.1 parser by hand was great for learning framing and sockets, but for real web apps and HTTP clients you want a battle-tested HTTP/1.1, HTTP/2, and HTTP/3 stack. Let's meet **`cyper`** and **`cyper-axum`** in [HTTP Ecosystem: Cyper & Axum](/tutorial/cyper).
