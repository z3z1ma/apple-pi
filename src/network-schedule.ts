// Priority is derived locally. It never confers authority or comes from a
// client-controlled header. P0 is reserved for small, synchronous controls.
export type Priority = 1 | 2 | 3 | 4;
export function classify(request: unknown, size: number): Priority {
  if (size > 256 * 1024) return 4;
  const envelope = request as {
    kind?: string;
    body?: { path?: unknown; method?: string; kind?: string; agent?: string };
  } | null;
  const { kind, body: input } = envelope ?? {};
  const body = input ?? {};
  switch (kind) {
    case "owner":
      return owner(body.method, body.path);
    case "runs":
      return body.agent ? 4 : 2;
    case "directory-stream":
      return 2;
    case "mail":
      return body.kind === "transcript" ? 4 : 1;
    default:
      return 1;
  }
}
function owner(method: unknown, path: unknown): Priority {
  if (method !== "GET" || typeof path !== "string") return 1;
  if (/^\/api\/events(?:\?|$)/.test(path)) return 2;
  return /^\/api\/browsers\/[^/]+\/stream(?:\?|$)/.test(path) ? 3 : 4;
}

const MiB = 1024 * 1024;
// One pool per direction, across *all* authenticated sessions. A large peer
// cannot occupy more than half, and low priorities leave an interactive reserve.
class Pool {
  used = 0;
  peer() {
    let bytes = 0;
    return {
      take: (size: number, priority: Priority) => {
        const reserve = priority === 1 ? 0 : 4 * MiB;
        if (bytes + size > 64 * MiB - reserve || this.used + size > 128 * MiB - reserve)
          throw new Error("Network peer busy.");
        this.used += size;
        bytes += size;
      },
      release: (size: number) => {
        bytes -= size;
        this.used -= size;
      },
      get used() {
        return bytes;
      },
    };
  }
}
export type Budget = ReturnType<Pool["peer"]>;

interface Job {
  peer: string;
  priority: Priority;
  signal: AbortSignal;
  frames: Generator<Buffer>;
  buffered: () => number;
  write: (frame: Buffer) => void;
}
interface Queued extends Job {
  resolve: () => void;
  reject: (error: unknown) => void;
}

// Nested round robin. A call may have only one logical record enqueued; a
// scheduling turn writes at most one bounded fragment from that record.
class Lane {
  peers = new Map<string, Queued[]>();
  add(job: Queued) {
    const queue = this.peers.get(job.peer) ?? [];
    queue.push(job);
    this.peers.set(job.peer, queue);
  }
  next() {
    const first = this.peers.entries().next().value;
    if (!first) return;
    const [id, queue] = first;
    const job = queue.shift()!;
    this.peers.delete(id);
    if (queue.length) this.peers.set(id, queue);
    return job;
  }
}
// Weighted rather than strict priority: even a continuous interactive load
// cannot starve a file. Stop feeding a backed-up socket ahead of P0/P1.
const turns: Priority[] = [1, 2, 1, 3, 1, 2, 1, 4, 1, 2, 1, 3, 1, 2, 1];
function step(job: Queued) {
  try {
    job.signal.throwIfAborted();
    if (job.buffered() >= (job.priority === 1 ? 2 * MiB : MiB / 2)) return "blocked";
    const frame = job.frames.next();
    if (!frame.done) {
      job.write(frame.value);
      return "more";
    }
    job.resolve();
  } catch (error) {
    job.reject(error);
  }
  return "done";
}
export class Scheduler {
  sending = new Pool();
  receiving = new Pool();
  private lanes = { 1: new Lane(), 2: new Lane(), 3: new Lane(), 4: new Lane() };
  private cursor = 0;
  private scheduled = false;
  private retry: NodeJS.Timeout | undefined;
  private count = 0;
  send(job: Job) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    this.lanes[job.priority].add({ ...job, resolve, reject });
    this.count++;
    this.schedule();
    return promise;
  }
  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    clearTimeout(this.retry);
    setImmediate(() => this.pump());
  }
  private pump() {
    this.scheduled = false;
    let progress = false;
    for (let n = 0; n < turns.length * 2 && this.count; n++) {
      const lane = this.lanes[turns[this.cursor]!];
      this.cursor = (this.cursor + 1) % turns.length;
      const job = lane.next();
      if (!job) continue;
      const result = step(job);
      if (result !== "blocked") progress = true;
      if (result !== "done") lane.add(job);
      else this.count--;
    }
    if (!this.count) return;
    if (progress) this.schedule();
    else this.retry = setTimeout(() => this.schedule(), 2);
  }
}

// ACKs cover complete application records, never individual fragments. Infer
// delivered bandwidth over a credit round (not from gaps inside an ACK burst).
// Probe in 128 KiB steps rather than doubling: a sudden extra BDP in a
// shared FIFO defeats interactive isolation even with two independent sockets.
// Back off when queue delay rises above the slowly aging RTT floor.
export class Credit {
  private pending: { at: number; size: number }[] = [];
  private wake?: () => void;
  private floor = Infinity;
  private round = performance.now();
  private delivered = 0;
  private saturated = false;
  bytes = 0;
  window = MiB / 4;
  rttMs = 0;
  bytesPerSecond = 0;
  waitMs = 0;
  get full() {
    return this.bytes >= this.window || this.pending.length >= this.window / 32768;
  }
  sent(size: number) {
    this.bytes += size;
    this.pending.push({ at: performance.now(), size });
  }
  ack() {
    const record = this.pending.shift();
    if (!record) return 0;
    const now = performance.now();
    this.bytes -= record.size;
    this.sample(now, Math.max(1, now - record.at), record.size);
    this.wake?.();
    return record.size;
  }
  private sample(now: number, rtt: number, size: number) {
    this.floor = Math.min(this.floor * 1.00005, rtt);
    this.rttMs = this.rttMs ? (7 * this.rttMs + rtt) / 8 : rtt;
    this.delivered += size;
    const elapsed = now - this.round;
    if (elapsed < this.floor) return;
    this.bytesPerSecond = Math.round((1000 * this.delivered) / elapsed);
    const target = (1.5 * this.bytesPerSecond * this.floor) / 1000;
    if (this.rttMs > this.floor * 1.04 + 5) this.window = Math.max(MiB / 4, Math.floor(this.window * 0.75));
    else if (this.saturated && target > this.window) this.window = Math.min(4 * MiB, this.window + MiB / 8);
    this.saturated = false;
    this.delivered = 0;
    this.round = now;
  }
  async drain(signal: AbortSignal) {
    const start = performance.now();
    while (this.full && !signal.aborted) {
      this.saturated = true;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
    this.waitMs += performance.now() - start;
    signal.throwIfAborted();
  }
  cancel() {
    this.wake?.();
  }
}
