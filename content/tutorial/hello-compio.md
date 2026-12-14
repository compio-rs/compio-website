# Hello Compio

Let's start with the most distinctly Compio "Hello World" possible: opening and reading a file asynchronously with completion-based I/O.

Replace `src/main.rs` with the following program:

```rust include=examples/tutorial/ch03-hello/src/main.rs#main
```

Run it from your project root:

```bash
cargo run
```

You should see the contents of your `Cargo.toml` printed to stdout along with the byte count. Even in this tiny program, four key Compio concepts are already at work. Let's unpack each one.

## 1. `#[compio::main]`

Rust's `fn main()` is synchronous and cannot be `async`. The `#[compio::main]` attribute macro transforms your `async fn main()` into a regular `fn main()` that creates a single-threaded [`compio::runtime::Runtime`](/reference/compio/runtime) and blocks on your root future:

```rust
fn main() -> std::io::Result<()> {
    compio::runtime::Runtime::new()?.block_on(async {
        // your async body runs here
        Ok(())
    })
}
```

For unit and integration tests, Compio provides the companion `#[compio::test]` macro, which spins up a fresh runtime per test function.

## 2. Opening a file is `async`

```rust
let file = File::open("Cargo.toml").await?;
```

Notice the `.await` on `File::open`. Opening a file touches the filesystem (potentially across a network mount or cold disk cache), so Compio submits an asynchronous open operation to the OS proactor instead of blocking the event loop.

## 3. Owned buffers and `BufResult`

Now look closely at the read call:

```rust
let BufResult(res, buffer) =
    file.read_to_end_at(Vec::with_capacity(1024), 0).await;
let read = res?;
```

There are three things here that will immediately jump out if you have used `std::fs` or Tokio:

1. **We pass `Vec::with_capacity(1024)` by value, not `&mut buffer`.**
   In completion-based I/O, the OS kernel writes directly into your buffer's memory *after* the operation is submitted. If Rust allowed borrowing `&mut buffer` on the stack, dropping or moving the future mid-operation would leave the kernel writing into freed or moved memory (a use-after-free). Moving an owned heap buffer into the call eliminates that entire class of bugs at compile time.
2. **We pass an explicit offset (`0`).**
   Asynchronous file handles on completion APIs like Windows IOCP do not maintain an implicit seek cursor; `AsyncReadAtExt::read_to_end_at` starts at byte offset `0` and loops until EOF.
3. **The return type is `BufResult<usize, Vec<u8>>`, not `io::Result<usize>`.**
   Because we moved the buffer *into* `read_to_end_at`, Compio has to give the buffer *back* when the operation completes, **even if an error occurred**. `BufResult<T, B>` is a plain tuple struct:
   ```rust
   pub struct BufResult<T, B>(pub std::io::Result<T>, pub B);
   ```
   You can destructure it with `let BufResult(res, buffer) = ...` and propagate `res?`, or handle both the result and buffer directly with `match` or `if let`.

> [!NOTE] What about `buf_try!` and nightly `?`?
> Compio provides a `compio::buf::buf_try!` macro for `BufResult` error handling on stable Rust. It is not magic: under the hood it is just a `match` on `BufResult` that returns early on `Err` and extracts `(val, buf)` on `Ok`.
>
> If you are on a nightly Rust toolchain and enable the `nightly` (or `try_trait_v2`) feature on `compio`, `BufResult` also implements Rust's unstable `Try` trait so you can use `?` directly:
>
> ```rust
> let (read, buffer) = file.read_to_end_at(Vec::with_capacity(1024), 0).await?;
> ```
>
> Inside a function returning `BufResult<T, B>`, `?` propagates both the error and the buffer; inside a function returning `Result<T, E>` (such as `std::io::Result<()>`), `?` propagates the error and discards the buffer. Throughout this tutorial we stay on stable Rust and write the destructuring and `match` explicitly so every ownership transfer stays obvious.

> [!TIP] Coming from Tokio?
> In Tokio, `tokio::fs::File::read_to_end(&mut buf)` borrows `&mut Vec<u8>` and copies data through a blocking thread-pool worker behind the scenes. In Compio, `file.read_to_end_at(buf, 0)` takes ownership of `buf`, hands it straight to `io_uring` / IOCP, and returns `(bytes_read, buf)` inside a `BufResult`.

## 4. Explicit `file.close().await`

```rust
file.close().await?;
```

Unlike synchronous Rust where `Drop` closes a file descriptor immediately, closing a file descriptor in completion-based I/O is asynchronous too, because other tasks or cancelled operations might still reference the handle in the kernel.

- Calling `file.close().await?` waits for all clones and in-flight operations on that file to finish, closes the handle asynchronously, and surfaces any close-time I/O errors (such as delayed write errors on networked filesystems).
- You can drop a `File` without calling `close()`, but if there are still clones or pending I/O operations running, dropping may not close the underlying file descriptor immediately (and you won't observe any close-time error). Prefer calling `file.close().await?` explicitly when you want deterministic cleanup and error reporting.

## Testing our helper

Extracting our file-reading logic into a small helper lets us test it with `#[compio::test]`:

```rust include=examples/tutorial/ch03-hello/src/main.rs#helper
```

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch03-hello
```

You now have a working Compio program using true completion-based file I/O. Next, let's master owned buffers, slicing, and Compio's I/O traits in [Buffers & Completion I/O](/tutorial/buffers-and-io).
