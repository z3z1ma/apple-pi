import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { applyChanges } from "../src/changes.ts";
import { streamOwners } from "../src/network-owner-stream.ts";
import { serveHub } from "./relay.ts";
import { humanToken, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

const peers = ["mac", "box", "guest", "lab"].map((id, i) => ({
  id,
  host: id,
  user: "dev",
  owner: i === 2 ? "sam" : "alex",
  token: id.repeat(24),
}));
async function network(t: TestContext) {
  const hub = await serveHub({ kind: "hub", peers }, 0);
  t.after(() => hub.close());
  async function open(index: number) {
    const { faux } = scriptedProvider({});
    const host = await startHost(tempDir("net-home-"), tempDir("net-cwd-"), faux, {
      kind: "peer",
      url: hub.url,
      ...peers[index]!,
    });
    const server = await serve(host, 0, () => {});
    const token = await humanToken(server);
    function request(path: string, body?: unknown) {
      return fetch(server.url + "api/network/" + path, {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }),
      });
    }
    return { host, server, token, request, link: host.network!.network() };
  }
  const mac = await open(0),
    box = await open(1),
    guest = await open(2);
  await until(() => [mac, box, guest].every((p) => p.link.peers().length === 2), "live peers");
  return { mac, box, guest, hub, open };
}

test("relay command has no workspace, launch page, profile or model prerequisite", async (t) => {
  const cwd = tempDir("hub-");
  const file = join(cwd, "hub.json");
  writeFileSync(file, JSON.stringify({ kind: "hub", peers }));
  const child = spawn(process.execPath, [join(import.meta.dirname, "../src/network-hub.ts"), "hub", file], {
    cwd,
    env: {
      PATH: process.env.PATH,
      CARGO_HOME: process.env.CARGO_HOME ?? join(homedir(), ".cargo"),
      RUSTUP_HOME: process.env.RUSTUP_HOME ?? join(homedir(), ".rustup"),
      PORT: "0",
      HOME: cwd,
      APPLE_PI_MODEL: "invalid",
      APPLE_PI_USERS_FILE: "missing",
    },
  });
  t.after(() => {
    child.kill();
  });
  const [line] = await Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => {
      throw new Error("Relay exited before listening");
    }),
  ]);
  const url = /ws:\/\/127\.0\.0\.1:\d+/.exec(String(line))![0].replace("ws:", "http:");
  for (const path of ["/", "/api/session", "/api/ops"]) assert.equal((await fetch(url + path)).status, 426);
  const done = once(child, "exit");
  child.kill();
  assert.equal((await done)[0], 0);
  assert.equal(existsSync(join(cwd, ".apple-pi")), false);
});

test("only owner browsers can open their own workspaces; no nested or session exchange requests", async (t) => {
  const { mac, box, guest } = await network(t);
  const path = "owner/box/api/session";
  assert.equal((await mac.request("owner/dev%40box/api/session")).status, 200);
  assert.equal((await guest.request("owner/dev@box/api/session")).status, 403);
  const session = await (await mac.request(path)).json();
  assert.equal(session.cwd, box.host.cwd);
  assert.equal(session.token, undefined);
  assert.equal((await mac.request(path, { code: "secret" })).status, 502);
  assert.equal((await mac.request("owner/box/api/network/owner/mac/api/session")).status, 502);
  assert.equal((await guest.request(path)).status, 403);
  assert.equal((await fetch(mac.server.url + "api/network/" + path)).status, 401);
  const direct = (path: string) =>
    Array.fromAsync(guest.link.request("box", { kind: "owner", body: { method: "GET", json: true, path, body: "" } }));
  await assert.rejects(direct("/api/session"), /different human/);
  const remote = await (await mac.request("owner/box/api/network")).json();
  assert.deepEqual(remote.peers, []);
  assert.equal(remote.self.id, "box");
  const controller = new AbortController();
  const live = await fetch(mac.server.url + "api/network/owner/box/api/events", {
    headers: { authorization: `Bearer ${mac.token}` },
    signal: controller.signal,
  });
  const reader = live.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /"type":"state"/);
  controller.abort();
  await assert.rejects(reader.read());
});

test("recent owner pages are preview-only, local, and fenced to one authenticated session", async (t) => {
  const { mac, box, guest, open } = await network(t);
  const id = box.host.store.requireTrajectory("Mira").id;
  const base = `owner/box/api/trajectories/${id}/entries?count=50`;
  const preview = (path = base, viewer = mac) =>
    fetch(viewer.server.url + "api/network/" + path, {
      headers: { authorization: `Bearer ${viewer.token}`, "x-apple-pi-preview": "1" },
    });
  assert.equal((await preview()).status, 204);
  const authoritative = await (await mac.request(base)).json();
  const calls = t.mock.method(mac.link as Required<typeof mac.link>, "requestBytes");
  const hit = await preview();
  assert.ok(Date.parse(hit.headers.get("x-apple-pi-as-of")!));
  assert.deepEqual(await hit.json(), authoritative);
  assert.equal((await preview(base + "&before=23")).status, 204);
  assert.equal((await preview(base.replace(id, "Mira"))).status, 400);
  assert.equal((await preview("owner/box/api/session")).status, 400);
  assert.equal((await preview(base, guest)).status, 403);
  assert.equal(calls.mock.callCount(), 0);
  assert.equal((await mac.request(base)).status, 200);
  assert.equal(calls.mock.callCount(), 1);
  await box.link.close();
  await until(() => !mac.link.peer?.("box"), "old session gone");
  assert.equal((await preview()).status, 503);
  await open(1);
  await until(() => mac.link.peer?.("box"), "replacement connected");
  assert.equal((await preview()).status, 204);
});

test("owner writes and binary reads terminate on the destination; outage never falls back to local data", async (t) => {
  const { mac, box, hub } = await network(t);
  const bytes = Buffer.from([255, 0, 7, 8, 1, 10, 123]);
  const base = "owner/box/api/attachments";
  const upload = await mac.request(base, {
    name: "file.bin",
    mimeType: "application/octet-stream",
    data: bytes.toString("base64"),
  });
  assert.equal(upload.status, 200);
  const { id } = await upload.json();
  const result = await mac.request(`${base}/${id}`);
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
  assert.equal(
    (await fetch(mac.server.url + "api/attachments/" + id, { headers: { authorization: `Bearer ${mac.token}` } })).ok,
    false,
  );
  await hub.close();
  await until(() => !mac.link.online() && !box.link.online(), "disconnected");
  assert.equal((await mac.request("owner/box/api/session")).status, 503);
  assert.equal(
    (await fetch(mac.server.url + "api/session", { headers: { authorization: `Bearer ${mac.token}` } })).status,
    200,
  );
});

test("only the local owner can subscribe to remote owner states, never via a tunnel", async (t) => {
  const { mac } = await network(t);
  assert.equal((await fetch(mac.server.url + "api/network/owners?peer=box")).status, 401);
  assert.equal((await mac.request("owners?peer=box&peer=guest")).status, 403);
  assert.equal((await mac.request("owner/box/api/network/owners?peer=mac")).status, 502);
  const calls = t.mock.method(mac.link as Required<typeof mac.link>, "requestBytes");
  const all = readEvents(await mac.request("owners?mine=1"));
  assert.equal((await all.next()).peer, "box");
  assert.deepEqual(
    calls.mock.calls.map((call) => call.arguments[0]),
    ["box"],
  );
  await all.reader.cancel();
  for (const path of ["owners", "owners?peer=mac", "owners?peer=bad/id"])
    assert.equal((await mac.request(path)).status, 400);
});

function readEvents(response: Response) {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  const read = async () => {
    while (!buffer.includes("\n")) {
      const { done, value } = await reader.read();
      assert.ok(!done, "stream ended before next event");
      buffer += value;
    }
    const end = buffer.indexOf("\n");
    const event = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    return event;
  };
  return {
    reader,
    next: async (budget?: number) => {
      // Incidental updates (e.g. the host clock) may interleave the two streams.
      for (;;) {
        const event = await read();
        if (!event.changes || (budget && event.changes.fields.bash?.total === budget)) return event;
      }
    },
  };
}

test(
  "one owner stream isolates outages, resnapshots a returning peer and cancels every RPC",
  { timeout: 30000 },
  async (t) => {
    const { mac, box, open } = await network(t);
    const lab = await open(3);
    await until(() => mac.link.peers().length === 3, "lab connected");
    const calls = t.mock.method(mac.link as Required<typeof mac.link>, "requestBytes");
    const stream = await mac.request("owners?peer=box&peer=lab&peer=box");
    assert.equal(stream.status, 200);
    assert.equal(stream.headers.get("content-type"), "application/x-ndjson");
    const { next, reader } = readEvents(stream);
    const first = [await next(), await next()];
    const labState = first.find((event) => event.peer === "lab").state;
    assert.equal(labState.cwd, lab.host.cwd);
    assert.equal(first.find((event) => event.peer === "box").state.cwd, box.host.cwd);
    assert.equal(calls.mock.callCount(), 2);
    await box.link.close();
    assert.deepEqual(await next(), { peer: "box", offline: true });
    lab.host.setBashBudget(123);
    const update = await next(123);
    assert.equal(update.peer, "lab");
    assert.equal(applyChanges(labState, update.changes).bash.total, 123);
    const replacement = await open(1);
    const snapshot = await next();
    assert.equal(snapshot.peer, "box");
    assert.equal(snapshot.state.cwd, replacement.host.cwd);
    await reader.cancel();
    await until(() => calls.mock.calls.every((call) => call.arguments[2]?.aborted), "all subscriptions aborted");
  },
);

test("owner stream preserves split UTF-8, strips other events and waits for browser drain", async (t) => {
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  const lines: unknown[] = [];
  t.mock.method(response, "write", (line: string) => {
    lines.push(JSON.parse(line));
    return false;
  });
  const state = { cwd: "🌎" };
  const snapshot = Buffer.from(`${JSON.stringify({ type: "state", peer: "guest", state })}\n`);
  const split = snapshot.indexOf("🌎") + 1;
  let resumed = false;
  const network = {
    self: peers[0]!,
    peers: () => [peers[1]!],
    online: () => true,
    close: async () => {},
    async *request() {
      yield '{"status":200}';
      yield snapshot.subarray(0, split).toString("base64");
      yield snapshot.subarray(split).toString("base64");
      resumed = true;
      yield Buffer.from(
        '{"type":"entry"}\n{"type":"partial"}\n{"type":"state","changes":{"fields":{},"lists":{}}}\n',
      ).toString("base64");
    },
  };
  const done = streamOwners(network, ["box"], response);
  await until(() => lines.length === 1, "socket stalled");
  assert.partialDeepStrictEqual(lines, [{ peer: "box", state, revision: 1 }]);
  assert.equal(resumed, false);
  response.emit("drain");
  await until(() => lines.length === 2, "socket resumed");
  assert.partialDeepStrictEqual(lines[1], { peer: "box", revision: 2, changes: { fields: {}, lists: {} } });
  response.emit("close");
  await done;
  assert.equal(response.listenerCount("drain"), 0);
});

test("loopback network is HTTP-only and scopes delivery diagnostics to the caller", async (t) => {
  const { mac, box } = await network(t);
  assert.ok(!mac.host.operations.some((o) => o.name === "network"));
  const url = mac.server.url + "api/ops/network";
  const options = { method: "POST", body: "{}" };
  assert.equal((await fetch(url, options)).status, 401);
  await mac.host.call("Mira", "peers", { host: "box" });
  const agent = box.host.store.requireTrajectory("Mira");
  await mac.host.call("Mira", "send", { to: [`box/${agent.id}`], message: "private note" });
  const agentHealth = await mac.host.call("Mira", "network", {}, undefined, true);
  assert.equal((agentHealth.deliveries as { accepted: number }).accepted, 1);
  const response = await fetch(url, {
    ...options,
    headers: { authorization: `Bearer ${mac.token}`, accept: "application/json" },
  });
  assert.equal(response.status, 200);
  const health = await response.json();
  assert.equal(health.deliveries.accepted, 0);
  assert.equal(health.peers.find((peer: { id: string }) => peer.id === "box").directory.available, true);
  assert.equal(health.relay.state, "online");
  assert.doesNotMatch(JSON.stringify([agentHealth, health]), /private note|token|Bearer/);
});
