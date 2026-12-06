# Select & Graceful Shutdown

Real network servers must handle **time** and **lifecycle** cleanly:

1. **Idle timeouts**: an HTTP/1.1 keep-alive client that opens a socket and stops sending bytes shouldn't pin a task and file descriptor forever.
2. **Periodic background work**: cached files in Chapter 7 stay cached forever unless a background task evicts stale entries.
3. **Graceful shutdown**: pressing `Ctrl-C` should stop accepting new connections, let in-flight requests finish (up to a deadline), stop background tasks, and flush every queued access log to disk before exiting.

Enable the `time` and `signal` features on [`compio`](https://crates.io/crates/compio/0.20.0-beta.1) alongside [`flume`](https://crates.io/crates/flume/0.12.0) and [`futures-util`](https://crates.io/crates/futures-util/0.3.34) in `Cargo.toml`:

```toml include=examples/tutorial/ch09-select-shutdown/Cargo.toml#deps
```

## 1. Per-request timeouts (`compio::time::timeout`)

Compio provides `compio::time::sleep`, `compio::time::timeout`, and `compio::time::interval`. Wrapping `requests.next()` in `timeout(idle_timeout, ...)` disconnects silent keep-alive clients cleanly:

```rust include=examples/tutorial/ch09-select-shutdown/src/main.rs#connection_timeout
```

> [!WARNING] Cancellation safety with `Framed` and `BufReader`
> Notice that when `timeout(idle_timeout, requests.next()).await` returns `Err(_)`, we **immediately `break` and drop `requests`**.
>
> In completion-based I/O, `Framed` and `BufReader` move their internal owned buffer into the kernel driver while waiting for bytes. If their read future is cancelled (dropped by `timeout` or `select!`) mid-operation, that buffer is no longer inside `Framed`, so polling the same `Framed` again would panic! Breaking out of the loop and dropping the connection is completely safe, and it is the right behavior for an idle-connection timeout anyway.

## 2. Racing futures with `futures_util::select!`

Just like channels, Compio doesn't define its own `select!` macro; it works directly with `futures_util::select!` (which requires fused futures via `FutureExt::fuse()`).

Let's use `compio::time::interval` + `select!` to build a periodic cache sweeper that evicts entries older than `ttl` and stops cleanly when `stop_rx` closes:

```rust include=examples/tutorial/ch09-select-shutdown/src/main.rs#cache_sweeper
```

Notice two important details with `futures_util::select!`:

1. **Pinning long-lived futures outside the loop**: `let mut stop = pin!(stop_rx.recv_async().fuse());` is created **once** outside the loop so we don't recreate the receiver future on every tick.
2. **`.fuse()`**: `futures_util::select!` requires each branch to implement `FusedFuture`, which `.fuse()` provides.

> [!TIP] Coming from Tokio?
> `tokio::select!` does not require `.fuse()` because Tokio tracks branch completion internally, whereas `futures_util::select!` requires `.fuse()` (and `pin!` for futures reused across loop iterations). Also remember that dropping an uncompleted Compio `BufReader` / `Framed` branch inside `select!` invalidates that buffered wrapper, so never poll it again after cancellation.

## 3. Graceful shutdown with `compio::signal::ctrl_c()`

Putting everything together, let's write `serve_until` parameterized by any `shutdown: impl Future<Output = ()>` (so production passes `compio::signal::ctrl_c()` while tests can trigger shutdown programmatically via a channel):

```rust include=examples/tutorial/ch09-select-shutdown/src/main.rs#graceful_shutdown
```

Trace the 3-phase shutdown sequence once `shutdown` resolves:

1. **Stop background timers**: `drop(stop_tx)` immediately wakes `run_cache_sweeper` so it exits cleanly.
2. **Drain active connections**: Remember from Chapter 5 that we kept connection `JoinHandle`s in `active` instead of calling `.detach()`! We wait for every in-flight request to finish, bounded by a 5-second hard deadline via `timeout(Duration::from_secs(5), drain)`. Any still-stuck connection handle dropped after the deadline is cancelled cleanly.
3. **Flush access logs**: Dropping our last `log_tx` (after all connection tasks have dropped theirs) closes the `flume` channel, causing `run_access_logger` to finish writing all queued lines and close `access.log` cleanly.

And `main` simply wires `compio::signal::ctrl_c()` into `serve_until`:

```rust include=examples/tutorial/ch09-select-shutdown/src/main.rs#main
```

## Verify it works

Run this chapter's automated test, which verifies (1) normal requests succeed, (2) an idle client is closed automatically after 80 ms, and (3) triggering shutdown drains everything and flushes `access.log`:

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch09-select-shutdown
```

Everything we've built so far runs blazingly fast on a single CPU core. Next, let's scale `mini-static` across **all** CPU cores and learn how to offload CPU-bound work without stalling our completion event loop in [Scaling Across Cores](/tutorial/multi-core).
