import assert from "node:assert/strict";
import { test } from "node:test";
import type { SceneEvent } from "../src/ui/nucleus/model-data.ts";
import { soundtrack } from "../src/ui/nucleus/sound.ts";

function event(kind: SceneEvent["kind"], at: number): SceneEvent {
  return { id: `${kind}:${at}`, at, kind, from: "A", to: "B", label: kind };
}

function synth() {
  const notes: number[] = [];
  let cuts = 0;
  const context = {
    state: "running",
    currentTime: 0,
    createGain: () => ({
      connect: (target: unknown) => target,
      disconnect: () => cuts++,
      gain: {
        setValueAtTime: (value: number) => assert.equal(value, 0),
        linearRampToValueAtTime: (peak: number) => assert.ok(peak > 0 && peak <= 0.025),
        exponentialRampToValueAtTime: (value: number) => assert.ok(value < 0.0001),
      },
    }),
    createOscillator: () => {
      const frequency = { value: 0 };
      return {
        frequency,
        connect: (target: unknown) => target,
        start: () => notes.push(frequency.value),
        stop: (at: number) => assert.ok(at < context.currentTime + 0.55),
      };
    },
  };
  const track = soundtrack(context as unknown as AudioContext);
  function update(now: number, events: SceneEvent[], scope = "orbit:A") {
    context.currentTime = now / 1000;
    track.update(events, scope, now);
    return notes.splice(0);
  }
  return { update, context, silence: track.silence, cuts: () => cuts };
}

test("Nucleus plays short, distinct cues, prioritizing attention and dropping bursts without a queue", () => {
  const { update } = synth();
  update(0, []);
  const message = event("message", 100);
  assert.equal(update(100, [message]).length, 1);
  const burst = event("message", 200);
  assert.deepEqual(update(200, [burst]), []);
  assert.deepEqual(update(800, [message, burst, event("tool", 750), event("wait", 780)]), []);
  const birth = update(900, [event("spawn", 880)]);
  assert.ok(birth[0]! < birth[1]!);
  assert.deepEqual(update(1500, [event("fork", 1480)]), birth);
  assert.deepEqual(update(2100, [event("done", 2050)]), birth.toReversed());
  const ask = update(2700, [event("needs", 2690)]);
  assert.equal(ask.length, 2);
  assert.notDeepEqual(ask, birth);
  assert.deepEqual(update(3300, [event("message", 3300), event("needs", 3200), event("done", 3190)]), ask);
});

test("Nucleus never sounds history on enable, view changes, replay exit or suspended audio recovery", () => {
  const { update, silence, cuts, context } = synth();
  assert.deepEqual(update(200, [event("needs", 190), event("fork", 240)]), []);
  assert.deepEqual(update(300, [event("needs", 190), event("done", 180), event("fork", 240)]), []);
  const message = event("message", 310);
  assert.equal(update(350, [message]).length, 1);
  silence();
  assert.equal(cuts(), 1, "opening replay disconnects even an in-flight phrase");
  assert.deepEqual(update(1000, [event("done", 900)]), []);
  assert.deepEqual(update(1020, [event("done", 900), message]), []);
  assert.deepEqual(update(1200, [event("fork", 1100)], "gravity:A"), []);
  assert.deepEqual(update(1300, [event("needs", 1250)], "gravity:B"), []);
  assert.deepEqual(update(1350, [message]), []);
  context.state = "suspended";
  const held = event("spawn", 1500);
  assert.deepEqual(update(1500, [held]), []);
  context.state = "running";
  assert.deepEqual(update(1700, [held]), []);
  assert.deepEqual(update(5000, [event("needs", 1800)]), []);
  assert.equal(update(5100, [event("message", 5050)]).length, 1);
});
