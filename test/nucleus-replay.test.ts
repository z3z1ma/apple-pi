import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agent, Scene } from "../src/ui/nucleus/model-data.ts";
import { frames, replayScene, replaySpan } from "../src/ui/nucleus/replay-data.ts";

function fixture(): Scene {
  function agent(name: string, birth: number) {
    return {
      name,
      t: { created_at: new Date(birth).toISOString() },
      needs: 2,
      pulseAt: 42,
      commands: [],
    } as unknown as Agent;
  }
  const focus = agent("Root", 0);
  const agents = [focus, agent("Child", 5000)];
  return {
    focus,
    agents,
    all: agents,
    events: [],
    edges: [
      { from: "Root", to: "Child", kind: "spawn" },
      { from: "Child", to: "Root", kind: "message" },
      { from: "Root", to: "Child", kind: "wait" },
    ],
  };
}

const score = { from: 0, to: 10000, entries: [], runs: [], marks: [] };
const work = { lane: "Root", kind: "work", from: 100, to: 1500, count: 1, words: "" } as const;
test("replay bounds by focus and hour; ignores hidden lanes, waits, and earlier namesakes", () => {
  const scene = fixture();
  assert.deepEqual(replaySpan(scene, 1000), { from: 0, to: 1000 });
  assert.deepEqual(replaySpan(scene, 3601000), { from: 1000, to: 3601000 });
  assert.deepEqual(
    frames(scene, {
      ...score,
      runs: [
        { ...work, lane: "Hidden" },
        { ...work, lane: "Child", to: 6000 },
      ],
      marks: [{ lane: "Root", kind: "wait", at: 200, count: 1, label: "", fact: "" }],
    }),
    [],
  );
});

test("replay shortens quiet gaps, preserves brief commands, and clips open runs at capture", () => {
  const scene = fixture();
  const film = frames(scene, {
    ...score,
    runs: [work, { ...work, kind: "command", to: 200 }, { ...work, lane: "Child", from: 8200, to: JSON.parse("null") }],
    marks: [{ lane: "Child", kind: "fail", at: 9900, count: 1, label: "", fact: "" }],
  });
  assert.deepEqual(
    film.map((f) => f.at),
    [1000, 2000, 3000, 8000, 9000, 10000],
  );
  assert.deepEqual(
    film.map((f) => Array.from(f.activity.values())),
    [["tool"], ["thinking"], [], [], ["thinking"], ["error"]],
  );
  const early = replayScene(scene, film[0]!);
  assert.equal(early.agents.length, 1);
  assert.equal(early.focus.needs, 0);
  assert.equal(early.focus.pulseAt, 0);
  assert.deepEqual(early.edges, []);
  assert.deepEqual(replayScene(scene, film.at(-1)!).edges, [scene.edges[0]]);
  assert.equal(scene.focus.needs, 2);
});

test("very short histories preserve a scrubbable clock and include entries at the window end", () => {
  const film = frames(fixture(), { ...score, to: 300, entries: [{ lane: "Root", at: 300, id: "end", seq: 1 }] });
  assert.deepEqual(
    film.map((frame) => frame.at),
    [270, 300],
  );
  assert.equal(film.at(-1)?.activity.get("Root"), "running");
});

test("a run already underway at the hour boundary is clipped to the window", () => {
  const film = frames(fixture(), {
    ...score,
    from: 1000,
    to: 11000,
    runs: [work, { ...work, kind: "background", from: 100, to: 900 }],
  });
  assert.equal(film[0]?.at, 2000);
  assert.equal(film[0]?.activity.get("Root"), "thinking");
  assert.equal(film[1]?.activity.size, 0);
});
