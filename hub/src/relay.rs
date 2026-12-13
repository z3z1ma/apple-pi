use crate::config::{Peer, Registry};
use axum::extract::ws::{Message, Utf8Bytes, WebSocket};
use axum::http::HeaderMap;
use serde::Serialize;
use std::collections::BTreeMap;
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
    incremental: bool,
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

#[derive(Serialize)]
struct Member<'a> {
    #[serde(flatten)]
    peer: &'a Peer,
    session: &'a str,
}

fn control(value: impl Serialize) -> Utf8Bytes {
    Utf8Bytes::from(format!("!{}", serde_json::to_string(&value).unwrap()))
}

pub struct Relay {
    registry: Registry,
    // Includes pending upgrades. A revoked reservation must never replace or
    // release a newer connection, even if its HTTP upgrade completes later.
    reserved: BTreeMap<String, String>,
    links: BTreeMap<String, Link>,
}
impl Relay {
    pub fn new(registry: Registry) -> Self {
        Self {
            registry,
            reserved: Default::default(),
            links: Default::default(),
        }
    }
    pub fn reload(&mut self, next: Registry) {
        let mut left = Vec::new();
        self.reserved.retain(|id, session| {
            if self.registry.unchanged(&next, id) {
                return true;
            }
            if self.links.remove(session).is_some() {
                left.push(session.clone());
            }
            false
        });
        self.registry = next;
        if !left.is_empty() {
            self.announce(None, &left);
        }
    }
    fn announce(&mut self, arrival: Option<&str>, left: &[String]) {
        #[derive(Serialize)]
        struct Delta<'a> {
            joined: Vec<Member<'a>>,
            left: &'a [String],
        }
        let joined = arrival
            .into_iter()
            .map(|session| Member {
                session,
                peer: &self.links[session].peer,
            })
            .collect();
        let delta = control(Delta { joined, left });
        // Only the arriving peer and legacy clients need a full snapshot.
        let snapshot = (arrival.is_some() || self.links.values().any(|link| !link.incremental))
            .then(|| {
                control(
                    self.links
                        .iter()
                        .map(|(session, link)| Member {
                            session,
                            peer: &link.peer,
                        })
                        .collect::<Vec<_>>(),
                )
            });
        for (id, link) in &mut self.links {
            let frame = if !link.incremental || arrival == Some(id) {
                snapshot.as_ref().unwrap()
            } else {
                &delta
            };
            link.enqueue(frame.clone());
        }
    }
    fn forward(&mut self, source: &str, text: &str) {
        // Replace the destination session prefix with the authenticated source.
        // The remainder is opaque. Never route to a stale session or to self.
        if self.links.contains_key(source)
            && let Some((target, body)) = text.split_at_checked(36)
            && source != target
            && let Some(link) = self.links.get_mut(target)
        {
            link.enqueue(Utf8Bytes::from(format!("{source}{body}")));
        }
    }
}

// Reserve before the HTTP switch; release even if the upgrade fails mid-flight.
pub struct Session {
    incremental: bool,
    relay: Arc<Mutex<Relay>>,
    peer: Peer,
    id: String,
}
impl Drop for Session {
    fn drop(&mut self) {
        let mut relay = self.relay.lock().unwrap();
        if relay.reserved.get(&self.peer.id) != Some(&self.id) {
            return;
        }
        relay.reserved.remove(&self.peer.id);
        if relay.links.remove(&self.id).is_some() {
            relay.announce(None, std::slice::from_ref(&self.id));
        }
    }
}
impl Session {
    pub fn reserve(
        relay: Arc<Mutex<Relay>>,
        headers: &HeaderMap,
        incremental: bool,
    ) -> Option<Self> {
        let mut state = relay.lock().unwrap();
        let peer = state.registry.authenticate(headers)?;
        if state.reserved.contains_key(&peer.id) {
            return None;
        }
        let id = Uuid::new_v4().to_string();
        state.reserved.insert(peer.id.clone(), id.clone());
        drop(state);
        Some(Self {
            relay,
            peer,
            id,
            incremental,
        })
    }
    pub async fn run(self, mut socket: WebSocket) {
        let (outbound, mut queue) = mpsc::channel(4096);
        let (stop, mut stopped) = oneshot::channel();
        {
            let mut relay = self.relay.lock().unwrap();
            if relay.reserved.get(&self.peer.id) != Some(&self.id) {
                return;
            }
            relay.links.insert(
                self.id.clone(),
                Link {
                    incremental: self.incremental,
                    peer: self.peer.clone(),
                    outbound,
                    capacity: Arc::new(Semaphore::new(2 * MAX_PAYLOAD)),
                    stop: Some(stop),
                },
            );
            relay.announce(Some(&self.id), &[]);
        }
        tokio::select! {
            biased;
            _ = &mut stopped => (),
            _ = self.pump(&mut socket, &mut queue) => (),
        }
    }
    async fn pump(&self, socket: &mut WebSocket, queue: &mut mpsc::Receiver<Packet>) {
        let mut pulse = interval(HEARTBEAT);
        pulse.tick().await;
        let mut alive = true;
        loop {
            let outgoing = tokio::select! {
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

    fn fixture() -> (Registry, HeaderMap) {
        let registry = Registry::parse(br#"{"kind":"hub","peers":[{"id":"a","owner":"A\ud83c\udf31","host":"host","user":"alex","token":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}]}"#).unwrap();
        let mut headers = HeaderMap::new();
        headers.insert("x-apple-pi-peer", "a".parse().unwrap());
        headers.insert(
            "authorization",
            "Bearer epbrYmv4LGkFLiFQNJ99LBBcSdauB9vsPLBTIQsmmq0"
                .parse()
                .unwrap(),
        );
        (registry, headers)
    }
    #[test]
    fn reserves_even_during_upgrade_and_releases_on_drop() {
        let (registry, headers) = fixture();
        let state = Arc::new(Mutex::new(Relay::new(registry)));
        let reserved = Session::reserve(state.clone(), &headers, false).unwrap();
        assert!(Session::reserve(state.clone(), &headers, false).is_none());
        drop(reserved);
        assert!(Session::reserve(state, &headers, false).is_some());
    }
    #[test]
    fn revoked_upgrade_cannot_release_replacement() {
        let (registry, headers) = fixture();
        let state = Arc::new(Mutex::new(Relay::new(registry)));
        let old = Session::reserve(state.clone(), &headers, true).unwrap();
        state
            .lock()
            .unwrap()
            .reload(Registry::parse(br#"{"kind":"hub","peers":[]}"#).unwrap());
        assert!(Session::reserve(state.clone(), &headers, true).is_none());
        state.lock().unwrap().reload(fixture().0);
        let _replacement = Session::reserve(state.clone(), &headers, true).unwrap();
        drop(old);
        assert!(Session::reserve(state, &headers, true).is_none());
    }
    #[test]
    fn queue_bounds_bytes_and_frames() {
        for (capacity, frames) in [(5, 3), (1024, 1)] {
            let (outbound, mut queue) = mpsc::channel(frames);
            let (stop, mut stopped) = oneshot::channel();
            let (registry, headers) = fixture();
            let mut link = Link {
                incremental: false,
                peer: registry.authenticate(&headers).unwrap(),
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
