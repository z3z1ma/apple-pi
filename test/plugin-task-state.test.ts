import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Group } from "../extensions/peers.ts";
import { installTasks, listTaskStateEvents, tasksRoot } from "../extensions/tasks.ts";
import { notifyWaiters, selectEvents } from "../extensions/select.ts";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-task-state-"));
  const tools = new Map<string, any>();
  const member = { name: "main", origin: null, sessionFile: join(dir, "main.jsonl"), mailbox: [] };
  const group = {
    dir,
    cwd: dir,
    closed: false,
    sessionId: "main-session",
    members: new Map([["main", member]]),
    changed: () => notifyWaiters(group),
  } as unknown as Group;
  const pi = {
    registerTool: (tool: any) => tools.set(tool.name, tool),
    registerCommand() {},
    getSettings: () => ({ compaction: { enabled: false }, cacheWarming: "off" }),
  } as unknown as ExtensionAPI;
  const ctx = {
    mode: "rpc",
    cwd: dir,
    sessionManager: { getSessionFile: () => join(dir, "main.jsonl"), getLeafId: () => "entry" },
  } as unknown as ExtensionContext;
  installTasks(pi, () => ({ group, name: "main" }));
  const execute = async (name: string, args: Record<string, unknown>) =>
    (await tools.get(name)!.execute("call", args, undefined, undefined, ctx)).details;
  return {
    create: (title: string) => execute("create_task", { title }),
    state: (options: Record<string, unknown>) => execute("task_state", { task: 1, ...options }),
    wait: (params: Parameters<typeof selectEvents>[2]) => selectEvents(group, group.members.get("main")!, params),
    group,
    file: join(tasksRoot(group), "state.json"),
    dispose: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("native state transactions, snapshots and cursor history are atomic and distinguish null from deletion", async () => {
  const f = fixture();
  try {
    await f.create("State");
    await f.create("Other task");
    const start = await f.state({ snapshot: true });
    assert.deepEqual(start, { cursor: 0, states: [] });
    const wait = f.wait({ any: [{ task_state: { task: 1, prefix: "run", after: 0 } }], timeout_ms: 1000 });
    const first = await f.state({
      transaction: [
        { key: "run", value: 1 },
        { key: "run/a", value: null },
        { key: "running", value: true },
      ],
    });
    assert.equal(first.applied, true);
    assert.deepEqual((await wait).matched, [
      { index: 0, event: { task_state: { task: 1, key: "run", revision: 1, value: 1 } } },
    ]);
    const snapshot = await f.state({ prefix: "run", snapshot: true });
    assert.equal(snapshot.cursor, 3);
    assert.deepEqual(
      snapshot.states.map((s: any) => [s.key, s.value]),
      [
        ["run", 1],
        ["run/a", null],
      ],
    );
    const original = readFileSync(f.file, "utf8");
    const losing = await f.state({
      transaction: [
        { key: "run", value: 2 },
        { key: "run/a", expected: null },
      ],
    });
    assert.equal(losing.applied, false);
    assert.deepEqual(losing.conflicts, ["run/a"]);
    assert.equal(readFileSync(f.file, "utf8"), original);
    await assert.rejects(
      f.state({
        transaction: [
          { key: "run", value: 2 },
          { key: "run", remove: true },
        ],
      }),
      /Duplicate/,
    );
    assert.equal(readFileSync(f.file, "utf8"), original);
    await f.state({
      transaction: [
        { key: "run", expected: 1 },
        { key: "run/a", remove: true, expected: 2 },
        { key: "missing", remove: true },
      ],
    });
    await f.state({ key: "run", value: 1 }); // no-op
    assert.deepEqual(await f.state({ prefix: "run", at: snapshot.cursor }), snapshot);
    assert.deepEqual(await f.state({ key: "run/a" }), { current: null });
    assert.equal((await f.state({ snapshot: true })).cursor, 4);
    await f.state({ task: 2, key: "separate", value: "x" });
    assert.equal((await f.state({ snapshot: true })).cursor, 5);
    const events = listTaskStateEvents(f.group, 1);
    assert.deepEqual(
      events.map((e) => [e.revision, e.value, e.removed]),
      [
        [1, 1, false],
        [2, null, false],
        [3, true, false],
        [4, null, true],
      ],
    );
    assert.equal(events[0]?.updated_session_id, "main-session");
    const replay = await f.wait({ any: [{ task_state: { task: 1, prefix: "run", after: 3 } }] });
    assert.deepEqual(replay.matched, [
      { index: 0, event: { task_state: { task: 1, key: "run/a", revision: 4, absent: true } } },
    ]);
    const level = await f.wait({ any: [{ task_state: { task: 1, key: "run", value: 1 } }] });
    assert.deepEqual(level.matched, [
      { index: 0, event: { task_state: { task: 1, key: "run", revision: 1, value: 1 } } },
    ]);
  } finally {
    f.dispose();
  }
});

test("native state upgrades the old current-only file without reusing or inventing revisions", async () => {
  const f = fixture();
  try {
    await f.create("Legacy state");
    await f.state({ key: "a", value: "old" });
    await f.state({ key: "a", value: "latest" });
    await f.state({ key: "gone", value: true });
    await f.state({ key: "gone", remove: true });
    const legacy = JSON.parse(readFileSync(f.file, "utf8"));
    delete legacy.events;
    writeFileSync(f.file, JSON.stringify(legacy));
    const snapshot = await f.state({ snapshot: true });
    assert.equal(snapshot.cursor, 4);
    assert.deepEqual(
      snapshot.states.map((state: any) => [state.key, state.revision]),
      [["a", 2]],
    );
    assert.deepEqual(
      listTaskStateEvents(f.group, 1).map((event) => event.revision),
      [2],
    );
    await f.state({ key: "gone", value: null, expected: null });
    assert.deepEqual(
      listTaskStateEvents(f.group, 1).map((event) => [event.revision, event.removed]),
      [
        [2, false],
        [5, false],
      ],
    );
    assert.deepEqual(await f.state({ at: snapshot.cursor }), snapshot);
  } finally {
    f.dispose();
  }
});
