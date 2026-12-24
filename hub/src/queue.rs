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
    // No contenders: skip allocating and tearing down per-flow/source FIFOs.
    single: Option<(Flow, Packet)>,
    flows: HashMap<Flow, VecDeque<Packet>>,
    lanes: [Lane; WEIGHTS.len()],
    sent: [u8; WEIGHTS.len()],
}

impl Scheduler {
    fn push(&mut self, flow: Flow, packet: Packet) {
        if let Some((first, pending)) = self.single.take() {
            // Promote in arrival order so even a priority change respects FIFO.
            self.schedule(first, pending);
        } else if self.flows.is_empty() {
            self.single = Some((flow, packet));
            return;
        }
        self.schedule(flow, packet);
    }

    fn schedule(&mut self, flow: Flow, packet: Packet) {
        let fifo = self.flows.entry(flow).or_default();
        if fifo.is_empty() {
            self.lanes[packet.priority as usize].activate(flow);
        }
        fifo.push_back(packet);
    }

    fn pop(&mut self) -> Option<Packet> {
        if self.flows.is_empty() {
            return self.single.take().map(|(_, packet)| packet);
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
