//! Opt-in, bounded, per-priority interval telemetry. No addresses or payloads.
use crate::queue::Packet;
use serde_json::json;
use std::{
    sync::{
        OnceLock,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::{Duration, Instant},
};

#[derive(Default)]
struct Latency {
    buckets: [AtomicU64; 32],
    max: AtomicU64,
}
impl Latency {
    fn record(&self, duration: Duration) {
        let us = duration.as_micros().min(u32::MAX as u128) as u64;
        let bucket = us.max(1).next_power_of_two().ilog2().min(31) as usize;
        self.buckets[bucket].fetch_add(1, Relaxed);
        self.max.fetch_max(us, Relaxed);
    }
    fn take(&self) -> (u64, u64, u64) {
        let counts = self.buckets.each_ref().map(|v| v.swap(0, Relaxed));
        let total = counts.iter().sum::<u64>();
        let max = self.max.swap(0, Relaxed);
        let mut left = total - total / 100;
        for (i, n) in counts.iter().enumerate() {
            if *n >= left {
                return (total, (1u64 << i).min(max), max);
            }
            left -= n;
        }
        unreachable!()
    }
}
#[derive(Default)]
struct Lane {
    bytes: AtomicU64,
    overloads: AtomicU64,
    queue: Latency,
    send: Latency,
}
#[derive(Default)]
struct Metrics {
    lanes: [Lane; 5],
    timeouts: AtomicU64,
    missed: AtomicU64,
}
static METRICS: OnceLock<Metrics> = OnceLock::new();
pub fn sent(packet: &Packet, start: Instant) {
    if let Some(m) = METRICS.get() {
        let lane = &m.lanes[packet.priority as usize];
        lane.send.record(start.elapsed());
        lane.queue.record(start.duration_since(packet.queued));
        lane.bytes
            .fetch_add(packet.frame.clone().into_data().len() as u64, Relaxed);
    }
}
pub fn overload(priority: u8) {
    if let Some(m) = METRICS.get() {
        m.lanes[priority as usize].overloads.fetch_add(1, Relaxed);
    }
}
pub fn write_timeout() {
    if let Some(m) = METRICS.get() {
        m.timeouts.fetch_add(1, Relaxed);
    }
}
pub fn missed_pong() {
    if let Some(m) = METRICS.get() {
        m.missed.fetch_add(1, Relaxed);
    }
}
pub fn start() {
    if std::env::var("APPLE_PI_HUB_METRICS").as_deref() != Ok("1") {
        return;
    }
    let m = METRICS.get_or_init(Metrics::default);
    // Never block a socket executor when stderr is backed up.
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let lanes = m.lanes.iter().enumerate().map(|(priority, lane)| {
                let (frames, queue_p99, queue_max) = lane.queue.take();
                let (_, send_p99, send_max) = lane.send.take();
                json!({
                    "priority": priority, "frames": frames, "bytes": lane.bytes.swap(0, Relaxed),
                    "overloads": lane.overloads.swap(0, Relaxed),
                    "queueP99Us": queue_p99, "queueMaxUs": queue_max,
                    "sendP99Us": send_p99, "sendMaxUs": send_max
                })
            }).collect::<Vec<_>>();
            eprintln!(
                "{}",
                json!({"hubMetrics":lanes,"writeTimeouts":m.timeouts.swap(0,Relaxed),"missedPongs":m.missed.swap(0,Relaxed)})
            );
        }
    });
}
