import assert from "node:assert/strict";
import { test } from "node:test";
import type { NetworkAgent, NetworkDirectory, NetworkPeer } from "../src/core/network.ts";
import { centerPath, networkNodes } from "../src/ui/nucleus/constellation.ts";
import { project } from "../src/ui/nucleus/model-data.ts";
import { projectedAgent } from "../src/ui/nucleus/projected-agent.ts";
import { replayScene } from "../src/ui/nucleus/replay-data.ts";
import { paths } from "../src/ui/route.ts";

const root: NetworkAgent = { id: "a", name: "Root", state: "running", visibility: "read" };
const fork: NetworkAgent = { id: "b", name: "Fork", state: "idle", parent: "a", visibility: "write" };
const self = { id: "local", owner: "alice", user: "alice", host: "mac" };
const remote: NetworkPeer = { ...self, owner: "bob", id: "other", online: true, agents: [root, fork] };
function directory(...peers: NetworkPeer[]): NetworkDirectory {
  return { self, peers, online: true, agents: [] };
}

test("Constellation separates matching names, UUIDs and machine labels and routes each Orbit to its host", () => {
  const local = projectedAgent(root);
  const mine = { ...remote, id: "mine", owner: self.owner, agents: [{ ...root, visibility: "private" as const }] };
  const peers = networkNodes(directory(remote, mine));
  const roster = [local, ...peers];
  assert.equal(roster.length, 4);
  assert.equal(new Set(roster.map((a) => a.id)).size, 4);
  assert.equal(new Set(roster.map((a) => a.name)).size, 4);
  assert.equal(centerPath(local), paths.nucleus(root.id));
  assert.equal(centerPath(peers[0]!), `${paths.remote("other/a")}?lens=orbit`);
  assert.equal(centerPath(peers[2]!), paths.remote("mine", `${paths.nucleus(root.id)}?lens=orbit`));
  const scene = project(roster, local, "constellation", []);
  assert.deepEqual(scene.edges, [{ from: peers[0]!.name, to: peers[1]!.name, kind: "fork" }]);
  assert.deepEqual(scene.events, []);
  const replay = replayScene(scene, { at: Date.now(), activity: new Map() });
  assert.deepEqual(
    replay.agents.map((a) => a.id),
    [local.id],
  );
});

test("Constellation drops unavailable and unreadable endpoints, without joining through another machine", () => {
  const hidden = { ...remote, agents: [{ ...root, visibility: "contact" as const }, fork] };
  const peers = networkNodes(directory(hidden, { ...remote, id: "third", agents: [root] }));
  assert.equal(peers.length, 2);
  assert.ok(peers.every((a) => !a.parent));
  assert.deepEqual(networkNodes(directory({ ...remote, agents: [{ ...root, visibility: "private" }] })), []);
  assert.deepEqual(networkNodes(directory({ ...remote, online: false })), []);
  assert.deepEqual(networkNodes(directory({ ...remote, available: false })), []);
  assert.deepEqual(networkNodes({ ...directory(remote), online: false }), []);
  assert.deepEqual(networkNodes(undefined), []);
});

test("remote delegation and cross-workspace mail draw distinct links only while both endpoints are visible", () => {
  const local = projectedAgent(root);
  const delegate = { ...root, id: "c", name: "Crew", startedBy: root.id };
  const peers = networkNodes(directory({ ...remote, agents: [root, delegate] }));
  const contacts = [{ sender: local.id, recipient: peers[1]!.id, at: 42 }];
  const scene = project([local, ...peers], local, "constellation", [], [], null, { now: 45, contacts });
  assert.deepEqual(scene.edges, [
    { from: peers[0]!.name, to: peers[1]!.name, kind: "spawn" },
    { from: local.name, to: peers[1]!.name, kind: "message" },
  ]);
  const revoked = project([local, peers[0]!], local, "constellation", [], [], null, { now: 45, contacts });
  assert.deepEqual(revoked.edges, []);
});
