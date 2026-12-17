//! Exercise real upgrades, WebSocket backpressure and generation changes.
use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio_tungstenite::{
    WebSocketStream, client_async,
    tungstenite::{Error, Message, client::IntoClientRequest},
};

type Socket = WebSocketStream<TcpStream>;
struct Server {
    address: std::net::SocketAddr,
    relay: Arc<Relay>,
}
fn registry(ids: &str) -> Registry {
    let peers: Vec<_> = ids
        .chars()
        .map(|c| {
            let id = c.to_string();
            json!({"id":id,"owner":"test","host":id,"user":"user","token":id.repeat(43)})
        })
        .collect();
    Registry::parse(json!({"kind":"hub","peers":peers}).to_string().as_bytes()).unwrap()
}
impl Server {
    async fn start() -> Self {
        let relay = Arc::new(Relay::new(registry("abc")));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(
            Hub {
                relay: relay.clone(),
            }
            .listen(listener),
        );
        Self { address, relay }
    }
    async fn connect(&self, id: &str, mux: bool, parent: Option<&str>) -> Result<Socket, Error> {
        let mut request = format!("ws://{}/", self.address)
            .into_client_request()
            .unwrap();
        let headers = request.headers_mut();
        headers.insert("x-apple-pi-peer", id.parse().unwrap());
        let tuple = format!(
            r#"[{{"id":"{id}","owner":"test","host":"{id}","user":"user"}},"{}"]"#,
            id.repeat(43)
        );
        let hash = URL_SAFE_NO_PAD.encode(Sha256::digest(tuple));
        headers.insert("authorization", format!("Bearer {hash}").parse().unwrap());
        if mux {
            headers.insert(relay::MUX, "2".parse().unwrap());
            headers.insert("x-apple-pi-presence", "1".parse().unwrap());
        }
        if let Some(parent) = parent {
            headers.insert(relay::BULK, parent.parse().unwrap());
        }
        let stream = TcpStream::connect(self.address).await.unwrap();
        let (socket, response) = client_async(request, stream).await?;
        assert_eq!(response.headers().contains_key(relay::MUX), mux);
        if let Some(parent) = parent {
            assert_eq!(response.headers()[relay::BULK], parent);
        }
        Ok(socket)
    }
}
async fn recv(socket: &mut Socket) -> Message {
    timeout(Duration::from_secs(5), socket.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap()
}
async fn control(socket: &mut Socket, prefix: char) -> Value {
    let text = recv(socket).await.into_text().unwrap();
    serde_json::from_str(text.strip_prefix(prefix).unwrap()).unwrap()
}
fn session(roster: &Value, id: &str) -> String {
    roster
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == id)
        .unwrap()["session"]
        .as_str()
        .unwrap()
        .to_owned()
}
fn binary(id: &str) -> Message {
    let mut frame = vec![0xff; relay::MAX_BINARY];
    frame[..36].copy_from_slice(id.as_bytes());
    frame[36] = 3;
    Message::Binary(frame.into())
}
#[tokio::test]
async fn authenticated_bulk_generations_and_live_revocation() {
    let server = Server::start().await;
    let mut a = server.connect("a", true, None).await.unwrap();
    let aid = session(&control(&mut a, '!').await, "a");
    assert_eq!(control(&mut a, '^').await["binary"], json!([aid]));
    let mut b = server.connect("b", true, None).await.unwrap();
    let bid = session(&control(&mut b, '!').await, "b");
    control(&mut b, '^').await;
    a.send(binary(&bid)).await.unwrap();
    assert_eq!(recv(&mut b).await, binary(&aid));
    for (mux, parent) in [(false, &aid), (true, &bid)] {
        assert!(
            matches!(server.connect("a",mux,Some(parent)).await,Err(Error::Http(r)) if r.status()==401)
        );
    }
    let mut ab = server.connect("a", true, Some(&aid)).await.unwrap();
    let a_bulk = control(&mut ab, '^').await["bulk"][&aid]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(
        matches!(server.connect("a",true,Some(&aid)).await,Err(Error::Http(r)) if r.status()==401)
    );
    let mut bb = server.connect("b", true, Some(&bid)).await.unwrap();
    let b_bulk = control(&mut bb, '^').await["bulk"][&bid]
        .as_str()
        .unwrap()
        .to_owned();
    // Neither cross-lane addressing nor an invented routing prefix works.
    a.send(binary(&b_bulk)).await.unwrap();
    ab.send(binary(&b_bulk)).await.unwrap();
    assert_eq!(recv(&mut bb).await, binary(&a_bulk));
    ab.close(None).await.unwrap();
    assert_eq!(control(&mut bb, '^').await["detached"], json!([aid]));
    let mut replacement = server.connect("a", true, Some(&aid)).await.unwrap();
    let fresh = control(&mut replacement, '^').await["bulk"][&aid]
        .as_str()
        .unwrap()
        .to_owned();
    assert_ne!(fresh, a_bulk);
    assert_eq!(control(&mut bb, '^').await["bulk"][&aid], fresh);
    bb.send(binary(&a_bulk)).await.unwrap();
    let marker = Message::Binary(
        format!("{fresh}\x01{}marker", "s".repeat(16))
            .into_bytes()
            .into(),
    );
    bb.send(marker).await.unwrap();
    let received = recv(&mut replacement).await.into_data();
    assert_eq!(&received[..36], b_bulk.as_bytes());
    assert_eq!(&received[53..], b"marker");
    server.relay.reload(registry("bc"));
    assert_eq!(control(&mut bb, '^').await["left"], json!([aid]));
    assert!(matches!(server.connect("a",true,None).await,Err(Error::Http(r)) if r.status()==401));
    timeout(Duration::from_secs(5), async {
        for socket in [&mut a, &mut replacement] {
            while let Some(Ok(Message::Text(_))) = socket.next().await {}
        }
    })
    .await
    .unwrap();
}
#[tokio::test]
async fn stalled_writer_does_not_suspend_reverse_traffic() {
    let server = Server::start().await;
    let mut a = server.connect("a", false, None).await.unwrap();
    control(&mut a, '!').await;
    let mut b = server.connect("b", false, None).await.unwrap();
    control(&mut b, '!').await;
    let mut c = server.connect("c", false, None).await.unwrap();
    let roster = control(&mut c, '!').await;
    let aid = session(&roster, "a");
    let bid = session(&roster, "b");
    let cid = session(&roster, "c");
    for _ in 0..2 {
        control(&mut a, '!').await;
    }
    control(&mut b, '!').await;
    // B stops reading. A's marker to C confirms the relay processed the
    // preceding large frame before B attempts to send in the other direction.
    a.send(Message::text(format!("{bid}{}", "x".repeat(12 << 20))))
        .await
        .unwrap();
    a.send(Message::text(format!("{cid}ready"))).await.unwrap();
    assert_eq!(recv(&mut c).await, Message::text(format!("{aid}ready")));
    b.send(Message::text(format!("{aid}reverse")))
        .await
        .unwrap();
    assert_eq!(recv(&mut a).await, Message::text(format!("{bid}reverse")));
}
