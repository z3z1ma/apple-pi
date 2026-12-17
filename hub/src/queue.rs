//! One bounded, single-consumer outbound scheduler per destination.
use axum::extract::ws::Message;
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex},
    time::Instant,
};
use tokio::sync::Notify;
use uuid::Uuid;

const FRAMES: usize = 4096;
const BYTES: usize = 64 << 20;
const RESERVED_FRAMES: usize = 64;
const RESERVED_BYTES: usize = 4 << 20;
const WEIGHTS: [u8; 5] = [16, 8, 4, 2, 1];

#[derive(Clone, Copy, Hash, PartialEq, Eq)]
pub struct Flow {
    pub source: Uuid,
    pub stream: Option<[u8; 16]>, // Legacy text shares one FIFO per source.
}

#[derive(Default)]
struct Usage {
    frames: usize,
    bytes: usize,
    data_frames: usize,
    data_bytes: usize,
}

// The writer holds the packet (and its budget) until the write finishes.
pub struct Packet {
    pub frame: Message,
    pub priority: u8,
    pub queued: Instant,
    bytes: usize,
    usage: Arc<Mutex<Usage>>,
}

impl Drop for Packet {
    fn drop(&mut self) {
        let mut u = self.usage.lock().unwrap();
        u.frames -= 1;
        u.bytes -= self.bytes;
        if self.priority != 0 {
            u.data_frames -= 1;
            u.data_bytes -= self.bytes;
        }
    }
}

// Each ready source has one turn regardless of how many streams it opens.
#[derive(Default)]
struct Lane {
    sources: VecDeque<Uuid>,
    streams: HashMap<Uuid, VecDeque<Flow>>,
}

impl Lane {
    fn activate(&mut self, flow: Flow) {
        let streams = self.streams.entry(flow.source).or_default();
        if streams.is_empty() {
            self.sources.push_back(flow.source);
        }
        streams.push_back(flow);
    }
}

// A roster or capability change seals the epoch. Nothing may pass it in
// either direction, even control traffic or frames for a different session.
#[derive(Default)]
struct Epoch {
    // Consecutive presence updates need no scheduler or maps at all.
    traffic: Option<Box<Scheduler>>,
    barrier: Option<Packet>,
}

#[derive(Default)]
struct Scheduler {
    flows: HashMap<Flow, VecDeque<Packet>>,
    lanes: [Lane; WEIGHTS.len()],
    sent: [u8; WEIGHTS.len()],
}

impl Scheduler {
    fn push(&mut self, flow: Flow, packet: Packet) {
        let fifo = self.flows.entry(flow).or_default();
        if fifo.is_empty() {
            self.lanes[packet.priority as usize].activate(flow);
        }
        fifo.push_back(packet);
    }

    fn pop(&mut self) -> Option<Packet> {
        if self.flows.is_empty() {
            return None;
        }
        // Highest eligible class first; reset the round only when every
        // backlogged class has had its share. Quotas are frames, not bytes.
        let index = loop {
            if let Some(i) = (0..WEIGHTS.len())
                .find(|&i| self.sent[i] < WEIGHTS[i] && !self.lanes[i].sources.is_empty())
            {
                break i;
            }
            self.sent.fill(0);
        };
        self.sent[index] += 1;
        let lane = &mut self.lanes[index];
        let source = lane.sources.pop_front().unwrap();
        let streams = lane.streams.get_mut(&source).unwrap();
        let flow = streams.pop_front().unwrap();
        let fifo = self.flows.get_mut(&flow).unwrap();
        let packet = fifo.pop_front().unwrap();
        // Only the head competes: a priority change cannot bypass older data.
        let next = fifo.front().map(|p| p.priority as usize);
        if next == Some(index) {
            streams.push_back(flow);
        }
        if streams.is_empty() {
            lane.streams.remove(&source);
        } else {
            lane.sources.push_back(source);
        }
        match next {
            None => {
                self.flows.remove(&flow);
            }
            Some(i) if i != index => self.lanes[i].activate(flow),
            _ => (),
        }
        if self.flows.is_empty() {
            self.sent.fill(0);
        }
        Some(packet)
    }
}

#[derive(Default)]
pub struct Queue {
    epochs: Mutex<VecDeque<Epoch>>,
    usage: Arc<Mutex<Usage>>,
    ready: Notify,
}

impl Queue {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&self, frame: Message, flow: Option<Flow>, priority: u8) -> bool {
        let bytes = frame.clone().into_data().len();
        let mut u = self.usage.lock().unwrap();
        if priority as usize >= WEIGHTS.len() || u.frames == FRAMES || bytes > BYTES - u.bytes {
            return false;
        }
        if priority != 0 {
            if u.data_frames == FRAMES - RESERVED_FRAMES
                || bytes > BYTES - RESERVED_BYTES - u.data_bytes
            {
                return false;
            }
            u.data_frames += 1;
            u.data_bytes += bytes;
        }
        u.frames += 1;
        u.bytes += bytes;
        drop(u);

        let packet = Packet {
            frame,
            priority,
            queued: Instant::now(),
            bytes,
            usage: self.usage.clone(),
        };
        let mut epochs = self.epochs.lock().unwrap();
        if epochs.back().is_none_or(|e| e.barrier.is_some()) {
            epochs.push_back(Epoch::default());
        }
        let epoch = epochs.back_mut().unwrap();
        if let Some(flow) = flow {
            epoch.traffic.get_or_insert_default().push(flow, packet);
        } else {
            epoch.barrier = Some(packet);
        }
        drop(epochs);
        self.ready.notify_one();
        true
    }

    fn try_recv(&self) -> Option<Packet> {
        let mut epochs = self.epochs.lock().unwrap();
        let epoch = epochs.front_mut()?;
        if let Some(packet) = epoch.traffic.as_deref_mut().and_then(Scheduler::pop) {
            return Some(packet);
        }
        let barrier = epoch.barrier.take()?;
        epochs.pop_front();
        Some(barrier)
    }

    pub async fn recv(&self) -> Packet {
        loop {
            if let Some(packet) = self.try_recv() {
                return packet;
            }
            // notify_one stores a permit even if the sole writer isn't waiting.
            self.ready.notified().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flow(peer: u128, stream: u8) -> Option<Flow> {
        Some(Flow {
            source: Uuid::from_u128(peer),
            stream: (stream != 0).then_some([stream; 16]),
        })
    }

    fn expect(q: &Queue, order: &[&str]) {
        for &text in order {
            assert_eq!(q.try_recv().unwrap().frame.to_text().unwrap(), text);
        }
        assert!(q.try_recv().is_none());
    }

    #[test]
    fn priority_cannot_cross_fifo_or_barrier() {
        let q = Queue::new();
        for (text, key, priority) in [
            ("bulk", flow(1, 1), 4),
            ("cancel", flow(1, 1), 0),
            ("receipt", flow(1, 2), 1),
            ("legacy", flow(2, 0), 4),
            ("more", flow(2, 0), 1),
            ("left", None, 0),
            ("joined", None, 0),
            ("control", flow(3, 1), 0),
        ] {
            assert!(q.push(text.into(), key, priority));
        }
        expect(
            &q,
            &[
                "receipt", "bulk", "cancel", "legacy", "more", "left", "joined", "control",
            ],
        );
    }

    #[test]
    fn rotates_sources_then_streams() {
        let q = Queue::new();
        for (text, key) in [("a", flow(1, 1)), ("b", flow(1, 2)), ("c", flow(2, 1))] {
            for _ in 0..2 {
                assert!(q.push(text.into(), key, 3));
            }
        }
        expect(&q, &["a", "c", "b", "c", "a", "b"]);
    }

    #[test]
    fn every_backlogged_lane_gets_a_turn() {
        let q = Queue::new();
        for p in 0..5 {
            for _ in 0..32 {
                assert!(q.push("x".into(), flow(1, p), p));
            }
        }
        for _ in 0..2 {
            let mut sent = [0; 5];
            for _ in 0..WEIGHTS.iter().sum::<u8>() {
                sent[q.try_recv().unwrap().priority as usize] += 1;
            }
            assert_eq!(sent, WEIGHTS);
        }
    }

    #[test]
    fn frame_reservation_includes_write_in_progress() {
        let q = Queue::new();
        for _ in 0..FRAMES - RESERVED_FRAMES {
            assert!(q.push("x".into(), flow(1, 1), 1));
        }
        let writing = q.try_recv().unwrap();
        assert!(!q.push("x".into(), flow(1, 1), 1));
        for _ in 0..RESERVED_FRAMES {
            assert!(q.push("c".into(), flow(1, 2), 0));
        }
        assert!(!q.push("c".into(), flow(1, 2), 0));
        drop(writing);
        assert!(q.push("x".into(), flow(1, 1), 1));
    }

    #[tokio::test]
    async fn byte_reservation_includes_write_in_progress() {
        let q = Queue::new();
        assert!(q.push("x".repeat(32 << 20).into(), flow(1, 0), 1));
        let writing = q.recv().await;
        assert!(q.push(vec![0; 28 << 20].into(), flow(2, 1), 4));
        assert!(!q.push("x".into(), flow(1, 0), 1));
        assert!(q.push(vec![0; RESERVED_BYTES].into(), None, 0));
        assert!(!q.push("x".into(), None, 0));
        drop(writing);
        assert!(q.push("x".into(), flow(1, 0), 1));
    }
}
