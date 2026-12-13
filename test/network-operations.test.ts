import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { revisionOf } from "../src/instruments/files.ts";
import { humanToken, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";
import { serveHub } from "./relay.ts";

const lab = { id: "lab", user: "dev", host: "box", owner: "pat", token: "x".repeat(48) };
const desk = { id: "desk", user: "dev", host: "book", owner: "sam", token: "z".repeat(48) };
const source = '#!/bin/sh\n# Compare a number\nprintf "%s " "$APPLE_PI_CALLER"; cat\n';
const name = "compare-number";
const revision = revisionOf(Buffer.from(source));
const grant = { name, revision, peer: "dev@book" };
const path = `/dev@box/${name}?revision=${revision}`;
async function cluster(t: TestContext) {
  const hub = await serveHub({ kind: "hub", peers: [lab, desk] }, 0);
  t.after(() => hub.close());
  async function joinPeer(peer: typeof lab) {
    const { faux, requests } = scriptedProvider({});
    const host = await startHost(tempDir("op-state-"), tempDir("op-work-"), faux, {
      kind: "peer",
      url: hub.url,
      ...peer,
    });
    const server = await serve(host, 0, () => {});
    const token = await humanToken(server);
    const request = (suffix: string, body?: object) =>
      fetch(`${server.url}api/ops${suffix}`, {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
    async function op(suffix: string, body?: object) {
      const response = await request(suffix, body);
      const result = await response.json();
      assert.ok(response.ok, JSON.stringify(result));
      return result;
    }
    return { host, op, request, requests };
  }
  const target = await joinPeer(lab);
  const caller = await joinPeer(desk);
  const { host } = target;
  const folder = join(host.agentsRoot, host.store.requireTrajectory("Mira").id, "operations");
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${name}.sh`);
  writeFileSync(file, source, { mode: 0o700 });
  await until(
    () => host.network!.network().peers().length === 1 && host.state().extensions.some((f) => f.name === name),
    "published operation fixture",
  );
  const list = async () => (await caller.op("?host=lab&q=number")).operations;
  return { caller, target, file, list };
}

test("remote operation discovery and execution require an explicit owner grant and exact pin", async (t) => {
  const { caller, target, list } = await cluster(t);
  assert.deepEqual(await list(), []);
  assert.equal((await caller.request(path, {})).ok, false);
  assert.equal((await target.op(`?q=${name}`)).operations[0].revision, revision);
  await assert.rejects(target.host.call("Mira", "publish_operation", grant), /human owner/);
  assert.equal((await target.request("/publish_operation", { ...grant, owner: "sam" })).ok, false);
  await target.op("/publish_operation", grant);
  assert.deepEqual(await list(), [{ name, description: "Compare a number", revision, parameters: {} }]);
  assert.equal((await caller.request(`/lab/${name}`, {})).ok, false);
  assert.equal((await caller.request("/lab/stop?revision=" + revision, {})).ok, false);
  assert.deepEqual(await caller.op(path, { n: 3 }), { name, host: "lab", revision, text: 'desk/human {"n":3}' });
  assert.equal((await caller.op(path, [1, 2])).text, "desk/human [1,2]");
  const result = await caller.host.callCustom("Mira", name, { n: 4 }, "lab", revision);
  assert.equal(result.text, `desk/${caller.host.store.requireTrajectory("Mira").id} {"n":4}`);
  assert.deepEqual(target.requests, {});
  await target.op("/publish_operation", { ...grant, revoke: true });
  assert.deepEqual(await list(), []);
  assert.equal((await caller.request(path, {})).ok, false);
});

test("owner audience, direct RPC authorization, changing files and propagated failure", async (t) => {
  const { caller, target, file, list } = await cluster(t);
  const owner = { name, revision, owner: "pat" };
  await target.op("/publish_operation", owner);
  assert.deepEqual(await list(), []);
  const direct = (body: object) =>
    Array.fromAsync(caller.host.network!.network().request("lab", { kind: "operations", body }));
  const call = { name, revision, params: {}, actor: null };
  await assert.rejects(direct(call));
  await target.op("/publish_operation", { ...owner, owner: "sam" });
  assert.equal((await list()).length, 1);
  await assert.rejects(direct({ ...call, from: lab }));
  await assert.rejects(direct({ ...call, revision: "sha256:" + "0".repeat(64) }));
  const replacement = "#!/bin/sh\n# Private details\necho secret >&2; exit 1\n";
  writeFileSync(file, replacement);
  assert.deepEqual(await list(), []);
  await assert.rejects(direct(call));
  const next = revisionOf(Buffer.from(replacement));
  await until(() => target.host.state().extensions.some((f) => f.revision === next), "new revision");
  await assert.rejects(direct({ ...call, revision: next }));
  await target.op("/publish_operation", { ...grant, revision: next });
  await assert.rejects(direct({ ...call, revision: next }), /^Error: Published operation failed\.$/);
  writeFileSync(file, source);
  await until(() => target.host.state().extensions.some((f) => f.revision === revision), "original restored");
  assert.deepEqual(await list(), []);
});
