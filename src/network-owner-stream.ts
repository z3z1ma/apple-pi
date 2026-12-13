// One browser socket for the rail, independent subscriptions on the peer link.
import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import type { HostStreamEvent } from "./browser-contract.ts";
import type { Network } from "./network-transport.ts";
import { refuse } from "./server-http.ts";

const roster = {
  kind: "owner",
  body: { method: "GET", path: "/api/events?roster=1", json: false, body: "" },
};

// The owner tunnel frames the response head separately, then arbitrary slices
// of the body. Never forward raw peer lines or let one peer supply another's id.
async function* events(stream: AsyncIterable<string>) {
  let header = true;
  let pending = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of stream) {
    if (header) {
      if (JSON.parse(chunk).status !== 200) return;
      header = false;
      continue;
    }
    const text = decoder.decode(Buffer.from(chunk, "base64"), { stream: true });
    let start = 0;
    for (;;) {
      const end = text.indexOf("\n", start);
      pending += text.slice(start, end === -1 ? undefined : end);
      if (pending.length > 16 * 1024 * 1024) throw new Error("Owner state too large.");
      if (end === -1) break;
      const event = JSON.parse(pending) as HostStreamEvent;
      if (event.type === "state") yield "state" in event ? { state: event.state } : { changes: event.changes };
      pending = "";
      start = end + 1;
    }
  }
}

// Serialize writes across peers: when a line fills the socket all producers
// pause before their next read, with at most one pending line per subscription.
function writer(response: ServerResponse, signal: AbortSignal) {
  let ready = Promise.resolve();
  return (event: unknown) => {
    ready = ready.then(async () => {
      signal.throwIfAborted();
      if (!response.write(`${JSON.stringify(event)}\n`)) await once(response, "drain", { signal });
    });
    return ready;
  };
}

async function* subscription(network: Network, peer: string, signal: AbortSignal) {
  const remote = network.peers().find((p) => p.id === peer);
  if (remote?.owner !== network.self.owner) return;
  try {
    yield* events(network.request(peer, roster, signal));
  } catch {
    // Losing one subscription must not interrupt healthy peers. A new
    // subscription always starts with a whole state, never a stale delta.
  }
}

async function follow(network: Network, peer: string, signal: AbortSignal, write: ReturnType<typeof writer>) {
  let offline = false;
  while (!signal.aborted) {
    for await (const event of subscription(network, peer, signal)) {
      await write({ peer, ...event });
      offline = false;
    }
    if (signal.aborted) return;
    if (!offline) await write({ peer, offline: true });
    offline = true;
    await sleep(2000, undefined, { signal });
  }
}

export async function streamOwners(network: Network, peers: string[], response: ServerResponse) {
  if (peers.includes(network.self.id)) refuse(400, "Expected remote peers.");
  if (network.peers().some((p) => peers.includes(p.id) && p.owner !== network.self.owner))
    refuse(403, "Only the owner can open this workspace.");
  const controller = new AbortController();
  const { signal } = controller;
  response.once("close", () => controller.abort());
  response.writeHead(200, { "content-type": "application/x-ndjson" });
  response.flushHeaders();
  const write = writer(response, signal);
  try {
    await Promise.all(peers.map((peer) => follow(network, peer, signal, write)));
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    controller.abort();
    response.end();
  }
}
