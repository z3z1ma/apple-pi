import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  SessionManager,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionCommandContext,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { Group } from "../extensions/peers.ts";
import {
  installTasks,
  readTask,
  readTaskCompletions,
  reconcileClosedAssignments,
  tasksRoot,
} from "../extensions/tasks.ts";
import { notifyWaiters, selectEvents } from "../extensions/select.ts";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-task-outcomes-"));
  const sessionManager = SessionManager.create(dir, dir);
  const group = {
    closed: false,
    sessionId: sessionManager.getSessionId(),
    dir,
    cwd: dir,
    members: new Map(),
    reservations: new Set(),
    spawning: new Set(),
    options: {},
    notifyHuman() {},
    changed() {
      notifyWaiters(group);
    },
  } satisfies Group;
  const member = {
    name: "main",
    origin: null,
    stopped: false,
    stopping: false,
    mailbox: [],
    sessionFile: sessionManager.getSessionFile()!,
    idle: () => false,
    pump() {},
  };
  group.members.set("main", member);
  const tools = new Map<string, ToolDefinition>();
  const commands = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
  const notices: string[] = [];
  const confirmations: string[] = [];
  const pi = {
    getSettings: () => ({ compaction: { enabled: false }, cacheWarming: "off" }),
    registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
    registerCommand: (name: string, command: Parameters<ExtensionAPI["registerCommand"]>[1]) =>
      commands.set(name, command),
  } as unknown as ExtensionAPI;
  const ctx = {
    mode: "rpc",
    sessionManager,
    hasUI: true,
    ui: {
      notify: (message: string) => notices.push(message),
      confirm: async (_title: string, message: string) => {
        confirmations.push(message);
        return true;
      },
    },
  } as unknown as ExtensionContext;
  installTasks(pi, () => ({ group, name: "main" }));
  const execute = async (name: string, params: object) => {
    const tool = tools.get(name);
    assert.ok(tool);
    return tool.execute("call", params as never, undefined, () => {}, ctx as never);
  };
  const status = (task: number, status: string, data: object = {}) => execute("task_status", { task, status, ...data });
  const command = (name: string, args: string) => {
    const registered = commands.get(name);
    assert.ok(registered);
    return registered.handler(args, ctx as ExtensionCommandContext);
  };
  const history = (id: number) => readTaskCompletions(group, id);
  const done = () => rmSync(dir, { recursive: true, force: true });
  return { group, member, status, execute, history, done, command, notices, confirmations };
}

test("native task completion records survive reopen and distinguish old legacy closes from explicit outcomes", async () => {
  const t = fixture();
  try {
    await t.execute("task_create", { title: "First task" });
    await t.status(1, "closed", { outcome: "Old summary" });
    const file = join(tasksRoot(t.group), "1", "task.json");
    // Simulate a legacy file created before structured completions existed.
    const old = JSON.parse(readFileSync(file, "utf8"));
    delete old.status_history[0].completion;
    writeFileSync(file, JSON.stringify(old));
    const legacy = t.history(1);
    assert.equal(legacy.completions[0]?.outcome, "unspecified");
    assert.equal(legacy.completions[0]?.detail, "Old summary");
    assert.equal(legacy.completions[0]?.changedBy, t.group.sessionId);
    await t.execute("task_create", { title: "Second task" });
    await t.status(2, "closed", { completion: "failure", result: { reason: "blocked" } });
    assert.ok(BigInt(t.history(2).cursor) > BigInt(legacy.cursor), "completion IDs are group-wide");
    await t.status(1, "ready");
    const wait = selectEvents(t.group, t.member as never, {
      all: [
        { any: [{ task_result: { task: 1, outcome: "success", after: legacy.cursor } }, { timeout_ms: 1000 }] },
        { task_status: { task: 1, status: "closed" } },
      ],
      timeout_ms: 1500,
    });
    await t.status(1, "closed", { completion: "success", result: { count: 2 } });
    const history = t.history(1);
    assert.equal(history.completions.length, 2);
    assert.deepEqual(history.completions[1], legacy.completions[0]);
    assert.deepEqual((await wait).matched?.[0]?.event, {
      any: [{ index: 0, event: { task_result: history.completions[0] } }],
    });
    assert.deepEqual(history.completions[0]?.result, { count: 2 });
    const passive = await t.execute("task_results", { task: 1 });
    assert.deepEqual(passive.details, history);
    assert.deepEqual(readTaskCompletions({ ...t.group }, 1), history, "history survives a fresh group generation");
  } finally {
    t.done();
  }
});

test("native task completion predicates are cursor-filtered and invalid lifecycle transitions do not write", async () => {
  const t = fixture();
  try {
    await t.execute("task_create", { title: "Check outcome" });
    const file = join(tasksRoot(t.group), "1", "task.json");
    const initial = readFileSync(file, "utf8");
    await assert.rejects(t.status(1, "ready", { completion: "success" }), /only when closing/);
    await assert.rejects(t.status(1, "closed", { result: 42 }), /needs an outcome/);
    assert.equal(readFileSync(file, "utf8"), initial);
    await t.status(1, "closed", { completion: "success" });
    const first = t.history(1);
    await t.status(1, "draft");
    await t.status(1, "closed", { completion: "cancelled" });
    const latest = t.history(1);
    const stale = await selectEvents(t.group, t.member as never, {
      any: [{ task_result: { task: 1, outcome: "success", after: first.cursor } }],
      timeout_ms: 10,
    });
    assert.equal(stale.reason, "timeout");
    const exact = await selectEvents(t.group, t.member as never, {
      any: [{ task_result: { task: 1, completionId: first.cursor } }],
    });
    assert.deepEqual(exact.matched?.[0]?.event, { task_result: latest.completions[1] });
    assert.throws(
      () =>
        selectEvents(t.group, t.member as never, {
          any: [{ task_result: { task: 1, completionId: first.cursor, after: "0" } }],
        }),
      /completionId or after/,
    );
  } finally {
    t.done();
  }
});

test("native human task closure can declare an outcome without pretending a legacy summary proves success", async () => {
  const t = fixture();
  try {
    await t.execute("task_create", { title: "Human closure" });
    await t.command("ap-task-status", "1 closed --failure");
    assert.match(t.confirmations[0]!, /Completion: failure/);
    assert.match(t.notices.at(-1)!, /Completion: failure/);
    assert.equal(t.history(1).completions[0]?.outcome, "failure");
    assert.equal(t.history(1).completions[0]?.changedBy, null);
    assert.equal(t.history(1).completions[0]?.detail, null);
    await t.command("ap-task-status", "1 ready");
    await t.command("ap-task-status", "1 closed Verified by inspection");
    assert.equal(t.history(1).completions[0]?.outcome, "unspecified");
    assert.equal(t.history(1).completions[0]?.detail, "Verified by inspection");
  } finally {
    t.done();
  }
});

test("native blocked task transitions retain history without producing completions", async () => {
  const t = fixture();
  try {
    await t.execute("task_create", { title: "Dependent work" });
    const file = join(tasksRoot(t.group), "1", "task.json");
    const legacy = JSON.parse(readFileSync(file, "utf8"));
    delete legacy.blocked_reason;
    delete legacy.blocked_refs;
    writeFileSync(file, JSON.stringify(legacy));
    const initial = readFileSync(file, "utf8");
    await assert.rejects(t.status(1, "blocked"), /nonblank reason/);
    await assert.rejects(t.status(1, "blocked", { reason: "  " }), /nonblank reason/);
    await assert.rejects(t.status(1, "ready", { reason: "waiting" }), /only when blocking/);
    await assert.rejects(t.status(1, "blocked", { reason: "waiting", refs: [1] }), /array of strings/);
    await assert.rejects(t.status(1, "blocked", { reason: "waiting", result: null }), /only when closing/);
    assert.equal(readFileSync(file, "utf8"), initial);
    const wait = selectEvents(t.group, t.member as never, {
      any: [{ task_status: { task: 1, status: "blocked" } }],
      timeout_ms: 1000,
    });
    await t.status(1, "blocked", { reason: "  Waiting for review  ", refs: ["task:2"] });
    assert.deepEqual((await wait).matched?.[0]?.event, { task_status: { task: 1, status: "blocked" } });
    const blocked = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(blocked.blocked_reason, "Waiting for review");
    assert.deepEqual(blocked.blocked_refs, ["task:2"]);
    assert.equal(blocked.status_history[0].changed_session_id, t.group.sessionId);
    await assert.rejects(t.status(1, "blocked", { reason: "Waiting for review", refs: ["task:2"] }), /already blocked/);
    await assert.rejects(t.execute("task_join", { task: 1, pickup: true }), /not ready/);
    await t.execute("task_join", { task: 1 });
    await t.command("ap-task-status", "1 blocked Waiting for approval");
    assert.match(t.notices.at(-1)!, /Waiting for approval/);
    await t.command("ap-task", "1");
    assert.match(t.notices.at(-1)!, /Waiting for approval/);
    await t.status(1, "ready");
    const ready = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(ready.blocked_reason, null);
    assert.equal(ready.blocked_refs, null);
    assert.deepEqual(ready.status_history[0], blocked.status_history[0]);
    assert.equal(ready.status_history[1].blocked_reason, "Waiting for approval");
    assert.equal(ready.participants.length, 1);
    assert.equal(t.history(1).cursor, "0");
    await t.status(1, "closed", { completion: "success" });
    const history = t.history(1);
    await t.status(1, "blocked", { reason: "Reopened" });
    assert.deepEqual(t.history(1), history);
  } finally {
    t.done();
  }
});

test("native startup and reopen repair legacy closed assignments without new completion records", async () => {
  const t = fixture();
  try {
    await t.execute("task_create", { title: "Legacy assignment" });
    await t.execute("task_join", { task: 1 });
    const file = join(tasksRoot(t.group), "1", "task.json");
    const focusFile = join(tasksRoot(t.group), "focus.json");
    const staleFocus = readFileSync(focusFile, "utf8");
    await t.status(1, "closed", { outcome: "Historical closure" });
    const closed = JSON.parse(readFileSync(file, "utf8"));
    closed.participants[0].left_at = null;
    writeFileSync(file, JSON.stringify(closed));
    writeFileSync(focusFile, staleFocus);
    const history = t.history(1);
    reconcileClosedAssignments(t.group);
    const repaired = readTask(t.group, 1);
    assert.equal(repaired.participants[0]?.left_at, closed.status_history[0].changed_at);
    assert.deepEqual(repaired.focus, []);
    assert.deepEqual(t.history(1), history);
    const repairedFile = readFileSync(file, "utf8");
    reconcileClosedAssignments(t.group);
    assert.equal(readFileSync(file, "utf8"), repairedFile, "startup reconciliation is idempotent");
    writeFileSync(file, JSON.stringify(closed));
    writeFileSync(focusFile, staleFocus);
    await t.status(1, "ready");
    const reopened = readTask(t.group, 1);
    assert.equal(reopened.status, "ready");
    assert.equal(reopened.participants[0]?.left_at, closed.status_history[0].changed_at);
    assert.deepEqual(reopened.focus, []);
    assert.deepEqual(t.history(1), history);
  } finally {
    t.done();
  }
});
