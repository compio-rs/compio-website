# Completion I/O in Depth

By now you've written completion-based file I/O, TCP servers, framed parsers, channels, timers, and multi-core dispatchers. Let's open the hood and understand *how* Compio bridges Rust's poll-based `Future` model to completion-based kernel APIs, and why every rule we learned (owned buffers, `BufResult`, cancellation safety, `file.close().await`) exists.

Enable `macros`, `fs`, and `time` on [`compio`](https://crates.io/crates/compio/0.20.0-beta.1) in `Cargo.toml`:

```toml include=examples/tutorial/ch11-async-in-depth/Cargo.toml#deps
```

## 1. Rust's `Future` is poll-driven

At the language level, every `async fn` compiles down to a state machine implementing `std::future::Future`:

```rust
pub trait Future {
    type Output;
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output>;
}
```

A `Future` does nothing until an executor calls `poll()`. If it isn't done yet, it returns `Poll::Pending` and arranges for `cx.waker().wake()` to be called once progress can be made. Here is the smallest complete hand-written `Future` demonstrating that contract:

```rust include=examples/tutorial/ch11-async-in-depth/src/main.rs#manual_future
```

Notice the mismatch between Rust's `Future` trait and completion-based OS kernels:

- Rust assumes nothing external holds pointers into your `Future` while it is suspended; dropping a `Future` frees its stack frame immediately.
- Completion-based kernels (`io_uring` and IOCP) hold a raw pointer to your I/O buffer **in kernel space** for the entire duration of the operation, even if your Rust task is dropped!

## 2. How Compio bridges `Future::poll` to a proactor

Compio solves this mismatch cleanly by splitting ownership across two layers:

1. **The `Submit<T: OpCode>` future** (owned by your task): holds only a lightweight **operation key** (`Key<T>`) referencing an entry stored inside the driver, *not* the buffer itself.
2. **The `Proactor` driver** (`compio-driver`, owned by the thread's `Runtime`): stores the boxed `OpCode` (which owns both the buffer `B` and a clone of the `SharedFd`) in a driver-owned slab/slotmap until the kernel posts a completion event.

<div class="diagram">
<svg viewBox="0 0 760 286" width="760" height="286" role="img" aria-label="Compio Future poll to Proactor submission and completion lifecycle">
  <style>
    .box { fill: var(--bgColor-default); stroke: var(--borderColor-default); stroke-width: 1.5; rx: 8; }
    .accent { fill: var(--bgColor-default); stroke: var(--borderColor-accent-emphasis); stroke-width: 1.8; rx: 8; }
    .title { font: 600 13px var(--font-heading, system-ui); fill: var(--fgColor-default); }
    .mono { font: 500 11px var(--font-mono, monospace); fill: var(--fgColor-muted); }
    .label { font: 500 11px system-ui, sans-serif; fill: var(--fgColor-default); }
    .arrow { stroke: var(--fgColor-accent); stroke-width: 1.7; fill: none; marker-end: url(#depth-arrow); }
    .muted-arrow { stroke: var(--fgColor-muted); stroke-width: 1.5; stroke-dasharray: 4 3; fill: none; marker-end: url(#depth-arrow-m); }
  </style>
  <defs>
    <marker id="depth-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
      <polygon points="0 0, 8 3, 0 6" fill="var(--fgColor-accent)" />
    </marker>
    <marker id="depth-arrow-m" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
      <polygon points="0 0, 8 3, 0 6" fill="var(--fgColor-muted)" />
    </marker>
  </defs>
  <rect x="18" y="18" width="194" height="84" class="accent" />
  <text x="115" y="45" text-anchor="middle" class="title">1. Task / Submit&lt;Op&gt;</text>
  <text x="115" y="65" text-anchor="middle" class="mono">holds Key&lt;Op&gt; only</text>
  <text x="115" y="83" text-anchor="middle" class="mono">(no raw buffer ptr)</text>
  <line x1="212" y1="60" x2="294" y2="60" class="arrow" />
  <text x="253" y="50" text-anchor="middle" class="label">poll() #1</text>
  <rect x="300" y="18" width="214" height="84" class="accent" />
  <text x="407" y="45" text-anchor="middle" class="title">2. Runtime &amp; Proactor</text>
  <text x="407" y="65" text-anchor="middle" class="mono">stores OpCode { fd, buf }</text>
  <text x="407" y="83" text-anchor="middle" class="mono">+ Waker in driver table</text>
  <line x1="514" y1="60" x2="578" y2="60" class="arrow" />
  <text x="546" y="50" text-anchor="middle" class="label">SQE / IOCP</text>
  <rect x="584" y="18" width="158" height="84" class="box" />
  <text x="663" y="45" text-anchor="middle" class="title">3. OS Kernel</text>
  <text x="663" y="65" text-anchor="middle" class="mono">executes I/O into</text>
  <text x="663" y="83" text-anchor="middle" class="mono">driver-owned buf</text>
  <path d="M 663 102 L 663 176 L 520 176" class="arrow" />
  <text x="588" y="166" text-anchor="middle" class="label">CQE / completion</text>
  <rect x="300" y="138" width="214" height="94" class="box" />
  <text x="407" y="164" text-anchor="middle" class="title">4. Completion Reaped</text>
  <text x="407" y="184" text-anchor="middle" class="mono">if alive: wake Waker</text>
  <text x="407" y="202" text-anchor="middle" class="mono">if dropped: free buf safely</text>
  <text x="407" y="220" text-anchor="middle" class="mono">(zero use-after-free)</text>
  <path d="M 300 176 L 138 176 L 138 106" class="arrow" />
  <text x="219" y="166" text-anchor="middle" class="label">poll() #2: BufResult</text>
  <path d="M 88 102 L 88 260 L 407 260 L 407 236" class="muted-arrow" />
  <text x="247" y="276" text-anchor="middle" class="label">if future dropped early: mark cancelled in driver table</text>
</svg>
</div>

Trace both outcomes:

- **Normal completion**:
  1. First `poll()` submits the `OpCode` (owning the buffer and `SharedFd`) into the `Proactor`, registers the task's `Waker`, and returns `Poll::Pending`.
  2. When the event loop has no immediately runnable tasks, `Runtime` parks inside the driver waiting for completions (`io_uring_enter`, `GetQueuedCompletionStatusEx`, or `polling::Poller::wait`).
  3. The kernel finishes the I/O and posts a completion entry. The `Proactor` stores the result and wakes the task's `Waker`.
  4. On the second `poll()`, `Submit` takes the completed `OpCode` back out of the driver table and returns `BufResult(res, buf)` to your code!
- **Early cancellation (dropping the future mid-flight)**:
  1. `Submit::drop` tells the `Proactor` to mark that operation key as cancelled (and submits a best-effort async cancel request to the kernel).
  2. Crucially, **the driver does NOT free the buffer yet!** It keeps the `OpCode` (and its buffer + `SharedFd`) alive in the table until the kernel actually posts the completion or cancellation CQE.
  3. Once the kernel confirms it is done touching the buffer, the `Proactor` silently drops the `OpCode` and frees the buffer.

This is why dropping an in-flight Compio future is **100% memory-safe**, even when raced against a zero-duration timeout:

```rust include=examples/tutorial/ch11-async-in-depth/src/main.rs#cancellation_safety
```

And now you can also see **why** `BufReader` and `Framed` cannot be reused after cancelling a read: their internal buffer was moved into the driver-owned `OpCode`. When you dropped the `fill_buf()` / `next()` future, the driver took ownership of freeing that buffer upon late completion, so `BufReader` never gets its buffer back.

## 3. Inspecting the active driver at runtime

Compio selects the best driver for your platform at runtime (or you can configure it explicitly via `Runtime::builder().with_proactor(...)`). You can inspect which backend is active via `Runtime::with_current`:

```rust include=examples/tutorial/ch11-async-in-depth/src/main.rs#driver_type
```

| Driver | Platforms | File I/O | Network I/O |
| ------ | --------- | -------- | ----------- |
| `io_uring` | Linux 5.6+ | Native async SQE/CQE | Native async SQE/CQE |
| `IOCP` | Windows | Native overlapped I/O | Native overlapped I/O |
| `polling` | macOS, BSDs, fallback Linux | Driver thread pool | Non-blocking `kqueue` / `epoll` |

For deep platform-specific driver details (IOCP handle attachment, `io_uring` CQE/SQE sizes, FreeBSD AIO), see the [Driver Reference](/reference/compio/driver).

## 4. Cooperative scheduling and `event_interval`

Because each Compio runtime runs on one thread, tasks cooperate by yielding at `.await` points. Inside the executor loop, Compio polls ready tasks up to a configurable tick budget (`RuntimeBuilder::event_interval`) before flushing new submissions and reaping kernel completions, which prevents a chatty in-memory task loop from starving network or timer completions.

Run this chapter's tests:

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch11-async-in-depth
```

You have completed the entire core Compio track! In Part 3 (**Ecosystem & Interop**), we will upgrade `mini-static` to HTTPS with [TLS (HTTPS)](/tutorial/tls), integrate with HTTP clients and Axum via [`cyper` & `cyper-axum`](/tutorial/cyper), and bridge poll-based crates via [Ecosystem Compatibility](/tutorial/compat).
