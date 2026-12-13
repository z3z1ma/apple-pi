import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { Peer } from "../src/core/network.ts";
import { peerNetwork, type Attach } from "../src/network-rpc.ts";

const a = { id: "a", owner: "Alex", host: "linux", user: "alex" };
const b = { id: "b", owner: "Ben", host: "mac", user: "ben" };

// Deliberately no WebSocket, roster, session identifiers, or relay config.
function endpoint(self: Peer) {
  let attach!: Attach;
  let current: ReturnType<Attach> | undefined;
  const calls: Peer[] = [];
  const network = peerNetwork(
    self,
    async function* (peer, body) {
      calls.push(peer);
      yield peer.id;
      yield JSON.stringify(body);
    },
    (open) => {
      attach = open;
      return {
        online: () => !!current,
        close: async () => {
          current?.disconnect();
          current = undefined;
        },
      };
    },
  );
  function link(peer: Peer, write: (frame: string) => void) {
    current = attach({ peer, maxFrameBytes: 4096, write });
    return current;
  }
  return { network, link, calls };
}

test("authenticated duplex streams isolate calls across reconnections, independent of transport", async () => {
  const left = endpoint(a);
  const right = endpoint(b);
  function pair() {
    const l = left.link(b, (frame) => queueMicrotask(() => r.accept(frame)));
    const r = right.link(a, (frame) => queueMicrotask(() => l.accept(frame)));
    return { l, r };
  }
  const { l, r } = pair();
  assert.throws(() => left.link(b, () => {}), /Ambiguous/);
  assert.throws(() => left.link(a, () => {}), /Ambiguous/);
  const forged = { from: a };
  assert.deepEqual(
    await Promise.all([
      Array.fromAsync(left.network.request("b", "hello")),
      Array.fromAsync(right.network.request("a", forged)),
    ]),
    [
      [a.id, JSON.stringify("hello")],
      [b.id, JSON.stringify(forged)],
    ],
  );
  assert.deepEqual(left.calls, [b]);
  await assert.rejects(Array.fromAsync(left.network.request("b", "🌏".repeat(1100))), /frame too large/);
  await Promise.all([left.network.close(), right.network.close()]);
  assert.deepEqual(left.network.peers(), []);
  pair();
  l.disconnect();
  r.accept(JSON.stringify({ type: "open", id: randomUUID(), body: "late" }));
  assert.deepEqual(await Array.fromAsync(left.network.request("b", "new")), [a.id, JSON.stringify("new")]);
  assert.deepEqual(right.calls, [a, a]);
});

test("future protocol requests are refused before dispatch; legacy sessions still work", async () => {
  const left = endpoint(a);
  const writes: string[] = [];
  const stream = left.link(b, (frame) => writes.push(frame));
  const status = () => left.network.diagnostics!().sessions.get(b.id)!;
  assert.equal(status().protocol, null);
  stream.accept(JSON.stringify({ id: randomUUID(), type: "open", version: 2 }));
  assert.deepEqual(left.calls, []);
  assert.equal(status().compatible, false);
  assert.match(writes[0]!, /Incompatible network protocol/);
  stream.accept(JSON.stringify({ id: randomUUID(), type: "open", body: "legacy" }));
  assert.equal(status().protocol, "legacy");
  assert.equal(status().compatible, true);
  assert.deepEqual(left.calls, [b]);
  await left.network.close();
});
