use crate::{
    config::{Peer, Registry},
    metrics,
    queue::{Flow, Queue},
};
use axum::{
    body::Bytes,
    extract::ws::{Message, WebSocket},
    http::HeaderMap,
};
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicBool, Ordering::Relaxed},
    },
    time::Instant,
};
use tokio::{
    sync::Notify,
    time::{Duration, interval, timeout},
};
use uuid::Uuid;

pub const MAX_PAYLOAD: usize = 32 * 1024 * 1024;
pub const MAX_BINARY: usize = 36 + 1 + 32768;
pub const MUX: &str = "x-apple-pi-mux";
pub const BULK: &str = "x-apple-pi-bulk";
const HEARTBEAT: Duration = Duration::from_secs(15);

struct Link {
    mux: bool,
    bulk: bool,
    outbound: Queue,
    stopped: Notify,
}
impl Link {
    fn enqueue(&self, frame: Message, flow: Option<Flow>, priority: u8) {
        if !self.outbound.push(frame, flow, priority) {
            // Last resort for a non-draining consumer. Never silently drop a
            // stream frame. Losing the bulk socket doesn't kill its primary.
            metrics::overload(priority);
            self.stopped.notify_one();
        }
    }
}

// Membership mutations serialize with one another, never with data-plane
// copies. The routing table only publishes live, authenticated generations.
pub struct Relay {
    roster: Mutex<Roster>,
    routes: RwLock<HashMap<String, Arc<Link>>>,
}
struct Roster {
    registry: Registry,
    slots: BTreeMap<String, Slot>,
}
struct Slot {
    peer: Peer,
    mux: bool,
    incremental: bool,
    primary: Reservation,
    bulk: Option<Reservation>,
}
struct Reservation {
    id: String,
    live: bool,
}
impl Reservation {
    fn new() -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            live: false,
        }
    }
}

#[derive(Serialize)]
struct Member<'a> {
    #[serde(flatten)]
    peer: &'a Peer,
    session: &'a str,
}
impl Slot {
    fn member(&self) -> Member<'_> {
        Member {
            peer: &self.peer,
            session: &self.primary.id,
        }
    }
}
#[derive(Default, Serialize)]
struct Capabilities<'a> {
    binary: Vec<&'a str>,
    bulk: BTreeMap<&'a str, &'a str>,
    left: &'a [String],
    detached: Vec<&'a str>,
}
impl<'a> Capabilities<'a> {
    fn include(&mut self, slot: &'a Slot) {
        if slot.mux {
            self.binary.push(&slot.primary.id);
        }
        if let Some(bulk) = &slot.bulk
            && bulk.live
        {
            self.bulk.insert(&slot.primary.id, &bulk.id);
        }
    }
}
fn control(prefix: char, value: impl Serialize) -> Message {
    Message::Text(format!("{prefix}{}", serde_json::to_string(&value).unwrap()).into())
}

impl Relay {
    pub fn new(registry: Registry) -> Self {
        Self {
            roster: Mutex::new(Roster {
                registry,
                slots: Default::default(),
            }),
            routes: Default::default(),
        }
    }
    pub fn reload(&self, next: Registry) {
        let mut roster = self.roster.lock().unwrap();
        let Roster { registry, slots } = &mut *roster;
        let mut left = vec![];
        {
            let mut routes = self.routes.write().unwrap();
            slots.retain(|id, slot| {
                if registry.unchanged(&next, id) {
                    return true;
                }
                if slot.primary.live {
                    Self::remove(&mut routes, slot);
                    left.push(slot.primary.id.clone());
                }
                false
            });
        }
        *registry = next;
        if !left.is_empty() {
            self.announce(&roster, None, &left, None);
        }
    }
    fn remove(routes: &mut HashMap<String, Arc<Link>>, slot: &Slot) {
        for reservation in std::iter::once(&slot.primary).chain(slot.bulk.iter()) {
            if let Some(link) = routes.remove(&reservation.id) {
                link.stopped.notify_one();
            }
        }
    }
    // Called with roster locked. Only a new socket gets a full capabilities
    // snapshot. Prepare immutable frames *before* taking the routing lock.
    fn announce(
        &self,
        roster: &Roster,
        arrival: Option<(&Session, Arc<Link>)>,
        left: &[String],
        detached: Option<&str>,
    ) {
        #[derive(Serialize)]
        struct Delta<'a> {
            joined: Vec<Member<'a>>,
            left: &'a [String],
        }
        let joining = arrival.as_ref().map(|(s, _)| *s);
        let primary = joining.filter(|s| s.parent.is_none());
        let live = || roster.slots.values().filter(|s| s.primary.live);
        let membership = primary.is_some() || !left.is_empty();
        let snapshot = (primary.is_some() || (membership && live().any(|s| !s.incremental)))
            .then(|| control('!', live().map(Slot::member).collect::<Vec<_>>()));
        let delta = membership.then(|| {
            control(
                '!',
                Delta {
                    joined: primary
                        .map(|s| roster.slots[&s.peer_id].member())
                        .into_iter()
                        .collect(),
                    left,
                },
            )
        });
        let caps = joining.filter(|s| s.mux).map(|_| {
            let mut full = Capabilities::default();
            for slot in live() {
                full.include(slot);
            }
            control('^', full)
        });
        let mut change = Capabilities {
            left,
            detached: detached.into_iter().collect(),
            ..Default::default()
        };
        if let Some(s) = joining
            && s.mux
        {
            if let Some(parent) = &s.parent {
                change.bulk.insert(parent, &s.id);
            } else {
                change.binary.push(&s.id);
            }
        }
        let update = control('^', change);
        // Publish atomically with enqueueing the ordering barriers. No data
        // from a new address can overtake its identity or capabilities.
        let mut routes = self.routes.write().unwrap();
        if let Some((s, link)) = arrival {
            routes.insert(s.id.clone(), link);
        }
        for slot in live() {
            let id = &slot.primary.id;
            let link = &routes[id];
            let new_primary = primary.is_some_and(|s| s.id == *id);
            if let Some(delta) = &delta {
                let frame = if new_primary || !slot.incremental {
                    snapshot.as_ref().unwrap()
                } else {
                    delta
                };
                link.enqueue(frame.clone(), None, 0);
            }
            if slot.mux {
                let frame = if new_primary {
                    caps.as_ref().unwrap()
                } else {
                    &update
                };
                link.enqueue(frame.clone(), None, 0);
                if let Some(bulk) = &slot.bulk
                    && bulk.live
                {
                    let frame = if joining.is_some_and(|s| s.id == bulk.id) {
                        caps.as_ref().unwrap()
                    } else {
                        &update
                    };
                    routes[&bulk.id].enqueue(frame.clone(), None, 0);
                }
            }
        }
    }
}

// Reserve before the HTTP switch. An obsolete upgrade must never replace or
// release a newer connection, including a reconnect of just the bulk socket.
pub struct Session {
    relay: Arc<Relay>,
    peer_id: String,
    id: String,
    source: Uuid,
    pub mux: bool,
    pub parent: Option<String>,
}
impl Drop for Session {
    fn drop(&mut self) {
        let mut roster = self.relay.roster.lock().unwrap();
        let Some(slot) = roster.slots.get_mut(&self.peer_id) else {
            return;
        };
        if let Some(parent) = &self.parent {
            if slot.bulk.as_ref().is_some_and(|b| b.id == self.id) {
                slot.bulk = None;
                let removed = self.relay.routes.write().unwrap().remove(&self.id);
                if removed.is_some() {
                    self.relay.announce(&roster, None, &[], Some(parent));
                }
            }
        } else if slot.primary.id == self.id {
            let slot = roster.slots.remove(&self.peer_id).unwrap();
            if slot.primary.live {
                Relay::remove(&mut self.relay.routes.write().unwrap(), &slot);
                self.relay
                    .announce(&roster, None, std::slice::from_ref(&self.id), None);
            }
        }
    }
}
impl Session {
    pub fn reserve(relay: Arc<Relay>, headers: &HeaderMap, incremental: bool) -> Option<Self> {
        let mut state = relay.roster.lock().unwrap();
        let peer = state.registry.authenticate(headers)?;
        let peer_id = peer.id.clone();
        let mut mux = headers.get_all(MUX).iter();
        let v2 = mux.next().is_some_and(|v| v == "2") && mux.next().is_none();
        let mut parents = headers.get_all(BULK).iter();
        let parent = match parents.next() {
            Some(v) if v2 && parents.next().is_none() => Some(v.to_str().ok()?.to_owned()),
            Some(_) => return None,
            None => None,
        };
        let mux = v2 && (incremental || parent.is_some());
        let reservation = Reservation::new();
        let id = reservation.id.clone();
        if let Some(primary) = &parent {
            let slot = state.slots.get_mut(&peer_id)?;
            if !slot.primary.live || !slot.mux || slot.primary.id != *primary || slot.bulk.is_some()
            {
                return None;
            }
            slot.bulk = Some(reservation);
        } else {
            if state.slots.contains_key(&peer_id) {
                return None;
            }
            state.slots.insert(
                peer_id.clone(),
                Slot {
                    peer,
                    mux,
                    incremental,
                    primary: reservation,
                    bulk: None,
                },
            );
        }
        drop(state);
        Some(Self {
            relay,
            peer_id,
            source: Uuid::parse_str(&id).unwrap(),
            id,
            mux,
            parent,
        })
    }
    fn activate(&self) -> Option<Arc<Link>> {
        let mut roster = self.relay.roster.lock().unwrap();
        let slot = roster.slots.get_mut(&self.peer_id)?;
        let reservation = if self.parent.is_some() {
            slot.bulk.as_mut()?
        } else {
            &mut slot.primary
        };
        if reservation.id != self.id || reservation.live {
            return None;
        }
        reservation.live = true;
        let link = Arc::new(Link {
            mux: self.mux,
            bulk: self.parent.is_some(),
            outbound: Queue::new(),
            stopped: Notify::new(),
        });
        self.relay
            .announce(&roster, Some((self, link.clone())), &[], None);
        Some(link)
    }
    fn forward(&self, input: Message) -> Result<(), ()> {
        // Rewrite before looking up the route. Binary buffers often have a
        // unique owner; otherwise make one bounded copy. The remainder is
        // opaque; even the stream key is used only for FIFO scheduling.
        let (target, frame, stream, priority) = match input {
            Message::Text(text) if self.parent.is_none() => {
                let Some((target, body)) = text.split_at_checked(36) else {
                    return Ok(());
                };
                let mut output = String::with_capacity(text.len());
                output.push_str(&self.id);
                output.push_str(body);
                (
                    target.as_bytes().try_into().unwrap(),
                    Message::Text(output.into()),
                    None,
                    2,
                )
            }
            Message::Binary(data)
                if self.mux && (53..=MAX_BINARY).contains(&data.len()) && data[36] < 5 =>
            {
                let priority = data[36];
                let stream = data[37..53].try_into().unwrap();
                let target = data[..36].try_into().unwrap();
                let mut output = data
                    .try_into_mut()
                    .unwrap_or_else(|data| data.as_ref().into());
                output[..36].copy_from_slice(self.id.as_bytes());
                (
                    target,
                    Message::Binary(output.freeze()),
                    Some(stream),
                    priority,
                )
            }
            _ => return Err(()),
        };
        let target: [u8; 36] = target;
        let Ok(target) = std::str::from_utf8(&target) else {
            return Ok(());
        };
        let routes = self.relay.routes.read().unwrap();
        if target != self.id
            && routes.contains_key(&self.id)
            && let Some(dest) = routes.get(target)
            && dest.bulk == self.parent.is_some()
            && (stream.is_none() || dest.mux)
        {
            dest.enqueue(
                frame,
                Some(Flow {
                    source: self.source,
                    stream,
                }),
                priority,
            );
        }
        Ok(())
    }
    pub async fn run(self, socket: WebSocket) {
        let Some(link) = self.activate() else {
            return;
        };
        let (mut sink, mut input) = socket.split();
        let alive = AtomicBool::new(true);
        let ping = Notify::new();
        // The three futures share one lifetime, not one send loop. A pending
        // flush cannot suspend reads, revocation, or the heartbeat deadline.
        let read = async {
            while let Some(Ok(frame)) = input.next().await {
                match frame {
                    Message::Pong(_) => alive.store(true, Relaxed),
                    Message::Ping(_) => (), // tungstenite automatically replies
                    other => {
                        if self.forward(other).is_err() {
                            break;
                        }
                    }
                }
                tokio::task::consume_budget().await;
            }
        };
        let heartbeat = async {
            let mut pulse = interval(HEARTBEAT);
            pulse.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            pulse.tick().await;
            loop {
                pulse.tick().await;
                if !alive.swap(false, Relaxed) {
                    metrics::missed_pong();
                    return;
                }
                ping.notify_one();
            }
        };
        let write = async {
            loop {
                let packet = tokio::select! {
                    biased;
                    _ = ping.notified() => None,
                    packet = link.outbound.recv() => Some(packet),
                };
                let frame = packet
                    .as_ref()
                    .map_or_else(|| Message::Ping(Bytes::new()), |p| p.frame.clone());
                let sent = Instant::now();
                match timeout(HEARTBEAT, sink.send(frame)).await {
                    Ok(Ok(())) => {
                        if let Some(p) = packet {
                            metrics::sent(&p, sent);
                        }
                    }
                    Ok(Err(_)) => return,
                    Err(_) => {
                        metrics::write_timeout();
                        return;
                    }
                }
                tokio::task::consume_budget().await;
            }
        };
        tokio::select! {
            biased;
            _ = link.stopped.notified() => (),
            _ = heartbeat => (),
            // Randomize the two data directions: a continuously readable
            // socket can otherwise exhaust Tokio's shared poll budget.
            _ = async { tokio::select! { _ = read => (), _ = write => () } } => (),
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
        let state = Arc::new(Relay::new(registry));
        let reserved = Session::reserve(state.clone(), &headers, false).unwrap();
        assert!(Session::reserve(state.clone(), &headers, false).is_none());
        drop(reserved);
        assert!(Session::reserve(state, &headers, false).is_some());
    }
    #[test]
    fn revoked_upgrade_cannot_release_replacement() {
        let (registry, headers) = fixture();
        let state = Arc::new(Relay::new(registry));
        let old = Session::reserve(state.clone(), &headers, true).unwrap();
        state.reload(Registry::parse(br#"{"kind":"hub","peers":[]}"#).unwrap());
        assert!(Session::reserve(state.clone(), &headers, true).is_none());
        state.reload(fixture().0);
        let _replacement = Session::reserve(state.clone(), &headers, true).unwrap();
        drop(old);
        assert!(Session::reserve(state, &headers, true).is_none());
    }
}
