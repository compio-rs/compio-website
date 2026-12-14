# Overview

Welcome to the **Compio** tutorial! Over the next fourteen chapters, we will build **`mini-static`**, a real, concurrent, async HTTP/1.1 static file server, from scratch and step by step. Along the way you will learn Compio's core concepts, idioms, internals, and ecosystem.

> [!WARNING] Pre-release Target (`compio = "=0.20.0-beta.2"`)
> This tutorial targets the upcoming **Compio 0.20** release series, pinned to [`compio`](https://crates.io/crates/compio/0.20.0-beta.2) (`=0.20.0-beta.2`) so every snippet teaches the latest 0.20 APIs, including the `IoBufExt` split, the `PollFd`-based `compio-tls` redesign, and native `io-compat-tokio` support. The HTTP ecosystem chapter (`examples/tutorial/ch13-cyper/`) currently stays pinned to `compio = "=0.20.0-beta.1"` alongside [`cyper`](https://crates.io/crates/cyper/0.10.0-beta.1) (`=0.10.0-beta.1`) until `cyper` publishes a `beta.2`-compatible release. Beta APIs may still see minor adjustments before `0.20.0` stabilizes; every code block in this tutorial is compiled and tested automatically against the pinned examples in `examples/tutorial/`.

## What is Compio?

**Compio** (short for *completion-based I/O*) is a **thread-per-core**, cross-platform asynchronous runtime for Rust built around **proactor** operating system APIs:

- **Linux**: `io_uring` (with automatic fallback to `polling` / `epoll` when enabled)
- **Windows**: IOCP (I/O Completion Ports)
- **macOS & BSDs**: `kqueue` (via `polling`)

Most async Rust runtimes follow the **reactor** (readiness) model: ask the kernel to notify you when a socket is *ready*, then perform a non-blocking `read()` or `write()` yourself. Compio instead follows the **proactor** (completion) model: hand the kernel a buffer and an operation, let the kernel execute the I/O asynchronously, and wake your task once the operation has *completed*.

<div class="diagram">
<svg viewBox="0 0 760 270" width="760" height="270" role="img" aria-label="Reactor readiness model versus Proactor completion model">
  <style>
    .box { fill: var(--bgColor-default); stroke: var(--borderColor-default); stroke-width: 1.5; rx: 8; }
    .accent { fill: var(--bgColor-default); stroke: var(--borderColor-accent-emphasis); stroke-width: 1.8; rx: 8; }
    .heading { font: 600 13px var(--font-heading, system-ui); fill: var(--fgColor-default); }
    .sub { font: 500 11px var(--font-mono, monospace); fill: var(--fgColor-muted); }
    .label { font: 500 11px system-ui, sans-serif; fill: var(--fgColor-default); }
    .arrow { stroke: var(--fgColor-muted); stroke-width: 1.5; fill: none; marker-end: url(#ov-arrow); }
    .arrow-accent { stroke: var(--fgColor-accent); stroke-width: 1.8; fill: none; marker-end: url(#ov-arrow-accent); }
  </style>
  <defs>
    <marker id="ov-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
      <polygon points="0 0, 8 3, 0 6" fill="var(--fgColor-muted)" />
    </marker>
    <marker id="ov-arrow-accent" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
      <polygon points="0 0, 8 3, 0 6" fill="var(--fgColor-accent)" />
    </marker>
  </defs>
  <text x="16" y="24" class="heading">Reactor (Readiness: epoll / kqueue)</text>
  <rect x="16" y="38" width="156" height="68" class="box" />
  <text x="94" y="66" text-anchor="middle" class="heading">Task</text>
  <text x="94" y="86" text-anchor="middle" class="sub">borrows &amp;mut [u8]</text>
  <line x1="172" y1="60" x2="274" y2="60" class="arrow" />
  <text x="223" y="52" text-anchor="middle" class="label">1. wait readable</text>
  <line x1="274" y1="86" x2="175" y2="86" class="arrow" />
  <text x="223" y="102" text-anchor="middle" class="label">2. ready!</text>
  <rect x="280" y="38" width="168" height="68" class="box" />
  <text x="364" y="66" text-anchor="middle" class="heading">OS Readiness Poll</text>
  <text x="364" y="86" text-anchor="middle" class="sub">epoll / kqueue</text>
  <line x1="448" y1="72" x2="554" y2="72" class="arrow" />
  <text x="501" y="62" text-anchor="middle" class="label">3. non-blocking</text>
  <text x="501" y="90" text-anchor="middle" class="sub">read(&amp;mut buf)</text>
  <rect x="560" y="38" width="184" height="68" class="box" />
  <text x="652" y="66" text-anchor="middle" class="heading">Kernel Copy</text>
  <text x="652" y="86" text-anchor="middle" class="sub">disk needs thread pool</text>
  <line x1="16" y1="128" x2="744" y2="128" stroke="var(--borderColor-muted)" stroke-width="1" stroke-dasharray="4 4" />
  <text x="16" y="156" class="heading">Proactor (Completion: Compio on io_uring / IOCP)</text>
  <rect x="16" y="170" width="156" height="72" class="accent" />
  <text x="94" y="200" text-anchor="middle" class="heading">Task</text>
  <text x="94" y="220" text-anchor="middle" class="sub">moves Vec&lt;u8&gt;</text>
  <line x1="172" y1="192" x2="294" y2="192" class="arrow-accent" />
  <text x="233" y="183" text-anchor="middle" class="label">1. submit(op, buf)</text>
  <line x1="294" y1="220" x2="175" y2="220" class="arrow-accent" />
  <text x="233" y="238" text-anchor="middle" class="label">3. BufResult(n, buf)</text>
  <rect x="300" y="170" width="206" height="72" class="accent" />
  <text x="403" y="200" text-anchor="middle" class="heading">Compio Proactor</text>
  <text x="403" y="220" text-anchor="middle" class="sub">owns buf until done</text>
  <line x1="506" y1="206" x2="574" y2="206" class="arrow-accent" />
  <text x="540" y="196" text-anchor="middle" class="label">2. I/O</text>
  <rect x="580" y="170" width="164" height="72" class="accent" />
  <text x="662" y="200" text-anchor="middle" class="heading">OS Kernel</text>
  <text x="662" y="220" text-anchor="middle" class="sub">net + true async disk</text>
</svg>
</div>

This single design choice drives three defining features of Compio:

1. **Owned buffers**: Because the kernel writes directly into your buffer while your task is suspended, I/O methods take ownership of the buffer (`Vec<u8>`, `Bytes`, `Slice<B>`, etc.) and hand it back inside a `BufResult` when finished.
2. **True async file I/O**: Unlike `epoll`, both `io_uring` and IOCP support asynchronous regular-file I/O natively, so `compio::fs::File` fits seamlessly alongside `compio::net::TcpStream`.
3. **Thread-per-core (`!Send`) tasks**: Each Compio runtime runs on a single OS thread with its own driver and task queue. Spawned futures do **not** have to be `Send`, so local state can live in `Rc<RefCell<T>>` with zero atomic contention. When you want to saturate multiple CPU cores, you run multiple runtimes (`compio::dispatcher::Dispatcher` or `SO_REUSEPORT`).

> [!TIP] Coming from Tokio?
> If you already know Tokio, this tutorial is still self-contained; you don't need to translate everything mentally. Look for short **"Coming from Tokio?"** callouts like this one wherever Compio intentionally takes a different path from Tokio's work-stealing, borrowed-buffer design.

## What we're building

To showcase both asynchronous networking **and** true completion-based file I/O, we will build **`mini-static`**: an async HTTP/1.1 static file server. Across the tutorial, it grows from a 12-line file reader into a production-style server:

| Part | Chapters | What you'll build |
| ---- | -------- | ----------------- |
| **Getting Started** | Overview, Setup, Hello Compio | Set up Compio and read your first file asynchronously with `BufResult` |
| **Building `mini-static`** | Buffers & I/O, TCP & Spawning, Framing, Shared State, Channels, Select & Shutdown, Multi-core, Async in Depth | Stream files over TCP, parse HTTP/1.1 with `Framed`, add an `Rc<RefCell<_>>` cache, stream access logs over [`flume`](https://crates.io/crates/flume/0.12.0), enforce timeouts & `ctrl_c` graceful shutdown, scale across cores, and explore proactor internals |
| **Ecosystem & Interop** | TLS (HTTPS), Cyper & Axum, Compatibility | Upgrade to HTTPS with `compio-tls`, test & build HTTP apps with [`cyper`](https://crates.io/crates/cyper/0.10.0-beta.1) and [`cyper-axum`](https://crates.io/crates/cyper-axum/0.10.0-beta.1), and bridge `futures_util::io`, `tokio::io`, and `std::io` |

## Prerequisites

You should be comfortable with standard Rust (ownership, borrowing, traits, error handling with `Result` and `?`, and basic `async`/`await` syntax). Prior experience with another async runtime is helpful but not required.

If you want to explore the low-level design docs alongside the tutorial, check out the [Reference](/reference/preface) section at any time.

Let's get your project set up in [Setup](/tutorial/setup).
