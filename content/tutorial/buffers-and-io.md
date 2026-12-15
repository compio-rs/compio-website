# Buffers & Completion I/O

Owned buffers are the single biggest mental shift when learning Compio. Once you internalize the ownership round-trip (hand buffer in, get buffer back, reuse it), every other API in Compio clicks into place.

In this chapter we will cover:

- `IoBuf` and `IoBufMut` (and why we reuse buffers instead of reallocating)
- Slicing owned buffers with `IoBufExt::slice` and recovering them with `IntoInner::into_inner`
- Handling errors and recovering buffers cleanly with `BufResult`
- Positional I/O (`AsyncReadAt` / `AsyncWriteAt`) vs stream I/O (`AsyncRead` / `AsyncWrite`), `Cursor`, and `BufReader`

Add the `bytes` feature on [`compio`](https://crates.io/crates/compio/0.20.0-beta.2) in `Cargo.toml` if you also want `bytes::Bytes` / `BytesMut` buffer support:

```toml include=examples/tutorial/ch04-buffers/Cargo.toml#deps
```

## The owned-buffer round-trip

Every completion I/O call follows the same ownership cycle:

<div class="diagram">
<svg viewBox="0 0 740 172" width="740" height="172" role="img" aria-label="Owned buffer round-trip lifecycle in Compio">
  <style>
    .box { fill: var(--bgColor-default); stroke: var(--borderColor-default); stroke-width: 1.5; rx: 8; }
    .accent { fill: var(--bgColor-default); stroke: var(--borderColor-accent-emphasis); stroke-width: 1.8; rx: 8; }
    .title { font: 600 13px var(--font-heading, system-ui); fill: var(--fgColor-default); }
    .mono { font: 500 11.5px var(--font-mono, monospace); fill: var(--fgColor-muted); }
    .label { font: 500 11.5px system-ui, sans-serif; fill: var(--fgColor-default); }
    .arrow { stroke: var(--fgColor-accent); stroke-width: 1.8; fill: none; marker-end: url(#buf-arrow); }
  </style>
  <defs>
    <marker id="buf-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
      <polygon points="0 0, 8 3, 0 6" fill="var(--fgColor-accent)" />
    </marker>
  </defs>
  <rect x="16" y="22" width="168" height="76" class="accent" />
  <text x="100" y="54" text-anchor="middle" class="title">1. Your Task</text>
  <text x="100" y="75" text-anchor="middle" class="mono">buf: Vec&lt;u8&gt;</text>
  <line x1="184" y1="60" x2="274" y2="60" class="arrow" />
  <text x="229" y="50" text-anchor="middle" class="label">move buf</text>
  <rect x="280" y="22" width="180" height="76" class="box" />
  <text x="370" y="54" text-anchor="middle" class="title">2. Kernel I/O</text>
  <text x="370" y="75" text-anchor="middle" class="mono">writes from index 0</text>
  <line x1="460" y1="60" x2="550" y2="60" class="arrow" />
  <text x="505" y="50" text-anchor="middle" class="label">completion</text>
  <rect x="556" y="22" width="168" height="76" class="accent" />
  <text x="640" y="54" text-anchor="middle" class="title">3. BufResult</text>
  <text x="640" y="75" text-anchor="middle" class="mono">(io::Result&lt;n&gt;, buf)</text>
  <path d="M 640 98 L 640 134 L 100 134 L 100 102" class="arrow" />
  <text x="370" y="156" text-anchor="middle" class="label">buf.clear() &amp; reuse (zero extra allocations)</text>
</svg>
</div>

Two core traits in `compio::buf` model owned buffers:

- **`IoBuf`**: an immutable, owned buffer ready to be *written out* to a file or socket (implemented for `Vec<u8>`, `String`, `&'static [u8]`, `&'static str`, `Box<[u8]>`, `bytes::Bytes`, `Slice<B>`, etc.).
- **`IoBufMut`**: a mutable, owned buffer whose backing capacity (including uninitialized bytes) can be *read into* from a file or socket (implemented for `Vec<u8>`, `Box<[u8]>`, `bytes::BytesMut`, `Slice<B>`, etc.).

Notice how `AsyncRead::read` and `AsyncReadAt::read_at` interact with `Vec<u8>`:

- **`read` and `read_at` write starting from index `0` across the buffer's full capacity** (both initialized and uninitialized bytes), overwriting any existing content. If you want to append into only the uninitialized tail without overwriting `0..len`, use `AsyncReadExt::append` (or pass `buf.uninit()`).
- **After reading `n` bytes, Compio advances `len` only upward (`SetLenExt::advance_to(n)`)—it never shrinks `len`.** Allocating with `Vec::with_capacity(4096)` starts at `len == 0` without zero-filling, so `buf.len()` equals `n` after the read. If you instead pass `vec![0u8; 4096]`, `buf.len()` stays `4096` even on a short read of `n < 4096` bytes.

> [!NOTE] Avoid fixed-size stack arrays (`[u8; N]`) as buffers
> Although `[u8; N]` implements `IoBuf`, passing it by value copies the entire array on every move. Always prefer heap-backed buffers like `Vec<u8>`, `Box<[u8]>`, or `Bytes` whose moves are just a pointer + length.

### Reusing a single buffer in a loop

Because every `read_at` hands your `Vec<u8>` right back, looping over a file of arbitrary size takes **one** allocation:

```rust include=examples/tutorial/ch04-buffers/src/main.rs#reuse_buffer
```

Look closely at `buf.clear()` at the top of each iteration:

- `AsyncRead::read` and `AsyncReadAt::read_at` write into the buffer starting from index `0` up to `capacity()`.
- Calling `buf.clear()` resets `len` to `0` while keeping the 4 KiB heap allocation intact, so `advance_to(n)` sets `buf.len()` to the exact byte count of the next read instead of keeping a larger length from an earlier iteration.
- When `n == 0`, we hit EOF and break out of the loop.

## Slicing owned buffers with `IoBufExt::slice`

Suppose you read `n = 512` bytes into a `Vec<u8>` whose capacity is 8192 bytes, or suppose you want to write only a subrange `buf[..len]` without copying into a new `Vec`. You can't pass `&buf[..len]` because the kernel needs ownership, so Compio provides **`Slice<B>`** via **`compio::buf::IoBufExt::slice`**:

1. Call `let slice = buf.slice(..len);` to move `buf` into a `Slice<Vec<u8>>` that presents only `0..len` to the I/O operation.
2. Pass `slice` to `write_all_at(slice, offset).await`.
3. Call `slice.into_inner()` (from `compio::buf::IntoInner`) to recover your original `Vec<u8>` with its full 8192-byte capacity!

Let's see this in a complete zero-reallocation `copy_file` function:

```rust include=examples/tutorial/ch04-buffers/src/main.rs#slice_and_copy
```

> [!TIP] The `buf_try!` macro
> Compio provides a `compio::buf::buf_try!` macro for this kind of `BufResult` unpacking (`buf_try!(expr)` inside functions returning `BufResult`, and `buf_try!(@try expr)` inside functions returning `io::Result`). It is not magic: under the hood, it is just a `match`:
>
> ```rust
> // `let (val, buf) = buf_try!(expr);` expands to:
> let (val, buf) = match expr {
>     BufResult(Ok(val), buf) => (val, buf),
>     BufResult(Err(err), buf) => return BufResult(Err(err.into()), buf),
> };
> ```
>
> Writing explicit `match`, `if let`, or `let BufResult(res, buf)` works identically and keeps every ownership transfer visible. On nightly Rust with the `nightly` (or `try_trait_v2`) feature enabled, you can also apply `?` directly to a `BufResult`.

> [!NOTE] Why `IoBufExt`?
> Starting in **Compio 0.20**, `IoBuf` and `IoBufMut` were made `dyn`-compatible, and generic helper methods like `.slice(...)` moved onto the extension traits `compio::buf::IoBufExt` and `compio::buf::IoBufMutExt`. If the compiler tells you `no method named slice found`, import `compio::buf::IoBufExt`.

## Positional I/O (`*At`) vs Stream I/O

Compio deliberately splits its core I/O traits into two pairs:

| Traits | Implemented by | Position tracking |
| ------ | -------------- | ----------------- |
| `AsyncRead` / `AsyncWrite` (+ `Ext`) | `TcpStream`, `UnixStream`, pipes, `Cursor<F>` | Sequential stream (no offset) |
| `AsyncReadAt` / `AsyncWriteAt` (+ `Ext`) | `compio::fs::File` | Explicit `pos: u64` offset on every call |

Why doesn't `File` implement `AsyncRead` directly? Two reasons:

1. **Cross-platform reality**: Windows IOCP requires an explicit offset for overlapped file I/O; there is no shared kernel file cursor.
2. **True concurrent file access**: Notice `AsyncReadAt::read_at(&self, ...)` takes **`&self`**, not `&mut self`! Multiple tasks can read non-overlapping regions of the same `File` concurrently without mutating a shared cursor.

### Getting sequential `AsyncRead` + `BufReader` with `Cursor`

When you *do* want sequential reading or buffered I/O over a `File`, wrap it in `std::io::Cursor::new(file)`. Compio implements `AsyncRead` and `AsyncWrite` for `Cursor<A>` whenever `A: AsyncReadAt` / `AsyncWriteAt`, so it plugs straight into `compio::io::BufReader` and `compio::io::BufWriter`:

```rust include=examples/tutorial/ch04-buffers/src/main.rs#cursor_buf_reader
```

> [!WARNING] `BufReader` & `BufWriter` cancellation caution
> Because `BufReader` moves its internal buffer into the driver during `fill_buf().await`, **dropping a `fill_buf()` future before it completes leaves the `BufReader` without its buffer** (subsequent calls will panic). If you race a buffered read against a timeout or shutdown signal, always drop the `BufReader` instead of reusing it. We will revisit this rule in [Select & Graceful Shutdown](/tutorial/select-and-shutdown) and [Completion I/O in Depth](/tutorial/async-in-depth).

> [!TIP] Coming from Tokio?
> In Tokio, `AsyncReadExt` uses borrowed slices (`read(&mut buf)`), `File` implements `AsyncRead` directly, and `BufReader` has a built-in `read_line`. In Compio, `File` uses `AsyncReadAt` (wrap in `Cursor` for sequential reads), `BufReader` exposes `AsyncBufRead::fill_buf` / `consume`, and for delimited protocols like HTTP headers we will use `compio::io::framed::Framed` in Chapter 6.

Run this chapter's tests:

```bash
cargo test --locked --manifest-path examples/tutorial/Cargo.toml -p ch04-buffers
```

Now that owned buffers feel natural, let's build the first working TCP version of **`mini-static`** in [TCP & Spawning](/tutorial/spawning).
