# Ecosystem Compatibility

Compio's native I/O traits (`compio::io::{AsyncRead, AsyncWrite, AsyncReadAt, AsyncWriteAt}`) take owned buffers so completion-based I/O stays safe and zero-copy. In real projects, however, you frequently want to plug a Compio stream into an existing crate written against:

1. **`futures_util::io::{AsyncRead, AsyncWrite}`** (the `futures` ecosystem)
2. **`tokio::io::{AsyncRead, AsyncWrite}`** (libraries like `h2`, `tokio-util`, or protocol parsers built on Tokio's I/O traits, without running a Tokio runtime!)
3. **`std::io::{Read, Write}`** (synchronous parsers, compressors, or serializers)

Compio provides dedicated adapters for all three via the `io-compat` feature and `PollFd`. Add [`compio`](https://crates.io/crates/compio/0.20.0-beta.1), [`futures-util`](https://crates.io/crates/futures-util/0.3.34), [`tokio`](https://crates.io/crates/tokio/1.54.1), and [`tokio-util`](https://crates.io/crates/tokio-util/0.7.20) to `Cargo.toml`:

```toml include=examples/tutorial/ch14-compat/Cargo.toml#deps
```

## 1. Bridging to `futures_util::io` with `AsyncStream`

`compio::io::compat::AsyncStream` wraps any `Splittable` Compio stream (such as `TcpStream` or `UnixStream`) and implements `futures_util::io::{AsyncRead, AsyncBufRead, AsyncWrite}`. Internally it maintains owned read/write buffers and bridges poll calls to completion operations for you.

Because `AsyncStream` is self-referential (`!Unpin`), pin it on the stack with `std::pin::pin!`:

```rust include=examples/tutorial/ch14-compat/src/main.rs#futures_compat
```

If you only need one direction (for example wrapping a `Cursor<File>`), Compio also provides `AsyncReadStream` and `AsyncWriteStream`.

> [!NOTE] Always call `.flush().await?` on `AsyncStream`
> Because `AsyncStream` buffers writes internally before submitting an owned buffer to the driver, call `.flush().await?` when you need buffered bytes sent immediately (just like `BufWriter`).

## 2. Bridging to `tokio::io` (without a Tokio runtime!)

Many Rust crates depend only on the `tokio::io::{AsyncRead, AsyncWrite}` traits; they do **not** require Tokio's reactor or scheduler!

On `compio = "=0.20.0-beta.1"`, you can convert a `TcpStream` via `into_poll_fd()?` (which implements `futures_util::io::{AsyncRead, AsyncWrite} + Unpin`) and adapt it with `tokio_util::compat::FuturesAsyncReadCompatExt::compat()`. This lets you use `tokio::io::BufReader`, `read_line`, `AsyncWriteExt`, or any `tokio::io`-based library directly inside `#[compio::main]`:

```rust include=examples/tutorial/ch14-compat/src/main.rs#tokio_compat
```

> [!TIP] Even simpler in `compio 0.20.0-beta.2+`
> Starting in `0.20.0-beta.2`, Compio adds the **`io-compat-tokio`** feature, which implements `tokio::io::{AsyncRead, AsyncWrite}` directly on `AsyncStream`, `AsyncReadStream`, `AsyncWriteStream`, `PollFd`, and `TlsStream`, removing the need for `tokio-util`'s `.compat()` wrapper completely!

## 3. Driving synchronous `std::io` consumers with `SyncStream`

Sometimes you have a synchronous parser or library (for example a decoder or compressor) that only accepts `&mut impl std::io::Read` or `&mut impl std::io::Write`.

`compio::io::compat::SyncStream` wraps a Compio stream and implements standard blocking `std::io::{Read, Write}`, except whenever its internal buffer is empty (on read) or full (on write), it returns `io::ErrorKind::WouldBlock` instead of blocking the thread. You catch `WouldBlock`, refill or flush asynchronously with `fill_read_buf().await?` / `flush_write_buf().await?`, and retry:

```rust include=examples/tutorial/ch14-compat/src/main.rs#sync_compat
```

> [!TIP] Coming from Tokio?
> If you also need to run Compio operations *inside* an existing Tokio or `smol` application (for instance to use `io_uring` file I/O from an existing Tokio service), look at the **`compio::compat::RuntimeCompat`** crate (`compat-tokio` / `compat-futures` features), which drives a Compio `Runtime` on top of an outer event loop!

## Verify all three bridges

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch14-compat
```

## Where to go from here

Congratulations! You've gone from reading your first file with `BufResult` all the way through building, framing, caching, logging, timing out, gracefully shutting down, scaling, encrypting, and integrating **`mini-static`** with the wider Rust ecosystem.

Here are great next stops:

- **[Compio Reference](/reference/preface)**: deep-dive architecture docs covering `compio-driver` (`io_uring`, IOCP, `polling`), pipes, signals, processes, WebSockets, `cyper`, and `winio` (Compio's native cross-platform async GUI framework).
- **[API Docs on docs.rs](https://docs.rs/compio)**: full crate-level API documentation and feature flags.
- **Community**: join the discussion on [GitHub](https://github.com/compio-rs/compio) or [Telegram](https://t.me/compio_rs).
