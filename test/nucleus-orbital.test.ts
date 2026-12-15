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
