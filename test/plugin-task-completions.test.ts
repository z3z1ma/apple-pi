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
import { installTasks, readTaskCompletions, tasksRoot } from "../extensions/tasks.ts";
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
  const status = (task: number, status: string, data: object = {}) =>
    execute("set_task_status", { task, status, ...data });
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
    await t.execute("create_task", { title: "First task" });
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
    await t.execute("create_task", { title: "Second task" });
    await t.status(2, "closed", { completion: "failure", result: { reason: "blocked" } });
    assert.ok(BigInt(t.history(2).cursor) > BigInt(legacy.cursor), "completion IDs are group-wide");
    await t.status(1, "ready");
    const wait = selectEvents(t.group, t.member as never, {
      all: [
        { any: [{ task_completion: { task: 1, outcome: "success", after: legacy.cursor } }, { timeout_ms: 1000 }] },
        { task_status: { task: 1, status: "closed" } },
      ],
      timeout_ms: 1500,
    });
    await t.status(1, "closed", { completion: "success", result: { count: 2 } });
    const history = t.history(1);
    assert.equal(history.completions.length, 2);
    assert.deepEqual(history.completions[1], legacy.completions[0]);
    assert.deepEqual((await wait).matched?.[0]?.event, {
      any: [{ index: 0, event: { task_completion: history.completions[0] } }],
    });
    assert.deepEqual(history.completions[0]?.result, { count: 2 });
    const passive = await t.execute("task_completions", { task: 1 });
    assert.deepEqual(passive.details, history);
    assert.deepEqual(readTaskCompletions({ ...t.group }, 1), history, "history survives a fresh group generation");
  } finally {
    t.done();
  }
});

test("native task completion predicates are cursor-filtered and invalid lifecycle transitions do not write", async () => {
  const t = fixture();
  try {
    await t.execute("create_task", { title: "Check outcome" });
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
      any: [{ task_completion: { task: 1, outcome: "success", after: first.cursor } }],
      timeout_ms: 10,
    });
    assert.equal(stale.reason, "timeout");
    const exact = await selectEvents(t.group, t.member as never, {
      any: [{ task_completion: { task: 1, completionId: first.cursor } }],
    });
    assert.deepEqual(exact.matched?.[0]?.event, { task_completion: latest.completions[1] });
    assert.throws(
      () =>
        selectEvents(t.group, t.member as never, {
          any: [{ task_completion: { task: 1, completionId: first.cursor, after: "0" } }],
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
    await t.execute("create_task", { title: "Human closure" });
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
