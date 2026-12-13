use crate::config::Peer;
use axum::extract::ws::{Message, Utf8Bytes, WebSocket};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::sync::{Arc, Mutex};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot},
    time::{Duration, interval, timeout},
};
use uuid::Uuid;

pub const MAX_PAYLOAD: usize = 32 * 1024 * 1024;
const HEARTBEAT: Duration = Duration::from_secs(15);
type Packet = (Utf8Bytes, OwnedSemaphorePermit);
struct Link {
    peer: Peer,
    outbound: mpsc::Sender<Packet>,
    capacity: Arc<Semaphore>,
    stop: Option<oneshot::Sender<()>>,
}
impl Link {
    // Never silently drop a frame. Disconnect only the overloaded destination;
    // its disappearing session tears down all streams at the other peers.
    fn enqueue(&mut self, frame: Utf8Bytes) {
        let size = frame.len() as u32;
        if let Ok(bytes) = self.capacity.clone().try_acquire_many_owned(size)
            && self.outbound.try_send((frame, bytes)).is_ok()
        {
            return;
        }
        self.stop.take();
    }
}

#[derive(Default)]
pub struct Relay {
    reserved: HashSet<String>,
    links: BTreeMap<String, Link>,
}
impl Relay {
    fn announce(&mut self) {
        #[derive(Serialize)]
        struct Member<'a> {
            #[serde(flatten)]
            peer: &'a Peer,
            session: &'a str,
        }
        let roster: Vec<_> = self
            .links
            .iter()
            .map(|(session, link)| Member {
                session,
                peer: &link.peer,
            })
            .collect();
        let frame = Utf8Bytes::from(format!("!{}", serde_json::to_string(&roster).unwrap()));
        for link in self.links.values_mut() {
            link.enqueue(frame.clone());
        }
    }
    fn forward(&mut self, source: &str, text: &str) {
        // Replace the destination session prefix with the authenticated source.
        // The remainder is opaque. Never route to a stale session or to self.
        if let Some((target, body)) = text.split_at_checked(36)
            && source != target
            && let Some(link) = self.links.get_mut(target)
        {
            link.enqueue(Utf8Bytes::from(format!("{source}{body}")));
        }
    }
}

// Reserve before the HTTP switch; release even if the upgrade fails mid-flight.
pub struct Session {
    relay: Arc<Mutex<Relay>>,
    peer: Peer,
    id: String,
}
impl Drop for Session {
    fn drop(&mut self) {
        let mut relay = self.relay.lock().unwrap();
        relay.reserved.remove(&self.peer.id);
        if relay.links.remove(&self.id).is_some() {
            relay.announce();
        }
    }
}
impl Session {
    pub fn reserve(relay: Arc<Mutex<Relay>>, peer: Peer) -> Option<Self> {
        if !relay.lock().unwrap().reserved.insert(peer.id.clone()) {
            return None;
        }
        Some(Self {
            relay,
            peer,
            id: Uuid::new_v4().to_string(),
        })
    }
    pub async fn run(self, mut socket: WebSocket) {
        let (outbound, mut queue) = mpsc::channel(4096);
        let (stop, mut stopped) = oneshot::channel();
        {
            let mut relay = self.relay.lock().unwrap();
            relay.links.insert(
                self.id.clone(),
                Link {
                    peer: self.peer.clone(),
                    outbound,
                    capacity: Arc::new(Semaphore::new(2 * MAX_PAYLOAD)),
                    stop: Some(stop),
                },
            );
            relay.announce();
        }
        let mut pulse = interval(HEARTBEAT);
        pulse.tick().await;
        let mut alive = true;
        loop {
            let outgoing = tokio::select! {
                _ = &mut stopped => return,
                _ = pulse.tick() => {
                    if !alive { return; }
                    alive = false;
                    Message::Ping(Default::default())
                }
                Some((frame, _permit)) = queue.recv() => Message::Text(frame),
                incoming = socket.recv() => {
                    match incoming {
                        Some(Ok(Message::Text(text))) => self.relay.lock().unwrap().forward(&self.id, &text),
                        Some(Ok(Message::Pong(_))) => alive = true,
                        Some(Ok(Message::Ping(_))) => (), // tungstenite automatically replies
                        _ => return,
                    }
                    continue;
                }
            };
            if !matches!(timeout(HEARTBEAT, socket.send(outgoing)).await, Ok(Ok(()))) {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Registry;
    use axum::http::HeaderMap;

    fn peer() -> Peer {
        let registry = Registry::parse(br#"{"kind":"hub","peers":[{"id":"a","owner":"A\ud83c\udf31","host":"host","user":"alex","token":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}]}"#).unwrap();
        let mut headers = HeaderMap::new();
        headers.insert("x-apple-pi-peer", "a".parse().unwrap());
        headers.insert(
            "authorization",
            "Bearer epbrYmv4LGkFLiFQNJ99LBBcSdauB9vsPLBTIQsmmq0"
                .parse()
                .unwrap(),
        );
        registry.authenticate(&headers).unwrap()
    }
    #[test]
    fn reserves_even_during_upgrade_and_releases_on_drop() {
        let state = Arc::new(Mutex::new(Relay::default()));
        let reserved = Session::reserve(state.clone(), peer()).unwrap();
        assert!(Session::reserve(state.clone(), peer()).is_none());
        drop(reserved);
        assert!(Session::reserve(state, peer()).is_some());
    }
    #[test]
    fn queue_bounds_bytes_and_frames() {
        for (capacity, frames) in [(5, 3), (1024, 1)] {
            let (outbound, mut queue) = mpsc::channel(frames);
            let (stop, mut stopped) = oneshot::channel();
            let mut link = Link {
                peer: peer(),
                outbound,
                capacity: Arc::new(Semaphore::new(capacity)),
                stop: Some(stop),
            };
            link.enqueue("hello".into());
            assert!(matches!(
                stopped.try_recv(),
                Err(oneshot::error::TryRecvError::Empty)
            ));
            drop(queue.try_recv().unwrap());
            link.enqueue("again".into());
            link.enqueue("!".into());
            assert!(matches!(
                stopped.try_recv(),
                Err(oneshot::error::TryRecvError::Closed)
            ));
        }
    }
}
