# Native GUIs with Winio

Suppose `mini-static` serves an HTML page, but the browser never loads its stylesheet. Which file does the page actually link to? Let's build a [Winio](https://crates.io/crates/winio/0.13.0-beta.4) desktop viewer that opens the source, numbers its lines and filters them as you type. You'll be able to search for `href` without rereading the file on every keystroke.

## 1. Share the GUI event loop with Compio

Create a Rust binary project and add these dependencies to `Cargo.toml`:

```toml include=examples/tutorial/ch15-winio/Cargo.toml#deps
```

The manifest selects GTK on Linux, Win32 on Windows and AppKit on macOS. Linux needs `pkg-config` and the GTK 4.16 or newer development files. We select Compio's `polling` driver on Linux so GTK can watch the driver's file descriptor for wakeups. The driver's blocking pool handles file reads.

In the server chapters, `#[compio::main]` started the runtime. Here, Winio owns the native event loop. With `compio-compat`, `App::block_on` drives Compio alongside it. Start `src/main.rs` with the following code, then append each snippet in order.

```rust include=examples/tutorial/ch15-winio/src/main.rs#app
```

The `Edit` widgets hold the path and search query. `Document` holds the result of opening a file. Keeping the source separate from the visible text matters: if we filtered the preview itself, deleting a character from the query couldn't bring back hidden lines.

## 2. Read a bounded snapshot

A source viewer shouldn't load a multi-gigabyte asset into a text widget. Open the file once, check its size through the same handle, then give Compio a buffer for exactly that many bytes.

```rust include=examples/tutorial/ch15-winio/src/main.rs#read
```

`read_exact_at` handles short reads. If the file grows after the metadata check, we still read only the original length. If it shrinks before the read finishes, we get an error instead of silently displaying an incomplete result. `String::from_utf8` reuses the allocation on success. We also reject NUL bytes because native text controls may treat them as the end of a string.

## 3. Preserve line numbers while searching

```rust include=examples/tutorial/ch15-winio/src/main.rs#filter
```

Notice that `enumerate()` runs **before** the match check. If only lines 3 and 17 contain `href`, the preview labels them 3 and 17, not 1 and 2. An empty string matches every line, so clearing the filter restores the original view without another read.

## 4. Build the window and connect its events

The next snippet opens the `Component` implementation. We'll close it after adding the layout methods.

```rust include=examples/tutorial/ch15-winio/src/main.rs#init
```

`init!` creates the window first. Passing `&window` to each control attaches it to that window. `Edit` accepts one line of input, while the read-only `TextBox` displays multiple lines. We leave positions out of `init` because the user can resize the window.

On Linux, a tiling compositor can resize the GTK surface without changing the window's default size. After `show()`, we use Winio's native window handle to forward GTK surface layout events as `Message::Resize`. That's the only part of the viewer that needs `gtk4` directly.

```rust include=examples/tutorial/ch15-winio/src/main.rs#events
```

Both inputs emit `EditEvent::Change`, but they mean different things. Editing the path invalidates the old document. Editing the filter changes only which lines are visible. Clicking **Open** is the only action that starts a read.

## 5. Return the result as a message

What happens if the user resizes the window during a read? Awaiting the read directly inside `update` would yield the thread, but the component couldn't finish that update and process its next message. Instead, split the operation into two messages:

```rust include=examples/tutorial/ch15-winio/src/main.rs#update
```

- **`Open`** copies the path out of the widget, changes the state to `Loading` and starts a local Compio task. The task owns the path and a cloned sender. It never borrows the window.
- **`Loaded`** carries either the source or an I/O error back to the component. Only one read can be active, so an older completion can't overwrite a newer file. The guard also handles a second click already in the queue.

`sender.post` sends a message back to the inspector. `sender.output(())` instead completes `run_until_event` and exits the app.

## 6. Resize without rebuilding the preview

```rust include=examples/tutorial/ch15-winio/src/main.rs#layout
```

`render` runs initially and when `Resize` returns `Ok(true)`. Winio's `layout!` macro borrows the controls for the duration of this layout pass. `Grid::from_str` takes the columns first, then the rows:

- `1*,auto` gives **Open** its preferred width and the path field the remaining space.
- `auto,auto,1*,auto` sizes the first two rows and the status line to their contents. The preview gets the remaining height.
- `column_span: 2` lets the filter, preview and status use the full width below the first row.

`grid.set_size` applies the layout to the window's client area. Try resizing the window with a filter active: the grid moves the controls without rerunning the search. `update_children!` and `render_children` forward work to the child components.

The other messages call `show_document` directly and return `Ok(false)` because changing text doesn't require a new layout. Add this separate `impl` after the component:

```rust include=examples/tutorial/ch15-winio/src/main.rs#display
```

During a read, the path and button are disabled but the filter stays editable. When `Loaded` arrives, `show_document` reads the **current** filter. A failed read leaves the preview empty and shows the error, so the user can correct the path and retry.

## Try it on your desktop

From the website repository root, run the complete example:

```bash
cargo run --locked --manifest-path examples/tutorial/ch15-winio/Cargo.toml
```

1. Click **Open** to load `index.html`. Relative paths start in the directory where you ran Cargo.
2. Type `href` into the filter. Compare the line numbers with the original file, then clear the filter. The matching line count changes but the byte count stays fixed.
3. Resize the window. The preview should grow without resetting the filter.
4. Enter a nonexistent path and click **Open**. Replace it with `examples/tutorial/ch15-winio/src/main.rs`, open it and search for `Message::` to see the viewer's own event handlers.

## Where to go from here

- **[Winio layout](/reference/winio/layout) and [widgets](/reference/winio/widgets)**: explore layout containers and more native controls.
- **[Compio Reference](/reference/preface)**: explore the drivers, runtime, and I/O APIs behind `mini-static`.
- **[API docs](https://docs.rs/compio)**: look up crate features and method signatures.
- **Community**: join the discussion on [GitHub](https://github.com/compio-rs/compio) or [Telegram](https://t.me/compio_rs).
