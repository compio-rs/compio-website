use std::{
    io,
    path::{Component, Path, PathBuf},
    sync::Arc,
};

use axum::{
    Json, Router,
    extract::{Path as AxumPath, State},
    http::StatusCode,
    response::IntoResponse,
    routing::get,
};
use compio::{BufResult, fs::File, io::AsyncReadAtExt, net::TcpListener};
use serde::{Deserialize, Serialize};

// ANCHOR: axum_router
#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
pub struct Health {
    pub status: String,
    pub runtime: String,
}

async fn health() -> Json<Health> {
    Json(Health {
        status: "ok".into(),
        runtime: "compio".into(),
    })
}

async fn serve_file(
    State(root): State<Arc<PathBuf>>,
    AxumPath(req_path): AxumPath<String>,
) -> impl IntoResponse {
    let Some(file_path) = resolve_safe_path(&root, &req_path) else {
        return (StatusCode::FORBIDDEN, "Forbidden").into_response();
    };

    // Axum requires handler futures to be `Send`, while `compio::fs::File` futures
    // are `!Send`. Spawning the file read on the local Compio runtime yields a
    // `Send` `JoinHandle<io::Result<Vec<u8>>>`!
    let read_res = compio::runtime::spawn(async move {
        let file = File::open(&file_path).await?;
        let BufResult(res, body) = file
            .read_to_end_at(Vec::with_capacity(4096), 0)
            .await;
        let _ = file.close().await;
        res.map(|_| body)
    })
    .await;

    match read_res {
        Ok(Ok(body)) => (StatusCode::OK, body).into_response(),
        Ok(Err(e)) if e.kind() == io::ErrorKind::NotFound => {
            (StatusCode::NOT_FOUND, "Not Found").into_response()
        }
        _ => (StatusCode::INTERNAL_SERVER_ERROR, "Read Error").into_response(),
    }
}

pub fn build_router(root: PathBuf) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/files/{*path}", get(serve_file))
        .with_state(Arc::new(root))
}
// ANCHOR_END: axum_router

// ANCHOR: cyper_client
/// Queries our server using `cyper::Client`, an async HTTP client built
/// directly on Compio and Hyper.
pub async fn fetch_text(url: &str) -> Result<(u16, String), cyper::Error> {
    let client = cyper::Client::new()?;
    let response = client.get(url)?.send().await?;
    let status = response.status().as_u16();
    let body = response.text().await?;
    Ok((status, body))
}
// ANCHOR_END: cyper_client

fn resolve_safe_path(root: &Path, req_path: &str) -> Option<PathBuf> {
    let mut out = root.to_path_buf();
    for c in Path::new(req_path).components() {
        match c {
            Component::Normal(seg) => out.push(seg),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

// ANCHOR: axum_serve
#[compio::main]
async fn main() -> io::Result<()> {
    let root = PathBuf::from(std::env::args().nth(1).unwrap_or_else(|| ".".into()));
    let listener = TcpListener::bind("127.0.0.1:3000").await?;
    println!("Axum on Compio listening on http://{}", listener.local_addr()?);

    cyper_axum::serve(listener, build_router(root)).await
}
// ANCHOR_END: axum_serve

#[cfg(test)]
mod tests {
    use super::*;

    #[compio::test]
    async fn cyper_client_queries_cyper_axum_server() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("greeting.txt"), "Hello from cyper-axum!").unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (stop_tx, stop_rx) = flume::bounded::<()>(1);

        let router = build_router(dir.path().to_path_buf());
        let server = compio::runtime::spawn(async move {
            cyper_axum::serve(listener, router)
                .with_graceful_shutdown(async move {
                    let _ = stop_rx.recv_async().await;
                })
                .await
                .unwrap();
        });

        let (status, health_json) = fetch_text(&format!("http://{addr}/health")).await.unwrap();
        assert_eq!(status, 200);
        assert!(health_json.contains("\"runtime\":\"compio\""));

        let (status, body) = fetch_text(&format!("http://{addr}/files/greeting.txt"))
            .await
            .unwrap();
        assert_eq!(status, 200);
        assert_eq!(body, "Hello from cyper-axum!");

        let (status, _) = fetch_text(&format!("http://{addr}/files/missing.txt"))
            .await
            .unwrap();
        assert_eq!(status, 404);

        drop(stop_tx);
        server.await.unwrap();
    }
}
