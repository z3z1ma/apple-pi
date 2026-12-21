import { inactiveBatch } from "../src/core/inactive-retirement.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostState, OpenChoice, TrajectoryInfo } from "../src/ui/api.ts";
import {
  archiveCandidates,
  holdArchive,
  manualArchiveBlockReason,
  manualArchiveBlockReasons,
  markedDone,
} from "../src/ui/archive-policy.ts";

const now = Date.parse("2026-01-15T12:00:00Z");
const hour = 3600000;
const ago = (ms: number) => new Date(now - ms).toISOString();
function agent(name: string, age: number, extra: Partial<TrajectoryInfo> = {}): TrajectoryInfo {
  return {
    id: name,
    name,
    purpose: null,
    started_by: "Root",
    parent: null,
    parent_seq: null,
    inference: null,
    last_text: "done",
    last_entry_at: ago(age),
    last_seq: 4,
    created_at: ago(10 * 24 * hour),
    state: "idle",
    pending: 0,
    written: 4,
    addressed: false,
    model: null,
    effort: null,
    cwd: "/",
    cost: 0,
    budgets: [],
    deadline: null,
    idle_wake_ms: null,
    idle_since: null,
    idle_last_wake_at: null,
    interrupted: false,
    held: false,
    ...extra,
  };
}
function state(trajectories: TrajectoryInfo[], extra: Partial<HostState> = {}): HostState {
  return {
    host: {
      id: "host",
      hostname: "host",
      pid: 1,
      state_dir: "/",
      started_at: ago(10 * 24 * hour),
    },
    cwd: "/",
    model: "model",
    trajectories,
    requests: [],
    attention: [],
    bash: { total: 1, reserved: 0 } as HostState["bash"],
    commands: [],
    tasks: [],
    views: [],
    terminals: [],
    extensions: [],
    ...extra,
  };
}
const candidates = (
  s: HostState,
  unread = new Map<string, number>(),
  pins = new Set<string>(),
  marked = {},
  choices: OpenChoice[] = [],
) => archiveCandidates(s, unread, pins, marked, choices, now);

test("automatic archive uses inclusive inactivity thresholds independent of quiet", () => {
  const s = state([
    agent("delegated", hour),
    agent("recent", hour - 1),
    agent("root", 4 * hour, { started_by: null }),
    agent("root-recent", 4 * hour - 1, { started_by: null }),
    agent("addressed", 8 * hour, { addressed: true }),
    agent("addressed-recent", 8 * hour - 1, { addressed: true }),
    agent("human-fork", hour, { started_by: null, parent: "Root" }),
    agent("empty", 9 * 24 * hour, { last_entry_at: null }),
    agent("new-fork", 9 * 24 * hour, { created_at: ago(hour - 1) }),
    agent("invalid-time", hour, { last_entry_at: "bad" }),
  ]);
  const unread = new Map([
    ["delegated", 4],
    ["addressed", 4],
    ["addressed-recent", 4],
  ]);
  assert.deepEqual([...candidates(s, unread)], ["delegated", "root", "addressed", "empty"]);
  assert.equal(unread.get("delegated"), 4, "archive does not mark read");
});

test("automatic archive protects pins, explicit restore, pending/running/interrupted/failed agents and live resources", () => {
  const old = 9 * 24 * hour;
  const s = state(
    [
      ...["pin", "restored", "request", "command", "opener", "controller", "return", "choice", "free"].map((n) =>
        agent(n, old),
      ),
      agent("pending", old, { pending: 1 }),
      agent("running", old, { state: "running" }),
      agent("interrupted", old, { interrupted: true }),
      agent("held", old, { held: true }),
      agent("held-queued", old, { held: true, pending: 3 }),
      agent("held-running", old, { held: true, state: "running" }),
      agent("declared-failure", old, {
        last_completion: {
          runId: "1",
          outcome: "failure",
          completedAt: ago(old),
        },
      }),
      agent("cancelled", old, {
        last_completion: {
          runId: "2",
          outcome: "cancelled",
          completedAt: ago(old),
        },
      }),
      agent("declared-interrupted", old, {
        last_completion: {
          runId: "3",
          outcome: "interrupted",
          completedAt: ago(old),
        },
      }),
      agent("failure", old, {
        inference: {
          id: 1,
          leaf_entry_id: null,
          model: "",
          effort: "",
          readings: "",
          stop_reason: "error",
          error: "failed",
          created_at: ago(old),
        },
      }),
    ],
    {
      requests: [
        {
          id: 1,
          sender: "request",
          task_id: null,
          body: "?",
          refs: null,
          created_at: ago(old),
        },
      ],
      commands: [
        {
          id: 1,
          trajectory: "command",
          command: "",
          background: 1,
          steer_lines: 0,
          load: 1,
          state: "queued",
          pgid: null,
          queued_at: ago(old),
          started_at: null,
        },
      ],
      terminals: [
        {
          id: "term",
          host: "host",
          host_id: "host",
          cwd: "/",
          opened_by: "opener",
          opened_at: ago(old),
          controller: "controller",
          returns_to: { name: "return", since: ago(old) },
          private: false,
          foreground: "",
          command_line: "",
          load: 1,
          cols: 80,
          rows: 24,
        },
      ],
    },
  );
  const choice: OpenChoice = {
    task: null,
    agent: "choice",
    title: null,
    name: "question",
    path: "question.json",
    revision: "",
    text: null,
    questions: ["?"],
    created_at: ago(old),
  };
  const pins = new Set(["pin"]);
  assert.deepEqual([...candidates(s, new Map(), pins, { restored: null }, [choice])], ["free"]);
  const reasons = manualArchiveBlockReasons(s, pins, [choice]);
  for (const t of s.trajectories) {
    assert.equal(reasons.get(t.name), manualArchiveBlockReason(s, t, pins, [choice]));
    const allowed = [
      "free",
      "interrupted",
      "held",
      "held-queued",
      "declared-failure",
      "cancelled",
      "declared-interrupted",
      "failure",
      "restored",
    ].includes(t.name);
    assert.equal(manualArchiveBlockReason(s, t, pins, [choice]) === undefined, allowed, t.name);
  }
  const resourceNames = ["pin", "request", "command", "opener", "controller", "return", "choice"];
  const heldResources = state(
    s.trajectories.filter((t) => resourceNames.includes(t.name)).map((t) => ({ ...t, held: true, pending: 1 })),
    { requests: s.requests, commands: s.commands, terminals: s.terminals },
  );
  for (const t of heldResources.trajectories) assert.ok(manualArchiveBlockReason(heldResources, t, pins, [choice]));
  const marks = Object.fromEntries(s.trajectories.map((t) => [t.name, t.last_seq]));
  assert.deepEqual(
    [...markedDone(s, pins, { ...marks, restored: null }, [choice])],
    ["free", "interrupted", "held", "held-queued", "declared-failure", "cancelled", "declared-interrupted", "failure"],
  );
  assert.deepEqual(
    [...markedDone(s, pins, { ...marks, restored: null, free: 3 }, [choice])],
    ["interrupted", "held", "held-queued", "declared-failure", "cancelled", "declared-interrupted", "failure"],
  );
});

test("auto archive refreshes on clock or navigation and restores on new record activity even if its timestamp looks old", () => {
  const before = state([agent("old", hour), agent("soon", hour - 1)]);
  const snapshot = holdArchive(before, candidates(before));
  const after = state([agent("old", hour, { last_seq: 5 }), agent("soon", hour)]);
  assert.deepEqual([...holdArchive(after, candidates(after), snapshot)], []);
  assert.deepEqual([...holdArchive(after, candidates(after)).keys()], ["old", "soon"]);
  const protectedState = state([agent("old", hour, { pending: 1 })]);
  assert.deepEqual([...holdArchive(protectedState, candidates(protectedState), snapshot)], []);
});

test("manual archive of a held idle agent with queued messages restores on resumption or new entries", () => {
  const held = agent("held", hour, { held: true, pending: 2 });
  const marks = { held: 4 };
  const s = state([held]);
  assert.deepEqual([...markedDone(s, new Set(), marks, [])], ["held"]);
  for (const extra of [{ held: false }, { last_seq: 5 }, { state: "running" as const }]) {
    assert.deepEqual([...markedDone(state([{ ...held, ...extra }]), new Set(), marks, [])], []);
  }
  assert.deepEqual([...candidates(s)], []);
});

test("manual archive and restore marks belong to the agent id, not a reusable name", () => {
  const t = agent("reused", hour, { id: "new-id" });
  const s = state([t]);
  assert.deepEqual([...markedDone(s, new Set(), { reused: 9 }, [])], []);
  assert.deepEqual([...markedDone(s, new Set(), { "new-id": 4 }, [])], ["reused"]);
  assert.deepEqual([...candidates(s, new Map(), new Set(), { reused: null })], ["reused"]);
  assert.deepEqual([...candidates(s, new Map(), new Set(), { "new-id": null })], []);
});

test("inactive retirement requires a full eligible branch and protects newer work and other viewers' questions", () => {
  const s = state(
    [
      agent("Root", hour, { started_by: null }),
      agent("Parent", hour),
      agent("Fresh", hour, { started_by: "Parent", idle_since: ago(hour - 1) }),
      agent("Sibling", hour),
      agent("DetachParent", hour),
      agent("Detach", hour - 1, { started_by: "DetachParent", detached: true }),
      agent("Restored", hour),
      agent("Held", hour, { held: true }),
      agent("Queued", hour, { held: true, pending: 1 }),
      agent("Interrupted", hour, { interrupted: true }),
      agent("Waiting", hour, { select_wait: { mode: "any", conditions: 1, deadline_ms: null } }),
      agent("Pinned", hour, { pinned: true }),
      agent("Wake", hour, { idle_wake_ms: 60000 }),
      agent("NewFork", hour, { created_at: ago(hour - 1) }),
      agent("Invalid", hour, { last_entry_at: "bad" }),
      agent("Ask", hour),
      agent("Choice", hour),
      agent("Empty", hour, { last_entry_at: null }),
    ],
    { requests: [{ sender: "Ask", responder_person_id: "other" }] as HostState["requests"] },
  );
  const included = new Set(s.trajectories.map((t) => t.id));
  included.delete("Restored");
  const eligible = (hours: number) =>
    inactiveBatch(s, included, hours, now, { choices: [{ agent: "Choice", task: null }] }).eligible.map((t) => t.name);
  assert.deepEqual(eligible(1), [
    "Sibling",
    "DetachParent",
    "Held",
    "Queued",
    "Interrupted",
    "Waiting",
    "Wake",
    "Empty",
  ]);
  for (const hours of [0, -1, 0.5, Infinity, NaN, 87601]) assert.deepEqual(eligible(hours), []);
});

test("cleanup explains one exclusion per Leave agent and preserves the old automatic scope", () => {
  const s = state([
    agent("Root", hour, { started_by: null }),
    agent("Stopped", hour, { held: true }),
    agent("Queued", hour, { pending: 1 }),
    agent("Interrupted", hour, { interrupted: true }),
    agent("Outside", hour),
    agent("Snoozed", hour),
  ]);
  const included = new Set(["Root", "Stopped", "Queued", "Interrupted", "Snoozed"]);
  const snoozed = new Map([["Snoozed", now + hour]]);
  const result = inactiveBatch(s, included, 1, now, { snoozed });
  assert.deepEqual(
    result.eligible.map((t) => t.name),
    ["Stopped", "Interrupted"],
  );
  assert.deepEqual(
    [...result.skipped],
    [
      ["Ineligible descendant", ["Root"]],
      ["Waking message pending", ["Queued"]],
      ["Snoozed", ["Snoozed"]],
    ],
  );
  assert.deepEqual(inactiveBatch(s, included, 1, now, { snoozed, legacy: true }).eligible, []);
});
