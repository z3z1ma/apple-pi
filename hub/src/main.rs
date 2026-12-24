mod config;
mod metrics;
mod queue;
mod relay;

use axum::{
    extract::{FromRequestParts, WebSocketUpgrade},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use config::Registry;
use hyper::{Request, body::Incoming, server::conn::http1, service::service_fn};
use hyper_util::rt::TokioIo;
use relay::{MAX_PAYLOAD, Relay, Session};
use sha2::{Digest, Sha256};
use std::{
    convert::Infallible,
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{net::TcpListener, signal, time::timeout};

#[derive(Clone)]
struct Hub {
    relay: Arc<Relay>,
}
impl Hub {
    async fn upgrade(self, request: Request<Incoming>) -> Response {
        let (mut parts, _) = request.into_parts();
        let Ok(ws) = WebSocketUpgrade::from_request_parts(&mut parts, &()).await else {
            return StatusCode::UPGRADE_REQUIRED.into_response();
        };
        const PRESENCE: &str = "x-apple-pi-presence";
        let incremental = parts
            .headers
            .get(PRESENCE)
            .is_some_and(|value| value == "1");
        let session = (parts.uri.path() == "/")
            .then(|| Session::reserve(self.relay, &parts.headers, incremental))
            .flatten();
        let Some(session) = session else {
            return StatusCode::UNAUTHORIZED.into_response();
        };
        let mux = session.mux;
        let parent = session.parent.clone();
        let limit = if parent.is_some() {
            relay::MAX_BINARY
        } else {
            MAX_PAYLOAD
        };
        let mut response = ws
            // Tungstenite zeroes the read window on each poll. Keep room for a
            // full mux frame plus its payload reservation, below the 128 KiB default.
            .read_buffer_size(80 * 1024)
            .max_message_size(limit)
            .max_frame_size(limit)
            .on_upgrade(move |socket| session.run(socket));
        if mux {
            response
                .headers_mut()
                .insert(relay::MUX, axum::http::HeaderValue::from_static("2"));
        }
        if let Some(parent) = parent {
            response
                .headers_mut()
                .insert(relay::BULK, parent.parse().unwrap());
        }
        if incremental {
            response
                .headers_mut()
                .insert(PRESENCE, axum::http::HeaderValue::from_static("1"));
        }
        response
    }
    async fn listen(self, listener: TcpListener) -> Result<(), &'static str> {
        let upgrades = Arc::new(tokio::sync::Semaphore::new(128));
        loop {
            let permit = upgrades.clone().acquire_owned().await.unwrap();
            let (stream, _) = listener
                .accept()
                .await
                .map_err(|_| "Cannot accept connection.")?;
            let _ = stream.set_nodelay(true);
            let hub = self.clone();
            tokio::spawn(async move {
                let _permit = permit;
                let service = service_fn(move |req| {
                    let hub = hub.clone();
                    async move { Ok::<_, Infallible>(hub.upgrade(req).await) }
                });
                // Only bound the HTTP upgrade; the resulting socket has its own heartbeat.
                let connection = http1::Builder::new()
                    .keep_alive(false)
                    .serve_connection(TokioIo::new(stream), service)
                    .with_upgrades();
                let _ = timeout(Duration::from_secs(10), connection).await;
            });
        }
    }
}

type Revision = [u8; 32];

fn load(
    path: &Path,
    current: Option<Revision>,
) -> Result<Option<(Revision, Registry)>, &'static str> {
    const LIMIT: u64 = 8 * 1024 * 1024;
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(LIMIT + 1).read_to_end(&mut bytes))
        .map_err(|_| "Cannot read network configuration JSON.")?;
    if bytes.len() as u64 > LIMIT {
        return Err("Hub configuration exceeds 8 MiB.");
    }
    let revision = Sha256::digest(&bytes).into();
    if current == Some(revision) {
        return Ok(None);
    }
    let registry = Registry::parse(&bytes)
        .ok_or("Invalid hub configuration. Check role, identities and tokens.")?;
    Ok(Some((revision, registry)))
}

// Read atomically replaced files by path, off the socket executor. Invalid
// intermediate edits never change authority. Don't log credentials or paths.
async fn watch(path: PathBuf, relay: Arc<Relay>, mut current: Revision) {
    let mut failed = false;
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let file = path.clone();
        match tokio::task::spawn_blocking(move || load(&file, Some(current))).await {
            Ok(Ok(new)) => {
                if let Some((revision, registry)) = new {
                    relay.reload(registry);
                    current = revision;
                    eprintln!("Hub roster reloaded.");
                } else if failed {
                    eprintln!("Hub roster restored unchanged.");
                }
                failed = false;
            }
            _ if !failed => {
                eprintln!("Cannot reload hub roster; keeping previous credentials.");
                failed = true;
            }
            _ => (),
        }
    }
}

async fn start() -> Result<(), &'static str> {
    let mut args = env::args_os().skip(1);
    let (Some(path), None) = (args.next(), args.next()) else {
        return Err("Usage: apple-pi-hub <config-path>");
    };
    let path = PathBuf::from(path);
    let (revision, registry) = load(&path, None)?.unwrap();
    let port = env::var("PORT").unwrap_or_else(|_| "5740".into());
    let port: u16 = port
        .parse()
        .ok()
        .filter(|_| port.bytes().all(|b| b.is_ascii_digit()))
        .ok_or("PORT must be an integer from 0 to 65535.")?;
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port))
        .await
        .map_err(|_| "Cannot bind network hub.")?;
    let address = listener
        .local_addr()
        .map_err(|_| "Cannot read listener address.")?;
    let hub = Hub {
        relay: Arc::new(Relay::new(registry)),
    };
    #[cfg(unix)]
    let mut term = signal::unix::signal(signal::unix::SignalKind::terminate())
        .map_err(|_| "Cannot watch SIGTERM.")?;
    #[cfg(unix)]
    let shutdown = term.recv();
    #[cfg(not(unix))]
    let shutdown = std::future::pending::<()>();
    metrics::start();
    tokio::spawn(watch(path, hub.relay.clone(), revision));
    println!("Apple Pi network relay: ws://{address}");
    tokio::select! {
        result = hub.listen(listener) => result,
        _ = signal::ctrl_c() => Ok(()),
        _ = shutdown => Ok(()),
    }
}

#[tokio::main]
async fn main() -> std::process::ExitCode {
    if let Err(message) = start().await {
        eprintln!("{message}");
        return std::process::ExitCode::FAILURE;
    }
    std::process::ExitCode::SUCCESS
}
