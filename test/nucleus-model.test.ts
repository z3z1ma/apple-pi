import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultFocus,
  entrySignal,
  project as projectAt,
  recession,
  type Agent,
} from "../src/ui/nucleus/model-data.ts";
import type { Consultation } from "../src/core/consultation.ts";
import type { TaskInfo, TrajectoryInfo } from "../src/browser-contract.ts";

const timestamp = "2026-03-04T10:20:00Z";
const now = Date.parse(timestamp);
function project(
  all: Agent[],
  focus: Agent,
  lens: Parameters<typeof projectAt>[2],
  live: Parameters<typeof projectAt>[3],
  records: Consultation[] = [],
  expanded: string | null = null,
) {
  return projectAt(all, focus, lens, live, records, expanded, { now });
}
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
    ["Child", "Other", "Fork", "Root"],
  );
  assert.deepEqual(scene.edges, [
    { from: "Root", to: "Child", kind: "spawn" },
    { from: "Child", to: "Fork", kind: "wait" },
    { from: "Child", to: "Other", kind: "wait" },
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
  assert.deepEqual(orbit.agents.slice(1, 3), [target, working]);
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

test("Orbit excludes old branches, unrelated requests and busy siblings, even when that leaves the center alone", () => {
  const root = agent("Root"),
    focus = agent("Focus", root.name),
    old = agent("Old", focus.name),
    peer = agent("Peer", root.name, "running");
  peer.needs = 1;
  const all = [root, focus, old, peer, agent("Busy", old.name, "running")];
  const later = now + 3600000;
  const scene = () => projectAt(all, focus, "orbit", [], [], null, { now: later });
  assert.deepEqual(scene().agents, [focus]);
  assert.deepEqual(scene().groups, []);
  assert.deepEqual(project([root, agent("Stranger", null, "running")], root, "orbit", []).agents, [root]);
  old.t.last_completion = { runId: "2", completedAt: new Date(later - 1000).toISOString(), outcome: "success" };
  assert.deepEqual(
    scene().agents.map((a) => a.name),
    ["Focus", "Busy", "Old"],
  );
  assert.deepEqual(projectAt([focus, peer], focus, "orbit", [], [], null, { now: later }).agents, [focus]);
});

test("Nucleus keeps completed delegates until Leave, including across expired mail and nested work", () => {
  const root = agent("Root"),
    child = agent("Child", root.name),
    fork = agent("Fork", child.name);
  child.t.addressed = true;
  fork.fork = true;
  child.t.last_completion = { runId: "1", completedAt: timestamp, outcome: "success" };
  fork.t.last_completion = { runId: "2", completedAt: timestamp, outcome: "suspended" };
  const all = [root, child, fork];
  const context = { now: now + 20 * 60_000, contacts: [{ sender: child.id, recipient: root.id, at: now }] };
  const scene = () => projectAt(all, root, "orbit", [], [], null, context);
  assert.deepEqual(scene().agents, all);
  fork.onLeave = true;
  context.contacts.push({ sender: fork.id, recipient: root.id, at: context.now });
  for (const lens of ["orbit", "gravity", "constellation"] as const) {
    const view = projectAt(all, root, lens, [], [], null, context);
    assert.deepEqual(view.agents, [root, child]);
    assert.ok(view.all.includes(fork), "Leave does not remove the searchable record");
  }
  fork.onLeave = false;
  assert.ok(scene().agents.includes(fork));
});

test("new completions take the remaining Orbit seats ahead of older results", () => {
  const root = agent("Root"),
    active = agent("Active", root.name, "running");
  const done = Array.from({ length: 15 }, (_, i) => {
    const a = agent(`Child${i}`, root.name);
    a.t.last_completion = { runId: String(i), completedAt: new Date(now + i * 1000).toISOString(), outcome: "success" };
    return a;
  });
  const view = projectAt([root, ...done, active], root, "orbit", [], [], null, { now: now + 900_000 });
  assert.deepEqual(view.agents, [root, active, ...done.toReversed().slice(0, 11)]);
  assert.deepEqual(view.groups![0]!.members, done.slice(0, 4).reverse());
});

test("Orbit crosses families for named waits, focused shared work and recent direct mail, not namesakes", () => {
  const focus = agent("Center"),
    reviewer = agent("Reviewer"),
    sender = agent("Sender"),
    waiting = agent("Waiting"),
    other = agent("Other");
  waiting.t.select_wait = { mode: "any", conditions: 2, deadline_ms: null, agents: [focus.name] };
  const all = [focus, other, sender, reviewer, waiting];
  const task = {
    id: 42,
    title: "Release",
    status: "ready",
    participants: [
      { id: focus.id, focused: 0 },
      { id: reviewer.id, focused: 1 },
    ],
  } as TaskInfo;
  const contacts = [
    { sender: sender.id, recipient: focus.id, at: now },
    { sender: "retired-id", recipient: focus.id, at: now },
  ];
  const scene = (at: number) => projectAt(all, focus, "orbit", [], [], null, { now: at, tasks: [task], contacts });
  const current = scene(now);
  assert.deepEqual(current.agents, [focus, waiting, reviewer, sender]);
  assert.equal(current.ties?.get(waiting.id)?.reason, "Wait includes Center");
  assert.match(current.ties!.get(reviewer.id)!.reason, /Release/);
  assert.ok(!current.agents.includes(other));
  assert.equal(scene(now + 450000).ties?.get(sender.id)?.fade, 0.5);
  task.status = "closed";
  assert.deepEqual(scene(now + 600000).agents, [focus, waiting]);
});

test("Orbit keeps the wait visible while inspecting overflow", () => {
  const focus = agent("Root"),
    target = agent("Target");
  const all = [focus, target, ...Array.from({ length: 24 }, (_, i) => agent(`Delegate${i}`, focus.name, "running"))];
  focus.t.select_wait = { mode: "any", conditions: 1, deadline_ms: null, agents: [target.name] };
  const more = project(all, focus, "orbit", []).groups![0]!;
  assert.equal(more.kind, "overflow");
  const open = project(all, focus, "orbit", [], [], more.id);
  assert.equal(open.agents[1], target);
  assert.deepEqual(open.agents.slice(2), more.members.slice(0, 11));
});

test("Recession starts after a grace period, grows smoothly and clears when work resumes", () => {
  const a = agent("Resting");
  const now = Date.parse(timestamp);
  assert.equal(recession(a, now + 15_000), 0);
  assert.equal(recession(a, now + 135_000), 0.5);
  const late = recession(a, now + 3_600_000);
  assert.ok(late > 0.9 && late < 1);
  a.t.state = "running";
  assert.equal(recession(a, now + 3_600_000), 0);
  a.t.state = "idle";
  a.needs = 1;
  assert.equal(recession(a, now + 3_600_000), 0);
});

test("Fork swarms collapse to one group without hiding requests or gravity targets", () => {
  const focus = agent("Root");
  const forks = Array.from({ length: 8 }, (_, i) => ({ ...agent(`Fork${i}`, focus.name, "running"), fork: true }));
  forks[0]!.needs = 1;
  const agents = [focus, ...forks];
  focus.t.select_wait = { mode: "any", conditions: 1, deadline_ms: null, agents: ["Fork1"] };
  const scene = project(agents, focus, "gravity", []);
  assert.deepEqual(
    scene.agents.map((a) => a.name),
    ["Root", "Fork1", "Fork0"],
  );
  assert.equal(scene.groups?.length, 1);
  const group = scene.groups![0]!;
  assert.equal(group.active, 6);
  assert.equal(group.anchor, focus.name);
  const open = project(agents, focus, "gravity", [], [], group.id);
  assert.equal(open.expanded, group.id);
  assert.deepEqual(new Set(open.agents), new Set(agents));
  assert.equal(open.edges.filter((e) => e.kind === "fork").length, 8);
  assert.equal(project([focus], focus, "gravity", [], [], group.id).expanded, null);
});

test("Delegated subtrees fold by leader, with every agent reachable even beyond the group cap", () => {
  const focus = agent("Root");
  const agents = [focus];
  for (let i = 0; i < 8; i++) {
    const lead = agent(`Lead${i}`, focus.name);
    const mid = agent(`Mid${i}`, lead.name);
    agents.push(lead, mid, ...Array.from({ length: 6 }, (_, j) => agent(`Leaf${i}-${j}`, mid.name)));
  }
  const scene = project(agents, focus, "orbit", []);
  const groups = scene.groups!;
  assert.equal(groups.length, 4);
  assert.equal(groups[0]!.anchor, "Lead0");
  assert.equal(groups[0]!.members.length, 7);
  assert.equal(groups.at(-1)!.kind, "overflow");
  const represented = [...scene.agents, ...groups.flatMap((g) => g.members)];
  assert.equal(represented.length, agents.length);
  assert.deepEqual(new Set(represented), new Set(agents));
});

test("Consultation groups use round progress and resolve actual participants by ID, never branch names", () => {
  const focus = agent("Root");
  const participant = agent("Reviewer");
  const all = [focus, agent("Delegate", focus.name), participant, agent("RetiredName")];
  const consultation = {
    id: 9,
    title: "Choose a design",
    requesterId: focus.id,
    phase: "peer_review",
    participants: [
      { id: participant.id, name: "Reviewer" },
      { id: "old-id", name: "RetiredName" },
    ],
    progress: { total: 2, completed: 1, running: 1 },
  } as Consultation;
  const scene = project(all, focus, "orbit", [], [consultation]);
  const group = scene.groups![0]!;
  assert.equal(group.kind, "consultation");
  assert.equal(group.progress, "peer review · 1/2 complete");
  assert.deepEqual(group.members, [participant]);
  assert.ok(!scene.agents.includes(participant));
  const open = project(all, focus, "orbit", [], [consultation], group.id);
  assert.equal(open.agents[1], participant);
  assert.ok(open.agents.every((a) => all.includes(a)));
  const wide = project(all, focus, "constellation", [], [consultation]);
  assert.ok(!wide.agents.includes(participant), "reviewers already in the scene fold into the same cluster");
  participant.needs = 1;
  assert.ok(project(all, focus, "constellation", [], [consultation]).agents.includes(participant));
  consultation.phase = "complete";
  assert.deepEqual(project(all, focus, "orbit", [], [consultation]).groups, []);
});
