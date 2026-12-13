mod config;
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
use std::{
    convert::Infallible,
    env, fs,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{net::TcpListener, signal, time::timeout};

#[derive(Clone)]
struct Hub {
    registry: Arc<Registry>,
    relay: Arc<Mutex<Relay>>,
}
impl Hub {
    async fn upgrade(self, request: Request<Incoming>) -> Response {
        let (mut parts, _) = request.into_parts();
        let Ok(ws) = WebSocketUpgrade::from_request_parts(&mut parts, &()).await else {
            return StatusCode::UPGRADE_REQUIRED.into_response();
        };
        let session = self
            .registry
            .authenticate(&parts.headers)
            .filter(|_| parts.uri.path() == "/")
            .and_then(|peer| Session::reserve(self.relay, peer));
        let Some(session) = session else {
            return StatusCode::UNAUTHORIZED.into_response();
        };
        ws.max_message_size(MAX_PAYLOAD)
            .max_frame_size(MAX_PAYLOAD)
            .on_upgrade(move |socket| session.run(socket))
    }
    async fn listen(self, listener: TcpListener) -> Result<(), &'static str> {
        loop {
            let (stream, _) = listener
                .accept()
                .await
                .map_err(|_| "Cannot accept connection.")?;
            let _ = stream.set_nodelay(true);
            let hub = self.clone();
            tokio::spawn(async move {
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

async fn start() -> Result<(), &'static str> {
    let mut args = env::args_os().skip(1);
    let (Some(path), None) = (args.next(), args.next()) else {
        return Err("Usage: apple-pi-hub <config-path>");
    };
    let bytes = fs::read(path).map_err(|_| "Cannot read network configuration JSON.")?;
    let registry = Registry::parse(&bytes)
        .ok_or("Invalid hub configuration. Check role, identities and tokens.")?;
    drop(bytes);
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
        registry: Arc::new(registry),
        relay: Default::default(),
    };
    #[cfg(unix)]
    let mut term = signal::unix::signal(signal::unix::SignalKind::terminate())
        .map_err(|_| "Cannot watch SIGTERM.")?;
    #[cfg(unix)]
    let shutdown = term.recv();
    #[cfg(not(unix))]
    let shutdown = std::future::pending::<()>();
    println!("Apple Pi network relay: ws://{address}");
    tokio::select! {
        result = hub.listen(listener) => result,
        _ = signal::ctrl_c() => Ok(()),
        _ = shutdown => Ok(()),
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> std::process::ExitCode {
    if let Err(message) = start().await {
        eprintln!("{message}");
        return std::process::ExitCode::FAILURE;
    }
    std::process::ExitCode::SUCCESS
}
