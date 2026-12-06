# Scaling Across Cores

So far, all of `mini-static` has run on a single Compio runtime: one OS thread with one `io_uring` / IOCP / `kqueue` driver. A single core can already saturate gigabits of I/O, and keeping tasks thread-local gave us lock-free `Rc<RefCell<_>>` state.

Eventually, though, you will encounter two scaling limits:

1. **CPU-bound work** (hashing files for `ETag`s, gzip/zstd compression, image resizing, TLS handshakes at high volume) blocks the event loop if executed directly inside an async task.
2. **Multi-core throughput**: to use all CPU cores on a server, you want one Compio runtime per core.

Compio gives you clean, explicit tools for both! Enable `dispatcher` and `sync` on [`compio`](https://crates.io/crates/compio/0.20.0-beta.1) alongside [`futures-util`](https://crates.io/crates/futures-util/0.3.34) in `Cargo.toml`:

```toml include=examples/tutorial/ch10-multi-core/Cargo.toml#deps
```

## 1. Offloading CPU-bound work with `spawn_blocking`

Any synchronous computation that takes more than a few tens of microseconds should be offloaded to Compio's blocking thread pool with **`compio::runtime::spawn_blocking`**:

```rust include=examples/tutorial/ch10-multi-core/src/main.rs#spawn_blocking_etag
```

Notice how nicely owned buffers compose with `spawn_blocking`: we move `body: Vec<u8>` into the blocking closure, compute its FNV-1a ETag hash on a worker thread, and return `(etag, body)` with **zero copies**!

> [!NOTE] When to use `spawn_blocking`
> Unlike Tokio, you do **not** need `spawn_blocking` for regular file I/O (`compio::fs::File` is already asynchronous on `io_uring` and IOCP, and automatically uses the driver's thread pool on `polling`). Reserve `spawn_blocking` for CPU-intensive work or third-party synchronous libraries.

## 2. Scaling across cores: Pattern A (`compio::dispatcher::Dispatcher`)

The easiest way to scale an existing server across multiple CPU cores is **`compio::dispatcher::Dispatcher`**.

`Dispatcher` spawns `N` worker OS threads, each running its own independent Compio `Runtime`. Your main runtime accepts incoming connections and dispatches each accepted `TcpStream` to a worker thread:

```rust include=examples/tutorial/ch10-multi-core/src/main.rs#dispatcher_serve
```

Look carefully at the two requirements for `dispatcher.dispatch(f)`:

1. **The closure `f` must be `Send + 'static`** because `f` is sent across a channel to a worker thread before being called. That is why we enabled Compio's **`"sync"`** feature: it switches Compio's internal shared file descriptor reference counts from `Rc` to `Arc`, making `TcpStream` `Send`.
2. **The future returned by `f()` does NOT need to be `Send`!** Once a worker thread receives the closure and invokes `f()`, the resulting async task runs entirely on that worker's single-threaded Compio runtime, so inside the worker you can still use `!Send` futures freely!

> [!TIP] Coming from Tokio?
> Tokio uses a single multi-threaded work-stealing runtime where any task can hop between threads at any `.await` (requiring every future and captured type to be `Send`). Compio's `Dispatcher` only requires the *initial arguments* moved into `dispatch(async move || ...)` to be `Send`; once scheduled on a worker thread, the task stays pinned to that core's runtime for its entire lifetime.

## 3. Scaling across cores: Pattern B (Thread-per-Core with `SO_REUSEPORT`)

If you want maximum scalability with **zero** cross-thread dispatching, and you want to keep your lock-free thread-local `Rc<RefCell<Cache>>` per core without enabling `"sync"`, you can run a pure **shared-nothing thread-per-core** architecture:

1. Spawn `N` OS threads (`std::thread::spawn`), one per CPU core.
2. On each thread, build a `compio::runtime::Runtime` (optionally pinning CPU affinity with `Runtime::builder().thread_affinity(...)`).
3. On supported Unix systems, bind a `TcpListener` on the *same* port in every thread using `compio::net::TcpSocket` with `SO_REUSEPORT`, letting the kernel load-balance incoming connections directly across cores:

```rust include=examples/tutorial/ch10-multi-core/src/main.rs#reuseport_listener
```

### Comparing the two patterns

| Approach | Pros | Tradeoffs |
| -------- | ---- | --------- |
| **`Dispatcher`** | Cross-platform (works identically on Linux, macOS, and Windows); single accept loop; trivial shutdown via `dispatcher.join().await` | Requires `"sync"` feature (`Arc` FDs); accepted sockets cross a thread boundary once |
| **`SO_REUSEPORT` per-thread runtimes** | Zero cross-thread coordination; thread-local `Rc<RefCell<_>>` caches per core; no `"sync"` overhead | Unix-only (`SO_REUSEPORT`); each worker maintains its own cache partition |

## Verify it works

Run both tests in `ch10-multi-core` (verifying multi-worker `Dispatcher` serving + `spawn_blocking` ETag headers + `TcpSocket` reuseport binding):

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch10-multi-core
```

You now know how to build and scale a full Compio application. Before diving into the Compio ecosystem (TLS, `cyper`, Axum, and compatibility adapters), let's pull back the curtain and see how Compio bridges Rust's poll-based `Future` trait to a completion-based kernel proactor in [Completion I/O in Depth](/tutorial/async-in-depth).
