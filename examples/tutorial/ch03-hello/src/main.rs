// ANCHOR: main
use compio::{BufResult, fs::File, io::AsyncReadAtExt};

#[compio::main]
async fn main() -> std::io::Result<()> {
    let file = File::open("Cargo.toml").await?;
    let BufResult(res, buffer) =
        file.read_to_end_at(Vec::with_capacity(1024), 0).await;
    let read = res?;

    println!("Read {read} bytes:");
    println!("{}", String::from_utf8_lossy(&buffer));

    file.close().await?;
    Ok(())
}
// ANCHOR_END: main

// ANCHOR: helper
pub async fn read_file_to_string(
    path: &std::path::Path,
) -> std::io::Result<String> {
    let file = File::open(path).await?;
    let BufResult(res, buffer) =
        file.read_to_end_at(Vec::with_capacity(1024), 0).await;
    let read = res?;
    assert_eq!(read, buffer.len());
    file.close().await?;
    String::from_utf8(buffer)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
}
// ANCHOR_END: helper

#[cfg(test)]
mod tests {
    use super::*;

    #[compio::test]
    async fn reads_file_contents() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hello.txt");
        std::fs::write(&path, "Hello from Compio!").unwrap();

        let text = read_file_to_string(&path).await.unwrap();
        assert_eq!(text, "Hello from Compio!");
    }
}
