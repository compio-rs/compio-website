# Shared State

Every real static file server benefits from sharing state across concurrent connections, such as an in-memory cache for frequently requested small files and live counters for requests, cache hits, and bytes served.

This is where Compio's **thread-per-core** architecture shines.

## Local-first shared state: `Rc<RefCell<T>>`

In a multi-threaded work-stealing runtime, any state shared across spawned tasks must be `Send + Sync`, which forces you into `Arc<Mutex<T>>` (or `Arc<RwLock<T>>`), paying for atomic reference counting and lock synchronization even when contending on a single hot map.

In Compio, every task spawned with `compio::runtime::spawn` runs on the **same single OS thread** and never migrates. That means you can share mutable state across thousands of concurrent connections using plain **`Rc<RefCell<T>>`**:

```rust include=examples/tutorial/ch07-shared-state/src/main.rs#state
```

- **Zero atomic operations**: cloning `Rc` is a non-atomic integer increment.
- **Zero OS mutexes or poisoning**: `RefCell` enforces Rust's aliasing rules at runtime with a single local counter.
- **No `.lock().unwrap()` noise**: every borrow is instantaneous and cannot deadlock.

> [!TIP] Coming from Tokio?
> In Tokio's multi-threaded runtime, capturing an `Rc<RefCell<_>>` inside `tokio::spawn` fails to compile because `Rc` is `!Send`. In Compio, `compio::runtime::spawn` only requires `Future + 'static`, so `Rc<RefCell<_>>` is the **primary idiomatic way** to share per-runtime state. (Later, in [Scaling Across Cores](/tutorial/multi-core), we will see how thread-per-core architectures keep an independent `Rc<RefCell<_>>` per CPU core!)

## Sharing `SharedState` across spawned connections

In `serve`, we simply clone the `Rc` handle for each accepted connection and move it into the spawned task:

```rust include=examples/tutorial/ch07-shared-state/src/main.rs#serve
```

## The golden rule: never hold a `RefCell` borrow across `.await`

There is one crucial rule when using `RefCell` in async code:

> [!WARNING] Never hold `Ref` or `RefMut` across an `.await` point
> If Task A calls `let mut st = state.borrow_mut();` and then hits `.await` while still holding `st`, the runtime will switch to Task B on the same thread. If Task B also calls `state.borrow()` or `state.borrow_mut()`, **`RefCell` will panic with `already mutably borrowed`!**

The fix is simple and mechanical: **always wrap `RefCell` borrows inside a tight block `{ ... }`** (or helper method) that extracts/clones what you need and drops the guard *before* any `.await`:

```rust include=examples/tutorial/ch07-shared-state/src/main.rs#borrow_scope
```

Trace all three critical sections in `serve_path`:

1. **`/_stats` endpoint**: borrows `state.borrow()`, formats the response string inside `{ ... }`, drops the `Ref` guard, and only then `.await`s `write_bytes`.
2. **Cache lookup**: increments `total_requests`, checks `st.cache.get(&file_path)`, clones the small `CachedFile` on hit, and drops `RefMut` at `}` before writing to the socket.
3. **Cache miss**: opens and reads the file from disk with **no** active borrow, briefly acquires `borrow_mut()` to insert small files (`<= 64 KiB`) into the cache, drops `RefMut`, and writes the HTTP response. Large files bypass the cache and stream in 16 KiB chunks just like Chapter 5.

### What if you *do* need a lock held across `.await`?

Rarely, you need mutual exclusion across multiple async steps (for example, preventing two tasks from simultaneously running the same multi-step async initialization). In that case, reach for an async-aware lock (such as `futures_util::lock::Mutex` or the `synchrony` crate's unsync `Mutex`), or, even better, move ownership of the resource into a single dedicated task and talk to it over a **channel**.

## Verify it works

Run the chapter test, which requests `/hello.txt` twice and verifies `/_stats` reports `requests=2 cache_hits=1`:

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch07-shared-state
```

Notice we didn't have to touch `Arc` or `Mutex` once! Next, let's see when **message passing** beats shared mutable state by adding an asynchronous access-log writer task in [Channels](/tutorial/channels).
