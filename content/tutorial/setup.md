# Setup

Before writing any code, let's make sure your Rust toolchain is ready and create a fresh Cargo project for `mini-static`.

> [!WARNING] Pre-release Version Pinning (`=0.20.0-beta.2`)
> Because we are targeting a pre-release (`0.20.0-beta.2`), always pin the exact version with `=` in `Cargo.toml` (for example `compio = { version = "=0.20.0-beta.2", ... }`). In Cargo's SemVer rules, a plain `"0.20.0-beta.2"` requirement also matches newer betas (`0.20.0-beta.3`, etc.), which can introduce breaking pre-release changes. All verified examples in `examples/tutorial/` commit `Cargo.lock` and are checked with `cargo test --locked`.

## 1. Install Rust

If you don't have Rust installed yet, follow the instructions at [rustup.rs](https://rustup.rs/). The tutorial examples use **Rust Edition 2024** (Rust 1.85+). Verify your version:

```bash
rustc --version
cargo --version
```

## 2. Create the project

Create a new binary crate called `mini-static`:

```bash
cargo new mini-static
cd mini-static
```

Open `Cargo.toml` and add [`compio`](https://crates.io/crates/compio/0.20.0-beta.2) with the `macros` and `fs` features to start:

```toml include=examples/tutorial/ch03-hello/Cargo.toml#deps
```

## 3. Feature flags at a glance

Compio is organized as a workspace of modular crates re-exported through the top-level `compio` crate behind feature flags. Keeping features opt-in keeps compile times fast and binary sizes small.

Here are the features we will enable progressively throughout the tutorial:

| Feature | Enables | First used in |
| ------- | ------- | ------------- |
| `runtime` *(default)* | Single-threaded async runtime, `spawn`, `spawn_blocking` | Hello Compio |
| `io-uring` *(default)* | Linux `io_uring` driver (ignored on Windows/macOS) | Hello Compio |
| `macros` | `#[compio::main]` and `#[compio::test]` | Hello Compio |
| `fs` | Async `File`, `OpenOptions`, filesystem helpers | Hello Compio |
| `bytes` | `IoBuf` / `IoBufMut` support for `bytes::Bytes` / `BytesMut` | Buffers & I/O |
| `net` | `TcpListener`, `TcpStream`, `TcpSocket`, UDP, Unix sockets | TCP & Spawning |
| `time` | `sleep`, `timeout`, `interval` | Select & Shutdown |
| `signal` | `ctrl_c` and OS signal handling | Select & Shutdown |
| `dispatcher` | Multi-threaded `Dispatcher` managing worker runtimes | Scaling Across Cores |
| `sync` | Makes sockets/files `Send` for cross-thread dispatch | Scaling Across Cores |
| `rustls`, `ring` | `compio::tls` backed by `rustls` + `ring` | TLS (HTTPS) |
| `io-compat-tokio` | `AsyncStream` (`futures_util::io`), `tokio::io` traits, and `SyncStream` (`std::io`) | Compatibility |

> [!TIP] Coming from Tokio?
> Tokio offers a `features = ["full"]` shortcut; Compio similarly has `features = ["all"]`, but for real applications it is better to enable only what you use, especially because `all` pulls in multiple TLS stacks, QUIC, and WebSocket dependencies.

## 4. Platform drivers

You don't need any platform-specific code to follow this tutorial. Compio automatically selects the native completion driver for your operating system:

- **Linux**: Uses `io_uring` by default (requires Linux kernel 5.6+). If you need to support older kernels or containers where `io_uring` syscalls are blocked by `seccomp` (common in some Docker defaults), enable the `polling` feature alongside `io-uring` so Compio automatically falls back to `epoll`:
  ```toml
  compio = { version = "=0.20.0-beta.2", features = ["macros", "fs", "polling"] }
  ```
- **Windows**: Uses IOCP natively with zero extra configuration.
- **macOS & BSDs**: Automatically uses the `polling` driver (`kqueue`), offloading blocking filesystem calls to Compio's internal thread pool behind the scenes.

## Running the verified workspace

Every chapter from here on is backed by a standalone, tested crate under `examples/tutorial/` in the website repository. You can run any chapter directly or run the entire test suite:

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml
cargo test --locked --manifest-path examples/tutorial/ch13-cyper/Cargo.toml
```

Now let's write our first Compio program in [Hello Compio](/tutorial/hello-compio).
