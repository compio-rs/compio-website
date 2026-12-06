# Channels

In Chapter 7 we shared an in-memory cache with `Rc<RefCell<_>>` because every lookup and update completed synchronously in nanoseconds.

Now suppose we want `mini-static` to write an **access log** (`access.log`) recording every HTTP request (`peer`, `method`, `path`, `status`, `bytes`). If every connection task tried to write directly to the same `compio::fs::File`:

- We'd have to coordinate the growing file `offset` across concurrent async writes (remember `File::write_all_at` takes an explicit offset!).
- Slow disk flushes could stall connection handlers directly unless decoupled.

This is the classic case for **message passing via channels**: give **one** dedicated background task sole ownership of the log file and its write offset, and let every connection task send `AccessLog` messages to it over a bounded channel.

## Choosing a channel crate in Compio

Compio intentionally stays lean and runtime-focused: it does **not** bundle its own MPSC/MPMC channel implementation. Instead, it composes cleanly with standard runtime-agnostic async channel crates from the Rust ecosystem.

In this tutorial we use **[`flume`](https://crates.io/crates/flume/0.12.0)** (which Compio's own `compio-dispatcher` crate already uses internally):

- Supports both `async` (`send_async` / `recv_async`) and synchronous (`send` / `recv`) calls
- Works identically within a single Compio runtime *and* across multiple OS threads
- Supports MPSC and MPMC with clean bounded backpressure

Add [`flume`](https://crates.io/crates/flume/0.12.0) alongside [`compio`](https://crates.io/crates/compio/0.20.0-beta.1) and [`futures-util`](https://crates.io/crates/futures-util/0.3.34) in `Cargo.toml`:

```toml include=examples/tutorial/ch08-channels/Cargo.toml#deps
```

> [!TIP] Coming from Tokio?
> In Tokio you'd typically reach for `tokio::sync::mpsc`. In Compio, runtime-agnostic crates like `flume`, `async-channel`, or `futures-channel` fill the same role (and the Compio ecosystem also publishes [`see`](https://docs.rs/see) as a runtime-agnostic watch channel alternative to `tokio::sync::watch`).

## 1. Defining the message and the background logger task

First, define the structured log entry sent over the channel:

```rust include=examples/tutorial/ch08-channels/src/main.rs#log_types
```

Next, write the background task that exclusively owns `access.log` and its append `offset`:

```rust include=examples/tutorial/ch08-channels/src/main.rs#logger_task
```

Look closely at what makes this task so clean:

1. **`OpenOptions::new().create(true).write(true).open(&log_path).await?`**: opens (or creates) the file asynchronously, and `file.metadata().await?.len()` initializes `offset` to the current end of the file so restarts append rather than overwrite.
2. **Zero locks on `offset`**: because `run_access_logger` is the *only* owner of `file` and `offset`, writes are naturally serialized in arrival order.
3. **Clean EOF via channel closing**: `while let Ok(entry) = rx.recv_async().await` keeps running until every `flume::Sender<AccessLog>` clone has been dropped, then exits the loop and calls `file.close().await` so every pending write is flushed before shutdown!

## 2. Sending log entries from connection tasks

Each connection task receives a cloned `flume::Sender<AccessLog>` and sends an entry after serving each request:

```rust include=examples/tutorial/ch08-channels/src/main.rs#handle_connection
```

## 3. Wiring up a bounded channel in `main`

Always prefer **`flume::bounded(capacity)`** over `unbounded()` in servers. If the disk falls behind a traffic spike, a bounded channel applies natural backpressure instead of letting queued `AccessLog` structs grow without bound until OOM:

```rust include=examples/tutorial/ch08-channels/src/main.rs#main
```

## Verify it works

Run the test, which serves two requests (`/index.html` and `/missing`), drops the server's sender clones, joins the logger task, and verifies both lines were written asynchronously to `access.log`:

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch08-channels
```

Our server now streams files, parses framed HTTP/1.1 keep-alive requests, caches hot files locally, and logs asynchronously to disk, but right now pressing `Ctrl-C` kills it abruptly (potentially dropping queued log entries), idle clients can hold sockets open forever, and cached files never expire! Let's solve all three in [Select & Graceful Shutdown](/tutorial/select-and-shutdown).
