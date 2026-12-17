import assert from "node:assert/strict";
import { test } from "node:test";
import type { NetworkDirectory, NetworkPeer } from "../src/core/network.ts";
import { applicationHealth, observeDirectory, observeListing, observeOwner } from "../src/network-health.ts";
import { machineHealth, mergeDirectory } from "../src/ui/machine-health.ts";

const self = { id: "mac", owner: "alex", host: "mac", user: "alex" };
const peer = { ...self, id: "dev", host: "dev" };
const row: NetworkPeer = {
  ...peer,
  online: true,
  agents: [{ id: "agent", name: "Mira", visibility: "private", state: "running" }],
};
const directory: NetworkDirectory = { self, online: true, agents: [], peers: [row] };

test("application health is scoped to a session, not an address or cached read", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const session = { ...peer };
  assert.equal(applicationHealth(session), "connected");
  observeOwner(session, "syncing");
  assert.equal(applicationHealth(session), "syncing");
  observeOwner(session, "live");
  assert.equal(applicationHealth(session), "healthy");
  observeListing(session, "degraded");
  assert.equal(applicationHealth(session), "degraded");
  observeListing(session, "idle");
  await assert.rejects(
    observeDirectory(session, async () => {
      throw new Error("timeout");
    }),
  );
  await observeDirectory(session, async () => [], "projection");
  assert.equal(applicationHealth(session), "degraded");
  assert.equal(applicationHealth({ ...session }), "connected");
  t.mock.timers.tick(31000);
  assert.equal(applicationHealth(session), "healthy");
  observeOwner(session, "idle");
  assert.equal(applicationHealth(session), "connected");
});

test("a failed directory preserves only same-identity owned rows, never an old grant or authoritative deletion", () => {
  const failed = { ...row, available: false, agents: [] };
  const merge = (current: NetworkPeer, old = row) =>
    mergeDirectory({ ...directory, peers: [current] }, { ...directory, peers: [old] }).peers[0]!;
  assert.deepEqual(merge(failed), { ...row, available: false });
  assert.deepEqual(merge({ ...failed, available: true }).agents, []);
  assert.deepEqual(merge({ ...failed, host: "replacement" }).agents, []);
  assert.deepEqual(merge({ ...failed, owner: "sam" }, { ...row, owner: "sam" }).agents, []);
  const absent = mergeDirectory({ ...directory, peers: [] }, directory).peers[0]!;
  assert.equal(absent.online, false);
  assert.deepEqual(absent.agents, row.agents);
});

test("stale reads and failed subscriptions are not disconnects; only live state enables row actions", () => {
  assert.deepEqual(machineHealth(row, true, true, true), { connected: true, live: true, status: "Degraded" });
  assert.deepEqual(machineHealth(row, true, false, false, "degraded"), {
    connected: true,
    live: false,
    status: "Degraded",
  });
  assert.deepEqual(machineHealth({ ...row, available: false }, true, false), {
    connected: true,
    live: false,
    status: "Degraded",
  });
  assert.equal(machineHealth({ ...row, application: "syncing" }, true, false).status, "Syncing");
  assert.equal(machineHealth(row, true, false, true).status, "Healthy");
  assert.equal(machineHealth(row, false, false).status, "No relay");
  assert.equal(machineHealth(row, true, false, false, "offline").status, "Offline");
});
