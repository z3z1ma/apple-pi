import { test } from "node:test";
import assert from "node:assert/strict";
import type { NetworkPeer } from "../src/core/network.ts";
import type { OrbitNode } from "../src/core/network-orbit.ts";
import { sharedScene } from "../src/ui/remote-orbit-model.ts";

function node(name: string): OrbitNode {
  return { id: crypto.randomUUID(), name, state: "running", visibility: "read" };
}

const center = node("Center");
const satellites = Array.from({ length: 16 }, (_, i) => ({
  ...node(`Satellite${i}`),
  rank: 2,
  reason: "Working together" as const,
}));
const system = { center, satellites };
const host: NetworkPeer = {
  id: "box",
  owner: "Ada",
  user: "ada",
  host: "work",
  online: true,
  agents: [center, ...satellites, node("Unrelated")],
};

test("shared Orbit preserves owner IDs, excludes unrelated directory entries, and brings overflow selections into view", () => {
  const first = sharedScene(host, system, null);
  assert.equal(first.focus.id, center.id);
  assert.deepEqual(
    first.all.map((a) => a.id),
    [center, ...satellites].map((a) => a.id),
  );
  const picked = first.groups![0]!.members.at(-1)!;
  assert.ok(!first.agents.includes(picked));
  const next = sharedScene(host, system, picked.id);
  assert.ok(next.agents.some((a) => a.id === picked.id));
  assert.deepEqual(next.ties?.get(picked.id), { rank: 2, reason: "Working together" });
});

test("directory downgrades disable navigation without disturbing active satellites", () => {
  const removed = satellites[0]!;
  const agents = host.agents.map((a) => (a.id === removed.id ? { ...a, visibility: "contact" as const } : a));
  const next = sharedScene({ ...host, agents }, system, removed.id);
  assert.ok(next.agents.some((a) => a.id === removed.id));
  assert.ok(!next.openable.has(removed.id));
  const restricted = { center, satellites: [{ ...removed, visibility: "private" as const }] };
  assert.ok(!sharedScene(host, restricted, null).openable.has(removed.id));
});
