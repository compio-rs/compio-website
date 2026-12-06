# Framing & HTTP Parsing

In Chapter 5 we called `stream.read(Vec::with_capacity(4096)).await` once and hoped an entire HTTP request landed in that single packet. Over real networks that assumption breaks quickly:

- A slow client or MTU boundary can split `GET /index.html HTTP/1.1\r\nHost: localhost\r\n\r\n` across multiple TCP segments.
- An HTTP/1.1 keep-alive client can send two requests back-to-back so both arrive in the same `read()` buffer.

Converting a raw byte stream into discrete structured messages is called **framing**. Compio provides a first-class completion-based framing engine in **`compio::io::framed::Framed`**, which turns any `AsyncRead` into a `futures_util::Stream` and any `AsyncWrite` into a `futures_util::Sink`.

Add [`futures-util`](https://crates.io/crates/futures-util/0.3.34) alongside [`compio`](https://crates.io/crates/compio/0.20.0-beta.1) in `Cargo.toml`:

```toml include=examples/tutorial/ch06-framing/Cargo.toml#deps
```

## How `compio::io::framed::Framed` works

Instead of combining framing and serialization into a single monolithic trait, Compio splits framing cleanly into two orthogonal pieces:

1. **`Framer<B>`** (`compio::io::framed::frame::Framer`): scans an owned buffer to locate **message boundaries** (`extract(&mut self, buf: &Slice<B>) -> io::Result<Option<Frame>>`) and wraps outgoing payloads (`enclose`). Compio ships built-in framers like `LengthDelimited`, `LineDelimited`, and `AnyDelimited::new(b"\r\n\r\n")`.
2. **`Decoder<Item, B>` / `Encoder<Item, B>`** (`compio::io::framed::codec`): turns one already-delimited frame slice into your typed Rust struct (or encodes a struct into bytes).

> [!TIP] Coming from Tokio?
> In `tokio-util`, `tokio_util::codec::Decoder` both locates frame boundaries *and* parses bytes in one method using `BytesMut`. Compio's `Framed` separates boundary detection (`Framer`) from parsing (`Decoder`), and manages the owned read/write buffers for you so you can swap framers or codecs independently.

## 1. Writing a bounded HTTP header framer

An HTTP/1.1 request head ends with `\r\n\r\n`. While `AnyDelimited::new(b"\r\n\r\n")` works out of the box, a production server must also **cap maximum header size** (say, 8 KiB) so a malicious client cannot send gigabytes without `\r\n\r\n` and exhaust server memory.

Writing a custom `HttpHeadFramer` takes only 25 lines:

```rust include=examples/tutorial/ch06-framing/src/main.rs#framer
```

Look at `Frame::new(0, pos, 4)`:
- `prefix = 0`: no leading length prefix to skip
- `payload = pos`: the header bytes up to `\r\n\r\n`
- `suffix = 4`: the 4-byte `\r\n\r\n` delimiter itself, which `Framed` consumes from the buffer without passing it into our decoder

When `extract` returns `Ok(None)`, `Framed` automatically performs another completion `read()` on the socket and calls `extract` again once more bytes arrive.

## 2. Decoding `HttpRequest`

Now let's define our `HttpRequest` struct and implement `Decoder<HttpRequest, B>`:

```rust include=examples/tutorial/ch06-framing/src/main.rs#http_request
```

```rust include=examples/tutorial/ch06-framing/src/main.rs#codec
```

Notice how clean `HttpRequestCodec::decode` is: it doesn't touch sockets, buffers, or partial reads at all. It only parses one complete, validated header block!

## 3. Guarding against lexical path traversal

Before opening any file on disk, we reject `..`, root prefixes, and Windows drive prefixes so a request like `GET /../secret` cannot walk out of `root` lexically:

```rust include=examples/tutorial/ch06-framing/src/main.rs#safe_path
```

> [!NOTE] Symlinks and production hardening
> `resolve_safe_path` blocks lexical `..` traversal, which is sufficient for our loopback tutorial server serving a trusted, read-only document root, **not** full filesystem confinement: `File::open` still follows symlinks inside `root` (and `mini-static` does not decode percent-encoded paths). Before exposing a static file server to untrusted traffic or untrusted directories, enforce real containment, for example by canonicalizing paths or using `O_NOFOLLOW`, Linux `openat2` with `RESOLVE_BENEATH`, or `cap-std`.

## 4. Splitting `TcpStream` and supporting Keep-Alive

We want `Framed` to read HTTP requests from the socket while our chunked file streamer writes large response bodies directly to the socket without copying them through a framing buffer.

Compio's `TcpStream` implements **`compio::io::util::Splittable`** natively with **zero locks** (because sockets are duplex and `SharedFd` is reference-counted!). Calling `let (read_half, mut write_half) = stream.split();` gives us independent read and write halves:

```rust include=examples/tutorial/ch06-framing/src/main.rs#handle_connection
```

Look at what we just unlocked:
- **Fragmented packets**: `requests.next().await` buffers automatically until a complete `\r\n\r\n` header block arrives.
- **Pipelined & keep-alive connections**: The `while let Some(req) = requests.next().await` loop serves request after request over the same TCP connection, stopping cleanly when the client closes the socket or sends `Connection: close`.
- **Security**: Path traversal attempts return `403 Forbidden`, non-`GET` requests return `405 Method Not Allowed`, and oversized headers return `400 Bad Request`.

Run the tests, which intentionally split an HTTP request across two separate TCP writes, send multiple pipelined keep-alive requests on one connection, and attempt a `..` traversal:

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch06-framing
```

Next, let's add an in-memory file cache and live request statistics in [Shared State](/tutorial/shared-state) and see why Compio's local-first `!Send` model makes shared state refreshingly simple.
