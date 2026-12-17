import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";

export interface Link {
  rtt: number;
  mbps: number;
  loss: number;
  seed: number;
}

// A shared full-duplex access link. Serialize each direction independently;
// a retransmission delays ordered delivery on its TCP connection only.
export function direction(link: Link) {
  let available = 0;
  let seed = link.seed;
  const stats = { bytes: 0, losses: 0, maxDelayMs: 0 };
  function schedule(bytes: number, now: number) {
    stats.bytes += bytes;
    available = Math.max(now, available) + (bytes * 8) / (1000 * link.mbps);
    let delivery = available + link.rtt / 2;
    for (let i = 0; i < bytes; i += 1460) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      if (seed / 2 ** 32 < link.loss) {
        stats.losses++;
        delivery = available + link.rtt / 2 + Math.max(10, link.rtt);
      }
    }
    stats.maxDelayMs = Math.max(stats.maxDelayMs, delivery - now);
    return delivery;
  }
  return { stats, schedule };
}

function forward(source: Socket, sink: Socket, link: ReturnType<typeof direction>) {
  const queue: { data: Buffer; due: number }[] = [];
  let timer: NodeJS.Timeout | undefined;
  let bytes = 0;
  let blocked = false;
  function flush() {
    timer = undefined;
    while (queue.length) {
      const head = queue[0]!;
      const wait = head.due - performance.now();
      if (wait > 0) {
        timer = setTimeout(flush, Math.ceil(wait));
        return;
      }
      queue.shift();
      bytes -= head.data.length;
      if (!sink.write(head.data)) {
        blocked = true;
        source.pause();
        return;
      }
      if (bytes < 1024 * 1024) source.resume();
    }
  }
  sink.on("drain", () => {
    blocked = false;
    source.resume();
    flush();
  });
  source.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    for (let i = 0; i < chunk.length; i += 16384) {
      const data = chunk.subarray(i, i + 16384);
      queue.push({ data, due: link.schedule(data.length, performance.now()) });
    }
    if (bytes >= 2 * 1024 * 1024) source.pause();
    if (!timer && !blocked) flush();
  });
  source.on("close", () => clearTimeout(timer));
}

export async function wan(hub: string, link: Link) {
  const upload = direction(link);
  const download = direction({ ...link, seed: link.seed ^ 0xa5a5a5a5 });
  const connections = new Set<() => void>();
  const server = createServer((client) => {
    const relay = connect(Number(new URL(hub).port), "127.0.0.1");
    function drop() {
      connections.delete(drop);
      client.destroy();
      relay.destroy();
    }
    connections.add(drop);
    for (const socket of [client, relay]) socket.setNoDelay().on("error", drop).on("close", drop);
    forward(client, relay, upload);
    forward(relay, client, download);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected TCP listener");
  function cut() {
    for (const drop of connections) drop();
  }
  return {
    url: `ws://127.0.0.1:${address.port}`,
    upload: upload.stats,
    download: download.stats,
    cut,
    close() {
      server.close();
      cut();
    },
  };
}
