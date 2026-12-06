use std::{
    io,
    path::{Component, Path, PathBuf},
    sync::Arc,
};

use compio::{
    BufResult,
    fs::File,
    io::AsyncReadAtExt,
    net::{TcpListener, TcpStream},
    rustls::{
        ServerConfig,
        pki_types::{CertificateDer, PrivateKeyDer},
    },
    tls::TlsAcceptor,
};
use futures_util::io::{AsyncReadExt as _, AsyncWriteExt as _};

// ANCHOR: self_signed
/// Generates an in-memory self-signed certificate for `localhost` so you can
/// test HTTPS locally without external tooling.
pub fn self_signed_localhost() -> (CertificateDer<'static>, PrivateKeyDer<'static>) {
    let key = rcgen::KeyPair::generate().expect("generate key pair");
    let cert = rcgen::CertificateParams::new(["localhost".into()])
        .expect("cert params")
        .self_signed(&key)
        .expect("self-sign cert");
    (
        CertificateDer::from(cert.der().to_vec()),
        PrivateKeyDer::try_from(key.serialize_der()).expect("private key der"),
    )
}

#[allow(deprecated)]
fn crypto_provider() -> Arc<compio::rustls::crypto::CryptoProvider> {
    Arc::new(compio::rustls::crypto::ring::default_provider())
}

pub fn build_tls_acceptor(
    cert: CertificateDer<'static>,
    key: PrivateKeyDer<'static>,
) -> io::Result<TlsAcceptor> {
    let config = ServerConfig::builder_with_provider(crypto_provider())
        .with_safe_default_protocol_versions()
        .map_err(io::Error::other)?
        .with_no_client_auth()
        .with_single_cert(vec![cert], key)
        .map_err(io::Error::other)?;
    Ok(TlsAcceptor::from(Arc::new(config)))
}
// ANCHOR_END: self_signed

// ANCHOR: tls_connection
/// Upgrades a `TcpStream` to TLS via `PollFd` (`into_poll_fd`) and serves a
/// static file read asynchronously via `compio::fs::File`.
pub async fn handle_tls_connection(
    stream: TcpStream,
    acceptor: &TlsAcceptor,
    root: &Path,
) -> io::Result<()> {
    // In Compio 0.20, `compio-tls` operates on `futures_util::io` streams.
    // `TcpStream::into_poll_fd()` converts the socket into a readiness-driven
    // `PollFd` that implements `futures_util::{AsyncRead, AsyncWrite} + Unpin`.
    let poll_stream = stream.into_poll_fd()?;
    let mut tls = acceptor.accept(poll_stream).await?;

    let mut req_buf = vec![0u8; 4096];
    let n = tls.read(&mut req_buf).await?;
    if n == 0 {
        return Ok(());
    }

    let req = String::from_utf8_lossy(&req_buf[..n]);
    let url_path = req
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .unwrap_or("/");

    let response = match resolve_safe_path(root, url_path) {
        Some(file_path) => match File::open(&file_path).await {
            Ok(file) => {
                let BufResult(res, body) =
                    file.read_to_end_at(Vec::with_capacity(4096), 0).await;
                res?;
                file.close().await?;
                let mut out = format!(
                    "HTTP/1.1 200 OK\r\n\
                     Content-Type: text/plain; charset=utf-8\r\n\
                     Content-Length: {}\r\n\
                     Connection: close\r\n\r\n",
                    body.len()
                )
                .into_bytes();
                out.extend_from_slice(&body);
                out
            }
            Err(_) => concat!(
                "HTTP/1.1 404 Not Found\r\n",
                "Content-Length: 10\r\n",
                "Connection: close\r\n\r\n",
                "Not Found\n",
            )
            .as_bytes()
            .to_vec(),
        },
        None => concat!(
            "HTTP/1.1 403 Forbidden\r\n",
            "Content-Length: 10\r\n",
            "Connection: close\r\n\r\n",
            "Forbidden\n",
        )
        .as_bytes()
        .to_vec(),
    };

    tls.write_all(&response).await?;
    tls.flush().await?;
    tls.close().await
}
// ANCHOR_END: tls_connection

fn resolve_safe_path(root: &Path, url_path: &str) -> Option<PathBuf> {
    let clean = url_path.split('?').next().unwrap_or(url_path);
    let trimmed = clean.trim_start_matches('/');
    let rel = if trimmed.is_empty() { "index.html" } else { trimmed };
    let mut out = root.to_path_buf();
    for c in Path::new(rel).components() {
        match c {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

#[compio::main]
async fn main() -> io::Result<()> {
    let root = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| ".".into()));
    let (cert, key) = self_signed_localhost();
    let acceptor = build_tls_acceptor(cert, key)?;
    let listener = TcpListener::bind("127.0.0.1:8443").await?;
    println!("Serving {} on https://{}", root.display(), listener.local_addr()?);

    loop {
        let (stream, peer) = listener.accept().await?;
        let acceptor = acceptor.clone();
        let root = root.clone();
        compio::runtime::spawn(async move {
            if let Err(err) = handle_tls_connection(stream, &acceptor, &root).await {
                eprintln!("[{peer}] tls error: {err}");
            }
        })
        .detach();
    }
}

#[cfg(test)]
mod tests {
    use compio::{
        rustls::{ClientConfig, RootCertStore},
        tls::TlsConnector,
    };

    use super::*;

    #[compio::test]
    async fn serves_static_file_over_tls() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("secret.txt"), "encrypted compio").unwrap();

        let (cert, key) = self_signed_localhost();
        let acceptor = build_tls_acceptor(cert.clone(), key).unwrap();

        let mut roots = RootCertStore::empty();
        roots.add(cert).unwrap();
        let client_cfg = ClientConfig::builder_with_provider(crypto_provider())
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_root_certificates(roots)
            .with_no_client_auth();
        let connector = TlsConnector::from(Arc::new(client_cfg));

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let root = dir.path().to_path_buf();

        let server = compio::runtime::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            handle_tls_connection(stream, &acceptor, &root).await.unwrap();
        });

        let tcp = TcpStream::connect(addr).await.unwrap().into_poll_fd().unwrap();
        let mut tls = connector.connect("localhost", tcp).await.unwrap();
        tls.write_all(b"GET /secret.txt HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        tls.flush().await.unwrap();

        let mut resp = Vec::new();
        tls.read_to_end(&mut resp).await.unwrap();
        let text = String::from_utf8(resp).unwrap();
        assert!(text.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(text.ends_with("encrypted compio"));

        server.await.unwrap();
    }
}
