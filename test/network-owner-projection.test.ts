import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { ownerPage } from "../src/network-owner-pages.ts";
import { streamOwners } from "../src/network-owner-stream.ts";
import type { Network } from "../src/network-rpc.ts";

function setup(t: TestContext) {
  const self = { id: "self", owner: "owner", user: "dev", host: "here" };
  const peer = { ...self, id: "away", host: "there" };
  const remote = { current: peer };
  const requests: AbortSignal[] = [];
  const source = new PassThrough({ objectMode: true });
  const network: Network = {
    self,
    peers: () => [remote.current],
    online: () => true,
    close: async () => {},
    request: () => {
      throw new Error("Expected binary-capable routing.");
    },
    async *requestBytes(id, body, signal) {
      assert.equal(id, peer.id);
      assert.equal((body as { body: { path: string } }).body.path, "/api/events?roster=1");
      requests.push(signal!);
      signal!.addEventListener("abort", () => source.destroy(), { once: true });
      yield '{"status":200}';
      yield* source;
    },
  };
  const send = (event: unknown) => source.write(Buffer.from(JSON.stringify(event) + "\n"));
  function tab(blocked = false) {
    const response = new ServerResponse(new IncomingMessage(new Socket()));
    const lines: string[] = [];
    t.mock.method(response, "write", (text: string) => {
      lines.push(text);
      return !blocked;
    });
    const done = streamOwners(network, [peer.id], response);
    const close = () => {
      response.emit("close");
      return done;
    };
    t.after(close);
    return {
      lines,
      close,
      drain: () => {
        blocked = false;
        response.emit("drain");
      },
    };
  }
  return { tab, remote, requests, send, network };
}

test("a slow owner tab skips to the latest whole projection; refresh reuses one live RPC", async (t) => {
  const { tab, requests, send } = setup(t);
  const slow = tab(true);
  const fast = tab();
  send({ type: "state", state: { trajectories: [{ id: "a", written: 1 }], tasks: [{ id: 1 }], attention: [] } });
  send({
    type: "state",
    changes: { fields: { attention: [{ id: 1 }] }, lists: { tasks: { set: [{ id: 2 }], removed: [1] } } },
  });
  send({
    type: "state",
    changes: { fields: {}, lists: { trajectories: { set: [{ id: "a", written: 5 }], removed: [] } } },
  });
  await turn();
  assert.equal(fast.lines.length, 3);
  assert.equal(slow.lines.length, 1);
  slow.drain();
  assert.equal(slow.lines.length, 2);
  const latest = JSON.parse(slow.lines[1]!);
  assert.equal(latest.revision, 3);
  assert.ok(Date.parse(latest.receivedAt));
  assert.deepEqual(latest.state, {
    trajectories: [{ id: "a", written: 5 }],
    tasks: [{ id: 2 }],
    attention: [{ id: 1 }],
  });
  await Promise.all([fast.close(), slow.close()]);
  const refreshed = tab();
  assert.deepEqual(refreshed.lines, [slow.lines[1]]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.aborted, false);
});

test("never replay a previous session's owner material, including to a delayed writer", async (t) => {
  const { tab, remote, send } = setup(t);
  const delayed = tab(true);
  tab();
  send({ type: "state", state: { cwd: "/initial" } });
  send({ type: "state", changes: { fields: { cwd: "/private" }, lists: {} } });
  await turn();
  remote.current = { ...remote.current };
  assert.deepEqual(JSON.parse(tab().lines[0]!), { peer: "away", degraded: true });
  remote.current = { ...remote.current, owner: "other" };
  delayed.drain();
  assert.deepEqual(JSON.parse(delayed.lines[1]!), { peer: "away", offline: true });
});

test("reject a delta without a base and distinguish a live channel from a workspace failure", async (t) => {
  const { tab, send } = setup(t);
  const browser = tab();
  send({ type: "state", changes: { fields: { cwd: "/wrong" }, lists: {} } });
  await turn();
  assert.deepEqual(
    browser.lines.map((line) => JSON.parse(line)),
    [{ peer: "away", degraded: true }],
  );
});

test("many warm opens of a busy workspace need no additional remote bytes or round trips", async (t) => {
  const { tab, requests, send } = setup(t);
  const browser = tab();
  const trajectories = Array.from({ length: 1000 }, (_, id) => ({
    id,
    name: `agent-${id}`,
    written: 1,
    purpose: "x".repeat(100),
  }));
  send({ type: "state", state: { trajectories } });
  for (let written = 2; written <= 101; written++)
    send({
      type: "state",
      changes: { fields: {}, lists: { trajectories: { set: [{ ...trajectories[0], written }], removed: [] } } },
    });
  await turn();
  assert.equal(browser.lines.length, 101);
  const start = performance.now();
  const tabs = Array.from({ length: 32 }, () => tab());
  const elapsed = performance.now() - start;
  for (const { lines } of tabs) {
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]!).state.trajectories[0].written, 101);
  }
  assert.equal(requests.length, 1);
  t.diagnostic(`32 warm owner streams, 1000 agents: ${elapsed.toFixed(2)}ms in-process (mock socket), one shared RPC`);
});

test("preview windows are size, count and time bounded; refused refreshes invalidate", (t) => {
  const { network, remote } = setup(t);
  const base = "/api/trajectories/00000000-0000-4000-8000-000000000000/entries?count=50";
  const page = (at: number) => ownerPage(network, remote.current, "GET", `${base}&at=${at}`)!;
  const save = (at: number, size = 2) => {
    const write = page(at);
    write.append(Buffer.alloc(size));
    write.finish(true);
  };
  const status = (at: number) => {
    const response = new ServerResponse(new IncomingMessage(new Socket()));
    page(at).preview(response);
    return response.statusCode;
  };
  assert.equal(ownerPage(network, remote.current, "POST", base), undefined);
  for (let i = 0; i < 32; i++) save(i);
  assert.equal(status(0), 200);
  save(32);
  assert.equal(status(1), 204);
  assert.equal(status(0), 200);
  save(0, 256 * 1024 + 1);
  assert.equal(status(0), 204);
  page(2).finish(false);
  assert.equal(status(2), 204);
  const future = Date.now() + 120001;
  t.mock.method(Date, "now", () => future);
  assert.equal(status(3), 204);
});
