import assert from "node:assert/strict";
import { test } from "node:test";
import { Sling } from "../src/ui/nucleus/flight-drag.ts";
import { field, type Body } from "../src/ui/nucleus/orbital.ts";

const frame = field(900, 600, 1, "orbit");
const home = { x: 320, y: 180, radius: 20, z: -0.5, alpha: 1, agent: { id: "one" } } as Body;
function sample(sling: Sling, dt: number, still = false) {
  const b = { ...home };
  sling.apply([b], frame, dt, still);
  return b;
}
function flick() {
  const sling = new Sling();
  sling.begin(home, { x: 315, y: 175 }, 0);
  sling.move({ x: 365, y: 175 }, 40);
  return sling;
}

test("A held satellite keeps its grab point and springs back to the moving orbit after release", () => {
  const sling = flick();
  const drag = sample(sling, 0);
  assert.equal(drag.x, 370);
  assert.equal(drag.y, home.y);
  sling.release(41);
  const thrown = sample(sling, 0.02);
  assert.ok(thrown.x > drag.x);
  for (let i = 0; i < 180; i++) sample(sling, 1 / 60);
  assert.deepEqual(sample(sling, 0), home);
});

test("Sub-frame flicks are frame-rate independent; reduced motion snaps home", () => {
  const fast = flick(),
    slow = flick();
  fast.release(41);
  slow.release(41);
  sample(fast, 0.02);
  assert.ok(Math.abs(sample(fast, 0.02).x - sample(slow, 0.04).x) < 0.001);
  assert.deepEqual(sample(slow, 0.02, true), home);
});
