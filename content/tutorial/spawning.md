# TCP & Spawning

It's time to bring **`mini-static`** to life! In this chapter we will combine `compio::net::TcpListener` and `compio::fs::File` to build a real, concurrent HTTP/1.1 static file server that streams files of any size from disk to network using constant memory.

Enable the `net` feature on [`compio`](https://crates.io/crates/compio/0.20.0-beta.2) in `Cargo.toml`:

```toml include=examples/tutorial/ch05-spawning/Cargo.toml#deps
```

## Binding a `TcpListener` and spawning tasks

Just like opening a file, binding a TCP listener and accepting incoming connections are asynchronous operations:

```rust include=examples/tutorial/ch05-spawning/src/main.rs#main
```

Inside `serve`, we accept connections in a loop and spawn an independent async task for each client using `compio::runtime::spawn`:

```rust include=examples/tutorial/ch05-spawning/src/main.rs#accept_loop
```

Look closely at the signature of `compio::runtime::spawn`:

```rust
pub fn spawn<F: Future + 'static>(future: F) -> JoinHandle<F::Output>
```

Notice what is **missing** from the trait bounds: **`Send`!**

Because a Compio runtime is pinned to a single OS thread, spawned tasks never migrate across threads. Your futures still need to be `'static` (they cannot borrow stack variables from the spawning function), so we clone `root: PathBuf` and `move` it into the `async move` block, just like in Tokio. Unlike Tokio, you are completely free to capture `!Send` types such as `Rc`, `RefCell`, or Compio's default `TcpStream` and `File` handles.

### `JoinHandle` and `.detach()`

`compio::runtime::spawn` returns a `JoinHandle<T>`:

- **Awaiting a `JoinHandle`**: yields `Result<T, JoinError>` (or panics/resumes cleanly with `handle.await.resume_unwind()` from `compio::runtime::ResumeUnwind`).
- **Calling `.detach()`**: explicitly tells Compio to let the task run independently in the background after the handle is dropped.

> [!TIP] Coming from Tokio?
> In Tokio, dropping a `JoinHandle` silently detaches the task. In Compio, **dropping a `JoinHandle` cancels the task** unless you call `.detach()`! For fire-and-forget connection handlers in an accept loop, always call `.detach()`, or keep the handles in a collection when you want graceful shutdown (which we'll build in Chapter 9).

## Handling a request and streaming the file

Now let's read the client's HTTP request, resolve the requested file under `root`, and serve either `200 OK` or `404 Not Found`:

```rust include=examples/tutorial/ch05-spawning/src/main.rs#handle_connection
```

Look at how clean `stream_file` is when combining `compio::fs::File` with `compio::net::TcpStream`:

```rust include=examples/tutorial/ch05-spawning/src/main.rs#stream_file
```

Let's trace what happens when a client requests a 500 MB video file:

1. `file.metadata().await?` fetches the file size asynchronously (using `statx` on Linux `io_uring`) so we can send an accurate `Content-Length` header immediately.
2. We allocate a **single** 16 KiB `Vec<u8>` buffer.
3. On each iteration, `file.read_at(buf, offset).await` fills the buffer asynchronously from disk, `returned.slice(..n)` creates a zero-copy owned view of just the bytes read, `stream.write_all(...)` writes them asynchronously to the socket, and `slice.into_inner()` returns our original 16 KiB `Vec<u8>` for the next iteration.
4. Memory usage stays flat at ~16 KiB per active download, no matter how large the file is!

Finally, add the two small helpers `parse_get_path` and `content_type` (you can inspect the complete runnable program in `examples/tutorial/ch05-spawning/src/main.rs`):

```rust include=examples/tutorial/ch05-spawning/src/main.rs#helpers
```

## Try it out

Run the server and fetch a file with `curl`:

```bash
cargo run --manifest-path examples/tutorial/Cargo.toml -p ch05-spawning -- .
```

In another terminal:

```bash
curl -i http://127.0.0.1:8080/Cargo.toml
```

And run the automated test suite (which verifies 200 OK streaming, 404 handling, and `JoinHandle` + `ResumeUnwind`):

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch05-spawning
```

## Limitations of this first server

The server we just built in `ch05-spawning` works for simple `curl` requests, but it has three serious real-world flaws:

1. **Single `stream.read(...)` assumption**: TCP is a byte stream, not a message protocol. A client's HTTP headers might arrive split across two TCP segments, or a browser using HTTP/1.1 keep-alive might send multiple requests back-to-back on the same socket.
2. **Directory traversal vulnerability**: `root.join(rel)` blindly allows `GET /../../etc/passwd`!
3. **No HTTP/1.1 keep-alive**: Every request tears down the TCP connection.

Let's fix all three properly using `compio::io::framed::Framed` in [Framing & HTTP Parsing](/tutorial/framing).
