# HTTP Ecosystem: Cyper & Axum

Up to now we built `mini-static`'s HTTP/1.1 framing and routing by hand so we could see every byte flowing between `compio::fs` and `compio::net`. For production web services and HTTP clients, the Compio organization maintains **`cyper`**, an HTTP stack built on **Compio** and **Hyper**:

- **[`cyper`](https://crates.io/crates/cyper/0.10.0-beta.1)**: a high-level async HTTP client (inspired by `reqwest`) supporting HTTP/1.1, HTTP/2, HTTP/3 (via `compio-quic`), TLS, cookies, decompression, and JSON.
- **[`cyper-axum`](https://crates.io/crates/cyper-axum/0.10.0-beta.1)**: a drop-in adapter that lets you serve standard **[`axum`](https://crates.io/crates/axum/0.8.9)** routers directly on a Compio `TcpListener`!

Add [`axum`](https://crates.io/crates/axum/0.8.9), [`cyper`](https://crates.io/crates/cyper/0.10.0-beta.1), [`cyper-axum`](https://crates.io/crates/cyper-axum/0.10.0-beta.1), and [`serde`](https://crates.io/crates/serde/1.0.229) alongside [`compio`](https://crates.io/crates/compio/0.20.0-beta.1) in `Cargo.toml`:

```toml include=examples/tutorial/ch13-cyper/Cargo.toml#deps
```

> [!NOTE] Beta Cohort Compatibility
> `cyper = "=0.10.0-beta.1"` and `cyper-axum = "=0.10.0-beta.1"` are currently built against the `compio 0.20.0-beta.1` cohort (`compio-net 0.13.0-beta.1`, before `0.20.0-beta.2`'s `SocketWithState` change). Pinning `compio-buf = "=0.9.0-beta.1"` alongside `compio = "=0.20.0-beta.1"` keeps Cargo from resolving transitive `compio-*` crates to `beta.2` on a fresh `Cargo.lock` (or you can run the checked-in standalone example directly with `cargo test --locked --manifest-path examples/tutorial/ch13-cyper/Cargo.toml`) until `cyper` publishes a `beta.2`-compatible release. Enabling `ring` on `compio` supplies the `rustls` crypto provider used by `cyper`'s `rustls` feature.

## 1. Building an Axum app powered by Compio

With `cyper-axum`, you write ordinary Axum routes, extractors (`State`, `Path`), and responses (`Json`, `IntoResponse`), while still using `compio::fs::File` for true completion-based file I/O inside your handlers!

```rust include=examples/tutorial/ch13-cyper/src/main.rs#axum_router
```

### Bridging Axum's `Send` requirement with `!Send` Compio I/O

Look closely at `serve_file` above; this is one of the most useful practical tricks in the Compio ecosystem:

- **`axum::routing::get` requires every handler future to be `Send`** (a legacy constraint inherited from Hyper/Tower's Tokio origins).
- **`compio::fs::File` futures are `!Send`** because Compio is thread-per-core.
- **The solution**: spawn the local Compio I/O block with `compio::runtime::spawn(async move { ... })` and `.await` its `JoinHandle`! Because `JoinHandle<T>` **is `Send`** whenever `T: Send` (here `io::Result<Vec<u8>>`), Axum's `Send` bound is satisfied cleanly while your file read still executes locally on the same Compio runtime thread with zero locks!

> [!TIP] Coming from Tokio?
> Serving an Axum router on Compio looks almost identical to `axum::serve`: replace `tokio::net::TcpListener` with `compio::net::TcpListener`, and replace `axum::serve(listener, app)` with `cyper_axum::serve(listener, app)`. Graceful shutdown works the same way too via `.with_graceful_shutdown(signal)`.

## 2. Serving the router with `cyper_axum::serve`

```rust include=examples/tutorial/ch13-cyper/src/main.rs#axum_serve
```

## 3. Querying HTTP servers with `cyper::Client`

Now let's write an async HTTP client helper with `cyper::Client` to query `/health` and `/files/...`:

```rust include=examples/tutorial/ch13-cyper/src/main.rs#cyper_client
```

Notice two ergonomic details in `cyper 0.10.0-beta.1`:
- `cyper::Client::new()?` returns `Result<Client, cyper::Error>` (propagating TLS verifier or builder initialization errors cleanly).
- `client.get(url)?.send().await?` mirrors `reqwest`'s fluent builder API, while running natively on Compio's runtime.

## Verify client and server together

Our integration test spins up `cyper_axum::serve(listener, router).with_graceful_shutdown(...)` on an ephemeral port and queries `/health`, `/files/greeting.txt`, and `/files/missing.txt` using `cyper::Client`:

```bash
cargo test --locked --manifest-path examples/tutorial/ch13-cyper/Cargo.toml
```

What if you need to use an existing third-party crate that expects `futures_util::io`, `tokio::io`, or even synchronous `std::io::{Read, Write}` streams? Let's wrap up the tutorial with Compio's compatibility adapters in [Ecosystem Compatibility](/tutorial/compat).
