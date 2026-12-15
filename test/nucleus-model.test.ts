import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultFocus, entrySignal, project, type Agent } from "../src/ui/nucleus/model-data.ts";
import type { TrajectoryInfo } from "../src/browser-contract.ts";

const timestamp = "2026-03-04T10:20:00Z";
function agent(name: string, parent: string | null = null, state: TrajectoryInfo["state"] = "idle"): Agent {
  const t = { name, id: `id-${name}`, state, created_at: timestamp } as TrajectoryInfo;
  return {
    name,
    id: t.id,
    t,
    status: state,
    activity: state,
    heat: 0,
    parent,
    depth: parent ? 1 : 0,
    fork: false,
    commands: [],
    needs: 0,
    task: null,
    pulseAt: 0,
  };
}

test("Nucleus centers a working family; re-rooting preserves true fork and wait direction", () => {
  const root = agent("Root");
  const child = agent("Child", "Root");
  const fork = agent("Fork", "Child", "running");
  fork.fork = true;
  child.t.select_wait = {
    mode: "any",
    conditions: 2,
    deadline_ms: null,
    armed_at: timestamp,
    agents: ["Fork", "Other"],
  };
  const all = [agent("Other"), root, child, fork];
  assert.equal(defaultFocus([]), undefined);
  assert.equal(defaultFocus(all), root);
  const scene = project(all, child, "orbit", []);
  assert.deepEqual(
    scene.agents.map((a) => a.name),
    ["Child", "Fork", "Root"],
  );
  assert.deepEqual(scene.edges, [
    { from: "Root", to: "Child", kind: "spawn" },
    { from: "Child", to: "Fork", kind: "wait" },
    { from: "Child", to: "Fork", kind: "fork" },
  ]);
  assert.equal(scene.all.length, 4);
  assert.equal(scene.events.filter((e) => e.kind === "wait").length, 1);
});

test("Nucleus bounds crowded lenses but keeps dependencies and active agents in view", () => {
  const root = agent("Root");
  const all = Array.from({ length: 70 }, (_, i) => agent(`Child${i}`, "Root"));
  const working = agent("Active", "Root", "running");
  const target = agent("WaitingOn");
  all.push(root, working, target);
  root.t.select_wait = { mode: "all", conditions: 1, deadline_ms: null, agents: [target.name] };
  const orbit = project(all, root, "orbit", []);
  assert.equal(orbit.agents.length, 13);
  assert.equal(orbit.agents[1], working);
  const gravity = project(all, root, "gravity", []);
  assert.equal(gravity.agents.length, 13);
  assert.equal(gravity.agents[1], target);
  assert.equal(project(all, root, "constellation", []).agents.length, 37);
});

test("Nucleus uses delivery metadata only, distinguishes direction and suppresses suspended completions", () => {
  const a = agent("Ada");
  const b = agent("Bea", "Ada");
  b.t.last_completion = { runId: "7", completedAt: timestamp, outcome: "suspended" };
  const packet = entrySignal({
    type: "entry",
    trajectory: "Bea",
    entry: {
      source: "peer",
      seq: 1,
      stack_version_id: 2,
      entry: {
        type: "custom_message",
        id: "m",
        timestamp,
        parentId: null,
        customType: "peer",
        content: "From: fake",
        display: true,
        details: { sender: "Ada" },
      },
    },
  });
  assert.ok(packet);
  assert.deepEqual(packet, {
    id: "entry:Bea:m",
    at: Date.parse(timestamp),
    kind: "message",
    from: "Ada",
    to: "Bea",
    label: "message",
  });
  const scene = project([a, b], a, "orbit", [packet]);
  assert.equal(scene.events.length, 2);
  assert.deepEqual(scene.edges.at(-1), { kind: "message", from: "Ada", to: "Bea" });
  const repeated = project([a, b], a, "orbit", [packet, { ...packet, id: "another" }]);
  assert.equal(repeated.edges.length, 2, "one arc per message route");
  assert.equal(repeated.events.length, 3, "all individual packets");
  const replacement = agent("Ada");
  replacement.t.created_at = "2026-03-04T10:21:00Z";
  assert.equal(
    project([replacement, b], replacement, "orbit", [packet]).events.length,
    1,
    "new namesake never inherits packets",
  );
  b.t.last_completion.outcome = "failure";
  assert.deepEqual(project([a, b], a, "orbit", []).events.at(-1), {
    kind: "error",
    label: "failure",
    id: "run:id-Bea:7",
    at: Date.parse(timestamp),
    from: "Bea",
    to: "Ada",
  });
});
