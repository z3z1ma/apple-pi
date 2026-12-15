import assert from "node:assert/strict";
import { test } from "node:test";
import { Gestures, releaseDelay } from "../src/ui/nucleus/core-gestures.ts";

test("Nucleus winds up before release, coalescing bursts without restarting", () => {
  const g = new Gestures();
  g.react("spawn");
  const tuck = g.step(0.21, false, false);
  assert.ok(tuck.stretch < 0 && tuck.squint > 0);
  assert.equal(g.react("spawn"), false);
  const release = g.step(releaseDelay - 0.21, false, false);
  assert.ok(release.stretch > 0 && release.lift > 0);
  assert.equal(g.step(1, false, false).stretch, 0);
});

test("Nucleus welcomes the human, nods to peers and discards interrupted motion", () => {
  const g = new Gestures();
  g.react("human");
  const greeting = g.step(0.44, false, false);
  assert.ok(greeting.smile > 0 && greeting.welcome > 0);
  g.step(1, false, false);
  g.react("message");
  const notice = g.step(0.2, false, false);
  assert.ok(notice.tilt > 0 && notice.nod < 0);
  const nod = g.step(0.18, false, false);
  assert.ok(nod.nod > 0 && nod.welcome === 0);
  g.react("checkpoint");
  g.step(0, false, true);
  const resumed = g.step(0.4, false, false);
  assert.equal(resumed.fold, 0);
  assert.equal(resumed.tilt, 0);
});

test("Nucleus saves its fidgets for idle time and settles when interrupted", () => {
  const g = new Gestures();
  for (let i = 0; i < 500; i++) {
    const busy = g.step(0.05, false, false);
    assert.equal(Math.abs(busy.tilt) + Math.abs(busy.stretch), 0);
  }
  let moved = false;
  for (let i = 0; i < 330 && !moved; i++) {
    const idle = g.step(0.05, true, false);
    moved = Math.abs(idle.tilt) + Math.abs(idle.stretch) > 0.03;
  }
  assert.ok(moved);
  const still = g.step(0, true, true);
  assert.equal(Math.abs(still.tilt) + Math.abs(still.stretch), 0);
});
