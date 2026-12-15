use std::{
    io::{self, Cursor},
    path::Path,
};

use compio::{
    BufResult,
    buf::{IntoInner, IoBufExt},
    fs::File,
    io::{AsyncBufRead, AsyncReadAt, AsyncWriteAtExt, BufReader},
};

// ANCHOR: reuse_buffer
/// Reads a file in fixed-size chunks while reusing a single heap allocation.
pub async fn count_lines(path: &Path) -> io::Result<usize> {
    let file = File::open(path).await?;
    let mut buf = Vec::with_capacity(4096);
    let mut offset = 0u64;
    let mut lines = 0usize;

    loop {
        buf.clear();
        match file.read_at(buf, offset).await {
            BufResult(Ok(0), _) => break,
            BufResult(Ok(n), returned) => {
                buf = returned;
                lines += buf[..n].iter().filter(|&&b| b == b'\n').count();
                offset += n as u64;
            }
            BufResult(Err(err), _) => return Err(err),
        }
    }

    file.close().await?;
    Ok(lines)
}
// ANCHOR_END: reuse_buffer

// ANCHOR: slice_and_copy
/// Writes `buf[..len]` at `offset`, returning ownership of the full `Vec<u8>`
/// regardless of whether the write succeeded or failed.
async fn write_chunk(
    file: &mut File,
    buf: Vec<u8>,
    len: usize,
    offset: u64,
) -> BufResult<(), Vec<u8>> {
    let slice = buf.slice(..len);
    let BufResult(res, slice) = file.write_all_at(slice, offset).await;
    BufResult(res, slice.into_inner())
}

/// Copies a file using owned buffers, slicing, and explicit `BufResult` matching.
pub async fn copy_file(src: &Path, dst: &Path) -> io::Result<u64> {
    let reader = File::open(src).await?;
    let mut writer = File::create(dst).await?;
    let mut buf = Vec::with_capacity(8192);
    let mut offset = 0u64;

    loop {
        buf.clear();
        let (n, next_buf) = match reader.read_at(buf, offset).await {
            BufResult(Ok(0), _) => break,
            BufResult(Ok(n), b) => (n, b),
            BufResult(Err(err), _) => return Err(err),
        };
        let BufResult(res, next_buf) =
            write_chunk(&mut writer, next_buf, n, offset).await;
        res?;
        buf = next_buf;
        offset += n as u64;
    }

    reader.close().await?;
    writer.close().await?;
    Ok(offset)
}
// ANCHOR_END: slice_and_copy

// ANCHOR: cursor_buf_reader
/// Wraps `File` in `std::io::Cursor` to get sequential `AsyncRead` + `BufReader`.
pub async fn read_first_line(path: &Path) -> io::Result<String> {
    let file = File::open(path).await?;
    let mut reader = BufReader::new(Cursor::new(file));
    let mut line = Vec::new();

    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            break;
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            line.extend_from_slice(&available[..=pos]);
            reader.consume(pos + 1);
            break;
        }
        let len = available.len();
        line.extend_from_slice(available);
        reader.consume(len);
    }

    String::from_utf8(line).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}
// ANCHOR_END: cursor_buf_reader

#[compio::main]
async fn main() -> io::Result<()> {
    let lines = count_lines(Path::new("Cargo.toml")).await?;
    let first = read_first_line(Path::new("Cargo.toml")).await?;
    println!("Cargo.toml has {lines} newlines; first line: {}", first.trim());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[compio::test]
    async fn counts_copies_and_reads_lines() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("src.txt");
        let dst = dir.path().join("dst.txt");
        let content = "first line\nsecond line\nthird line\n".repeat(300);
        std::fs::write(&src, &content).unwrap();

        let lines = count_lines(&src).await.unwrap();
        assert_eq!(lines, 900);

        let copied = copy_file(&src, &dst).await.unwrap();
        assert_eq!(copied, content.len() as u64);
        assert_eq!(std::fs::read_to_string(&dst).unwrap(), content);

        let first = read_first_line(&dst).await.unwrap();
        assert_eq!(first, "first line\n");
    }
}
