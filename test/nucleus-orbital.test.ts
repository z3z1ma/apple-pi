import assert from "node:assert/strict";
import { test } from "node:test";
import { Formation, field } from "../src/ui/nucleus/orbital.ts";
import type { Agent, Scene, Lens } from "../src/ui/nucleus/model-data.ts";

function roster(count: number): Scene {
  const all = Array.from({ length: count + 1 }, (_, i) => ({ name: `a${i}`, parent: i ? "a0" : null }) as Agent);
  return { focus: all[0]!, agents: all, all, events: [], edges: [] };
}

function sample(width: number, height: number, count: number, lens: Lens) {
  const formation = new Formation(),
    scene = roster(count),
    frame = field(width, height, count, lens);
  for (let t = 0; t < 110; t += 3) {
    const { crew } = formation.frame(scene, lens, frame, t, 0, true);
    assert.equal(crew.length, count);
    assert.equal(new Set(crew.map((b) => `${b.x}:${b.y}`)).size, count);
    for (const b of crew) {
      assert.ok(b.x >= b.radius && b.x + b.radius <= width);
      assert.ok(b.y >= b.radius && b.y + b.radius <= height);
    }
  }
}

test("Orbital projection keeps all seats on stage throughout a revolution", () => {
  for (const [w, h] of [
    [320, 440],
    [960, 580],
    [1100, 220],
  ] as const) {
    for (let n = 0; n <= 12; n++) sample(w, h, n, "orbit");
    sample(w, h, 36, "constellation");
    sample(w, h, 12, "gravity");
  }
});

test("Seats survive activity reordering; a new child travels from its parent and may become the core mid-flight", () => {
  const formation = new Formation(),
    scene = roster(3),
    frame = field(960, 580, 3, "orbit");
  const start = formation.frame(scene, "orbit", frame, 0, 0, true);
  const next = formation.frame({ ...scene, agents: scene.agents.toReversed() }, "orbit", frame, 0, 0, false);
  assert.deepEqual(start, next);
  const added = roster(4);
  formation.frame(added, "orbit", frame, 0, 0, false);
  const launch = formation.poses.get("a4")!;
  assert.equal(launch.x, frame.x);
  assert.equal(launch.y, frame.y);
  assert.equal(launch.alpha, 0);
  formation.frame(added, "orbit", frame, 0, 0.6, false);
  const mid = formation.poses.get("a4")!;
  assert.ok(mid.alpha > 0 && mid.x !== frame.x);
  const center = { ...added, focus: added.agents[4]! };
  const switched = formation.frame(center, "orbit", frame, 0, 0, false);
  assert.deepEqual(switched.focus, mid);
  const settled = formation.frame(center, "gravity", frame, 0, 0, true);
  assert.equal(settled.focus.x, frame.x);
  assert.equal(settled.focus.radius, frame.radius);
});

test("Camera tracks the target on descent, reverses from its current pose and snaps in reduced motion", () => {
  const formation = new Formation(),
    scene = roster(3),
    f = field(960, 580, 3, "orbit");
  scene.focus.depth = 0;
  const child = scene.agents[1]!;
  child.depth = 1;
  const next = { ...scene, focus: child };
  formation.frame(scene, "orbit", f, 0, 0, true);
  const launch = formation.poses.get(child.name)!;
  const mid = formation.frame(next, "orbit", f, 0, 0.48, false);
  assert.ok(mid.focus.radius > launch.radius && mid.focus.radius < f.radius);
  assert.ok(Math.abs(mid.focus.x - (launch.x + f.x) / 2) < 0.01);
  const depth = formation.camera.sky;
  assert.ok(depth > 0);
  const returning = formation.frame(scene, "orbit", f, 0, 0, false);
  assert.deepEqual(
    returning.focus,
    mid.crew.find((b) => b.agent === scene.focus),
  );
  assert.equal(formation.camera.sky, depth);
  formation.frame(scene, "orbit", f, 0, 0.48, false);
  assert.ok(formation.camera.sky < depth);
  const end = formation.frame(scene, "orbit", f, 0, 0, true);
  assert.equal(end.focus.x, f.x);
  assert.equal(formation.camera.sky, 0);
});

test("A fork waits for the core to spring back, then splits and settles", () => {
  const formation = new Formation(),
    scene = roster(1),
    f = field(960, 580, 2, "orbit");
  formation.frame(scene, "orbit", f, 0, 0, true);
  const next = roster(2);
  next.agents[2]!.fork = true;
  formation.frame(next, "orbit", f, 0, 0.26, false);
  const waiting = formation.poses.get("a2")!;
  assert.equal(waiting.alpha, 0);
  assert.equal(waiting.division, undefined);
  formation.frame(next, "orbit", f, 0, 0.48, false);
  const bud = formation.poses.get("a2")!;
  assert.ok(bud.division! > 0 && bud.division! < 1);
  assert.ok(bud.alpha > 0.5);
  formation.frame(next, "orbit", f, 0, 1, false);
  assert.equal(formation.poses.get("a2")!.division, undefined);
});

test("Clusters own separate seats and open into real agents, never synthetic recipients or births", () => {
  const formation = new Formation(),
    scene = roster(3),
    f = field(960, 580, 3, "orbit");
  const members = scene.all.slice(2);
  scene.groups = [{ id: "branch", label: "Group", kind: "branch", anchor: "a0", members, active: 1 }];
  scene.agents = scene.all.slice(0, 2);
  formation.frame(scene, "orbit", f, 0, 0, true);
  const group = formation.groups.get("branch")!;
  assert.equal(formation.poses.size, 2);
  assert.notEqual(group.x, formation.poses.get("a1")!.x);
  formation.frame({ ...scene, agents: scene.all, expanded: "branch" }, "orbit", f, 0, 0, false);
  assert.equal(formation.groups.size, 0);
  for (const a of members) {
    const b = formation.poses.get(a.name)!;
    assert.equal(b.x, group.x);
    assert.equal(b.y, group.y);
    assert.equal(b.division, undefined);
  }
});

test("Orbit moves a newly named wait to the inner ring and keeps it legible", () => {
  const scene = roster(12),
    formation = new Formation(),
    f = field(960, 580, 12, "orbit");
  for (const a of scene.all) a.id = a.name;
  const last = scene.all.at(-1)!;
  last.recession = 1;
  const ties = new Map(scene.all.map((a) => [a.id, { rank: 4, reason: "Message" }]));
  formation.frame({ ...scene, ties }, "orbit", f, 0, 0, true);
  const prior = formation.poses.get(last.name)!;
  ties.set(last.id, { rank: 0, reason: "Named in wait" });
  formation.frame({ ...scene, ties }, "orbit", f, 0, 0, true);
  const next = formation.poses.get(last.name)!;
  const radius = ({ x, y }: { x: number; y: number }) =>
    Math.hypot((x - f.x) / f.planes[0]!.rx, (y - f.y) / f.planes[0]!.ry);
  assert.ok(radius(prior) > 0.8 && radius(next) < 0.8);
  assert.ok(next.alpha > prior.alpha);
});
