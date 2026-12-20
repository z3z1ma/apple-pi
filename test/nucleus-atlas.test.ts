import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskInfo } from "../src/browser-contract.ts";
import { project, type Agent } from "../src/ui/nucleus/model-data.ts";
import { field, Formation } from "../src/ui/nucleus/orbital.ts";
import { proximity } from "../src/ui/nucleus/stage-atlas.ts";
import { projectedAgent } from "../src/ui/nucleus/projected-agent.ts";

function agent(name: string, parent: Agent | null = null, host = "") {
  const a = projectedAgent({ name, id: `id-${name}`, state: "running" });
  a.parent = parent?.name ?? null;
  if (host) a.network = { name, host, label: host, address: `${host}/${name}` };
  return a;
}

test("Gravity gives each visible parent its own orbit with truthful cross-family connections", () => {
  const root = agent("Root"),
    a = agent("Delegate", root),
    b = agent("Worker", a),
    c = agent("Reviewer");
  const all = [root, a, b, c];
  c.t.select_wait = { mode: "any", conditions: 1, deadline_ms: null, agents: [b.name] };
  const task = {
    id: 1,
    status: "ready",
    participants: all.map((p) => ({ id: p.id, focused: Number(p === c) })),
  } as TaskInfo;
  const contacts = [
    { sender: a.id, recipient: c.id, at: 1 },
    { sender: b.id, recipient: c.id, at: 0 },
  ];
  const scene = project(all, root, "gravity", [], [], null, { now: 600000, tasks: [task], contacts });
  const hubs = scene.systems!;
  assert.equal(hubs.length, 3);
  assert.deepEqual(hubs.find((s) => s.hub === a.name)?.satellites, [b.name]);
  assert.deepEqual(
    scene.edges.filter((e) => e.kind === "message"),
    [{ from: a.name, to: c.name, kind: "message" }],
  );
  assert.equal(scene.events.filter((e) => e.kind === "message").length, 0);
  assert.equal(scene.edges.filter((e) => e.kind === "task" && e.from === c.name).length, 3);
  assert.ok(scene.edges.some((e) => e.kind === "wait" && e.from === c.name && e.to === b.name));
  assert.ok(scene.edges.some((e) => e.kind === "spawn" && e.from === root.name && e.to === a.name));
  assert.deepEqual(project(all.toReversed(), b, "gravity", []).systems, hubs);
});

test("Constellation reserves seats per machine, joins only known mail endpoints and does not invent activity", () => {
  const local = agent("Local");
  const network = [agent("Remote", null, "east"), agent("Visitor", null, "west")];
  const all = [local, ...Array.from({ length: 1000 }, (_, i) => agent(`Local${i}`)), ...network];
  const contacts = [network[0]!.id, "retired"].map((sender) => ({ sender, recipient: local.id, at: 1 }));
  const scene = project(all, local, "constellation", [], [], null, { contacts, now: 1 });
  assert.equal(scene.agents.length, 37);
  assert.ok(network.every((a) => scene.agents.includes(a)));
  assert.deepEqual(scene.edges, [{ from: "Remote", to: "Local", kind: "message" }]);
  assert.deepEqual(scene.events, []);
  assert.equal(scene.agents.length + scene.groups![0]!.members.length, all.length);
});

function sample(width: number, height: number) {
  const hubs = Array.from({ length: 9 }, (_, i) => agent(`Leader${i}`, null, i < 3 ? "" : "remote"));
  const all = [...hubs];
  for (const hub of hubs) for (let j = 0; j < 3; j++) all.push(agent(`${hub.name}-${j}`, hub, hub.network?.host));
  const scene = project(all, all[1]!, "constellation", []);
  const map = new Formation(),
    f = field(width, height, all.length - 1, "constellation");
  for (let clock = 0; clock < 70; clock += 3) {
    map.frame(scene, "constellation", f, clock, 0, true);
    assert.equal(map.tracks.length, 9);
    assert.equal(map.poses.size, all.length);
    const seats = [...map.poses.values()];
    for (const a of seats) {
      assert.ok(a.x >= a.radius && a.x + a.radius <= width && a.y >= a.radius && a.y + a.radius <= height);
      assert.ok(seats.every((b) => a === b || Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius));
    }
  }
  const guides = proximity(map.tracks);
  assert.equal(guides.length, 8);
  assert.equal(new Set(guides.flat()).size, 9);
  assert.ok(guides.some(([a, b]) => a.host !== b.host));
}
test("Orbital cells stay disjoint through a revolution on mobile, desktop and short stages", () => {
  sample(320, 440);
  sample(960, 580);
  sample(1100, 220);
});
