// ANCHOR: app
use std::{fmt::Write, io};

use compio::{BufResult, fs::File, io::AsyncReadAtExt};
use winio::prelude::*;

fn main() -> Result<()> {
    App::builder()
        .name("rs.compio.tutorial.inspector")
        .build()?
        .block_on(Inspector::run_until_event(()))
}

struct Inspector {
    window: Child<Window>,
    path: Child<Edit>,
    open: Child<Button>,
    filter: Child<Edit>,
    preview: Child<TextBox>,
    status: Child<Label>,
    document: Document,
}

enum Document {
    Empty,
    Loading,
    Ready(String),
    Failed(io::Error),
}

enum Message {
    PathChanged,
    Open,
    Loaded(io::Result<String>),
    Filter,
    Resize,
    Close,
}
// ANCHOR_END: app

// ANCHOR: read
async fn read_source(path: &str) -> io::Result<String> {
    let file = File::open(path).await?;
    let metadata = file.metadata().await?;
    if !metadata.is_file() || metadata.len() > 256 * 1024 {
        return Err(io::Error::other("Choose a regular file up to 256 KiB"));
    }

    let buf = Vec::with_capacity(metadata.len() as usize);
    let BufResult(result, bytes) = file.read_exact_at(buf, 0).await;
    result?;
    if bytes.contains(&0) {
        return Err(io::Error::other("Cannot display text with NUL bytes"));
    }
    String::from_utf8(bytes).map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))
}
// ANCHOR_END: read

// ANCHOR: filter
fn matching_lines(source: &str, query: &str) -> (String, usize) {
    let mut output = String::new();
    let mut count = 0;
    for (index, line) in source.lines().enumerate() {
        if line.contains(query) {
            writeln!(output, "{:>4}  {line}", index + 1).unwrap();
            count += 1;
        }
    }
    (output, count)
}
// ANCHOR_END: filter

// ANCHOR: init
impl Component for Inspector {
    type Error = Error;
    type Event = ();
    type Init<'a> = ();
    type Message = Message;

    async fn init(_: Self::Init<'_>, _sender: &ComponentSender<Self>) -> Result<Self> {
        init! {
            window: Window = (()) => {
                text: "mini-static source viewer",
                size: Size::new(760.0, 520.0),
            },
            path: Edit = (&window) => { text: "index.html" },
            open: Button = (&window) => { text: "Open" },
            filter: Edit = (&window) => { hint: "Filter lines (case-sensitive)" },
            preview: TextBox = (&window) => { readonly: true },
            status: Label = (&window) => { text: "Enter a file path and click Open" }
        }
        window.show()?;
        #[cfg(target_os = "linux")]
        {
            use gtk4::prelude::{NativeExt, SurfaceExt};

            // Tiled GTK windows can change size without changing their default size.
            let sender = _sender.clone();
            if let Some(surface) = window.as_window().to_gtk().surface() {
                surface.connect_layout(move |_, _, _| sender.post(Message::Resize));
            }
        }
        Ok(Self {
            window,
            path,
            open,
            filter,
            preview,
            status,
            document: Document::Empty,
        })
    }
    // ANCHOR_END: init

    // ANCHOR: events
    async fn start(&mut self, sender: &ComponentSender<Self>) -> ! {
        start! {
            sender,
            self.window => {
                WindowEvent::Resize => Message::Resize,
                WindowEvent::Close => Message::Close,
            },
            self.path => { EditEvent::Change => Message::PathChanged },
            self.open => { ButtonEvent::Click => Message::Open },
            self.filter => { EditEvent::Change => Message::Filter },
            self.preview => {},
            self.status => {}
        }
    }
    // ANCHOR_END: events

    // ANCHOR: update
    async fn update(&mut self, message: Message, sender: &ComponentSender<Self>) -> Result<bool> {
        match message {
            Message::PathChanged => {
                if !matches!(self.document, Document::Ready(_) | Document::Failed(_)) {
                    return Ok(false);
                }
                self.document = Document::Empty;
            }
            Message::Open => {
                if matches!(self.document, Document::Loading) {
                    return Ok(false);
                }
                let path = self.path.text()?;
                self.document = Document::Loading;
                let sender = sender.clone();
                compio::runtime::spawn(async move {
                    sender.post(Message::Loaded(read_source(&path).await));
                })
                .detach();
            }
            Message::Loaded(result) => {
                self.document = match result {
                    Ok(source) => Document::Ready(source),
                    Err(err) => Document::Failed(err),
                };
            }
            Message::Filter => {}
            Message::Resize => return Ok(true),
            Message::Close => {
                sender.output(());
                return Ok(false);
            }
        }
        self.show_document()?;
        Ok(false)
    }
    // ANCHOR_END: update

    // ANCHOR: layout
    fn render(&mut self, _: &ComponentSender<Self>) -> Result<()> {
        let gap = Margin::new_all_same(6.0);
        let mut grid = layout! {
            Grid::from_str("1*,auto", "auto,auto,1*,auto").expect("valid viewer grid"),
            self.path => { margin: gap },
            self.open => { column: 1, margin: gap },
            self.filter => { row: 1, column_span: 2, margin: gap },
            self.preview => { row: 2, column_span: 2, margin: gap },
            self.status => { row: 3, column_span: 2, margin: gap },
        };
        grid.set_size(self.window.client_size()?)
            .map_err(|err| match err {
                LayoutError::Child(err) => err,
                other => io::Error::other(other.to_string()).into(),
            })
    }

    async fn update_children(&mut self) -> Result<bool> {
        update_children!(
            self.window,
            self.path,
            self.open,
            self.filter,
            self.preview,
            self.status,
        )
    }

    fn render_children(&mut self) -> Result<()> {
        self.window.render()?;
        self.path.render()?;
        self.open.render()?;
        self.filter.render()?;
        self.preview.render()?;
        self.status.render()
    }
}
// ANCHOR_END: layout

// ANCHOR: display
impl Inspector {
    fn show_document(&mut self) -> Result<()> {
        let loading = matches!(self.document, Document::Loading);
        self.path.set_enabled(!loading)?;
        self.open.set_enabled(!loading)?;
        match &self.document {
            Document::Empty => {
                self.preview.set_text("")?;
                self.status.set_text("Enter a file path and click Open")
            }
            Document::Loading => {
                self.preview.set_text("")?;
                self.status.set_text("Reading file...")
            }
            Document::Failed(err) => self.status.set_text(err.to_string()),
            Document::Ready(source) => {
                let (text, count) = matching_lines(source, &self.filter.text()?);
                self.preview.set_text(text)?;
                let bytes = source.len();
                self.status
                    .set_text(format!("{bytes} bytes | {count} matching lines"))
            }
        }
    }
}
// ANCHOR_END: display
