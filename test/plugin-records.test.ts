import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import {
  SessionManager,
  type ExtensionAPI,
  type ExtensionContext,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
  installRecords,
  linksPath,
  nativeReference,
  queryRecords,
  type NativeLink,
  type NativeQuery,
} from "../extensions/records.ts";
import { beginRun, recordRunUsage, settleRun } from "../extensions/completions.ts";
import type { Group } from "../extensions/peers.ts";
import { installTasks, taskWorkspace } from "../extensions/tasks.ts";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-records-"));
  const main = SessionManager.create(dir, dir);
  const kit = SessionManager.create(dir, join(dir, "kit"));
  main.appendCustomMessageEntry("apple-pi.message", "From: Kit\nThe parser is ready.", true, {
    id: "mail-1",
    from: "Kit",
  });
  main.appendMessage(
    fauxAssistantMessage(
      fauxToolCall("link", { from: "concept:parser", relation: "documents", to: "file:/w/parser.ts" }),
    ),
  );
  kit.appendMessage({ role: "user", content: "Review the parser.", timestamp: Date.now() });
  const group = {
    closed: false,
    sessionId: main.getSessionId(),
    dir: join(dir, "group"),
    cwd: dir,
    members: new Map(),
    reservations: new Set(),
    spawning: new Set(),
    options: {},
    notifyHuman() {},
    changed() {},
  } as unknown as Group;
  const member = (name: string, origin: string | null, sessionManager: SessionManager) => ({
    name,
    origin,
    session: { sessionManager },
    sessionFile: sessionManager.getSessionFile()!,
    mailbox: [],
    stopped: false,
    stopping: false,
    pump() {},
    idle: () => true,
  });
  group.members.set("main", member("main", null, main) as never);
  group.members.set("kit", member("Kit", "main", kit) as never);
  const tools = new Map<string, ToolDefinition>();
  const pi = {
    getSettings: () => ({ compaction: { enabled: false }, cacheWarming: "off" }),
    registerCommand() {},
    registerTool: (tool: ToolDefinition) => {
      tools.set(tool.name, tool);
    },
  } as unknown as ExtensionAPI;
  installRecords(pi, () => ({ group, name: "main" }));
  installTasks(pi, () => ({ group, name: "main" }));
  const ctx = { mode: "rpc", sessionManager: main } as unknown as ExtensionContext;
  const execute = async (name: string, params: unknown) => {
    const tool = tools.get(name);
    assert.ok(tool, `tool ${name}`);
    const result = await tool.execute("tool-call", params as never, undefined, () => {}, ctx as never);
    return result.content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
  };
  const query = (params: NativeQuery) => queryRecords(group, params);
  const done = () => rmSync(dir, { recursive: true, force: true });
  return { dir, group, main, kit, tools, execute, query, done };
}

test("link records harness-shaped attribution and canonical parsed references in a native JSONL file", async () => {
  const t = fixture();
  try {
    const result = await t.execute("link", {
      from: "trajectory:kit",
      relation: "reviews",
      to: "file:/w/node_modules/@scope/parse.ts@sha256:ab12#L3-L9",
      note: "Parser rewrite",
    });
    assert.equal(result, "Recorded link:1.");
    const lines = readFileSync(linksPath(t.group), "utf8").trim().split("\n");
    assert.equal(lines.length, 1);
    const line = lines[0];
    assert.ok(line);
    const link = JSON.parse(line) as NativeLink;
    assert.equal(link.author, "main");
    assert.equal(link.author_session_id, t.main.getSessionId());
    assert.equal(link.author_ref, `trajectory:main@session:${t.main.getSessionId()}`);
    assert.equal(link.from_session_id, t.kit.getSessionId());
    assert.equal(link.to_session_id, null);
    assert.equal(link.source_entry_id, t.main.getEntries().at(-1)!.id);
    assert.match(link.created_at, /^\d{4}-\d\d-\d\dT/);
    assert.deepEqual(
      {
        from_ref: link.from_ref,
        from_kind: link.from_kind,
        from_key: link.from_key,
        from_agent: link.from_agent,
        to_key: link.to_key,
        to_revision: link.to_revision,
        to_fragment: link.to_fragment,
      },
      {
        from_ref: "trajectory:Kit",
        from_kind: "trajectory",
        from_key: "Kit",
        from_agent: "Kit",
        to_key: "/w/node_modules/@scope/parse.ts",
        to_revision: "sha256:ab12",
        to_fragment: "L3-L9",
      },
    );
    assert.deepEqual(
      t.query({
        source: "links",
        where: { relation: "reviews", from_agent: "Kit" },
        select: ["id", "author", "to_ref"],
      }),
      {
        columns: ["id", "author", "to_ref"],
        rows: [[1, "main", "file:/w/node_modules/@scope/parse.ts@sha256:ab12#L3-L9"]],
      },
    );
  } finally {
    t.done();
  }
});

test("references preserve entry ids, revisions, URLs and human; unknown agents and nonreferences are refused without a write", async () => {
  const t = fixture();
  try {
    assert.deepEqual(nativeReference(" entry:kit/entry-7@sha256:aa#view=1 ", t.group), {
      ref: "entry:Kit/entry-7@sha256:aa#view=1",
      kind: "entry",
      key: "entry-7",
      agent: "Kit",
      session_id: t.kit.getSessionId(),
      revision: "sha256:aa",
      fragment: "view=1",
    });
    assert.equal(nativeReference("HUMAN", t.group).ref, "human");
    assert.equal(nativeReference("https://example.com/a@b#c", t.group).revision, null);
    await assert.rejects(
      t.execute("link", { from: "trajectory:Nobody", relation: "reviews", to: "task:1" }),
      /No agent Nobody/,
    );
    await assert.rejects(t.execute("link", { from: "README.md", relation: "cites", to: "task:1" }), /not a reference/);
    assert.deepEqual(t.query({ source: "links" }).rows, []);
  } finally {
    t.done();
  }
});

test("structured introspection passively projects native entries, delivered messages and trajectories", async () => {
  const t = fixture();
  try {
    const before = statSync(t.main.getSessionFile()!).mtimeMs;
    const [kitEntry] = t.kit.getEntries();
    const [mainEntry] = t.main.getEntries();
    assert.ok(kitEntry && mainEntry);
    assert.deepEqual(
      t.query({ source: "entries", where: { trajectory: "Kit", role: "user" }, select: ["seq", "id", "text"] }).rows,
      [[0, kitEntry.id, "Review the parser."]],
    );
    assert.deepEqual(t.query({ source: "messages", where: { id: "mail-1" } }), {
      columns: ["id", "sender", "recipient", "body", "entry_id", "created_at"],
      rows: [["mail-1", "Kit", "main", "From: Kit\nThe parser is ready.", mainEntry.id, mainEntry.timestamp]],
    });
    assert.deepEqual(
      t.query({ source: "trajectories", select: ["name", "state", "started_by"], order_by: "name" }).rows,
      [
        ["Kit", "idle", "main"],
        ["main", "idle", null],
      ],
    );
    assert.equal(statSync(t.main.getSessionFile()!).mtimeMs, before, "a query changes no native record");
    assert.deepEqual(t.query({ source: "schema", where: { source: "links", column: "author" } }).rows, [
      ["links", "author", "string"],
    ]);
    assert.throws(() => t.query({ source: "entries", where: { sql: "SELECT 1" } }), /No column sql in entries/);
  } finally {
    t.done();
  }
});

test("exact filters, selection, ordering and paging are deterministic and never evaluate text", async () => {
  const t = fixture();
  try {
    for (const [from, relation] of [
      ["concept:a", "cites"],
      ["concept:b", "reviews"],
      ["concept:c", "cites"],
    ] as const) {
      await t.execute("link", { from, relation, to: "task:2" });
    }
    assert.deepEqual(
      t.query({
        source: "links",
        where: { relation: "cites" },
        select: ["id"],
        order_by: "id",
        descending: true,
        offset: 1,
        limit: 1,
      }),
      {
        columns: ["id"],
        rows: [[1]],
      },
    );
    assert.deepEqual(t.query({ source: "links", where: { from_ref: "concept:a" }, select: ["relation"] }).rows, [
      ["cites"],
    ]);
    assert.deepEqual(
      t.query({ source: "links", where: { from_ref: "concept" }, select: ["id"] }).rows,
      [],
      "filters are equality, not text evaluation",
    );
    assert.throws(() => t.query({ source: "links", select: ["missing"] }), /Columns: .*relation/);
  } finally {
    t.done();
  }
});

test("parallel peer calls allocate distinct link ids and retain the caller's attribution", async () => {
  const t = fixture();
  try {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        t.execute("link", { from: `concept:${i}`, relation: "documents", to: "task:2" }),
      ),
    );
    assert.deepEqual(
      results,
      Array.from({ length: 20 }, (_, i) => `Recorded link:${i + 1}.`),
    );
    const links = readFileSync(linksPath(t.group), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as NativeLink);
    assert.deepEqual(
      links.map((link) => link.id),
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    assert.ok(links.every((link) => link.author === "main" && link.source_entry_id === t.main.getEntries().at(-1)!.id));
  } finally {
    t.done();
  }
});

test("a complete malformed native link line is an explicit error; an incomplete final append is not exposed", async () => {
  const t = fixture();
  try {
    await t.execute("link", { from: "concept:a", relation: "cites", to: "task:1" });
    const file = linksPath(t.group);
    const complete = readFileSync(file, "utf8");
    writeFileSync(file, complete + '{"id":2', "utf8");
    assert.equal(t.query({ source: "links" }).rows.length, 1);
    writeFileSync(file, complete + "not-json\n", "utf8");
    assert.throws(() => t.query({ source: "links" }), /malformed JSON at line 2/);
  } finally {
    t.done();
  }
});

test("task introspection is a passive scalar projection of the native task store", async () => {
  const t = fixture();
  try {
    const taskDir = join(t.group.dir, "tasks", "1");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(taskDir, { recursive: true });
    const timestamp = new Date().toISOString();
    writeFileSync(
      join(taskDir, "task.json"),
      JSON.stringify({
        version: 1,
        id: 1,
        title: "Document records",
        dir: taskDir,
        parent_id: null,
        status: "ready",
        created_by: "main",
        created_session_id: t.main.getSessionId(),
        created_at: timestamp,
        source_entry_id: "entry-1",
        source_task_id: null,
        outcome: null,
        updated_at: timestamp,
        participants: [{ name: "main", joined_at: timestamp, left_at: null }],
        status_history: [{ status: "ready", outcome: null, changed_by: "main", changed_at: timestamp }],
      }),
      "utf8",
    );
    assert.deepEqual(
      t.query({
        source: "tasks",
        where: { status: "ready" },
        select: ["id", "title", "created_by", "created_session_id", "participants"],
      }),
      {
        columns: ["id", "title", "created_by", "created_session_id", "participants"],
        rows: [
          [
            1,
            "Document records",
            "main",
            t.main.getSessionId(),
            JSON.stringify([{ name: "main", joined_at: timestamp, left_at: null }]),
          ],
        ],
      },
    );
    assert.deepEqual(t.query({ source: "tasks", select: ["status", "blocked_reason", "blocked_refs"] }).rows, [
      ["ready", null, null],
    ]);
    await t.execute("task_status", { task: 1, status: "blocked", reason: "Waiting", refs: ["concept:review"] });
    assert.deepEqual(t.query({ source: "tasks", select: ["status", "blocked_reason", "blocked_refs"] }).rows, [
      ["blocked", "Waiting", '["concept:review"]'],
    ]);
  } finally {
    t.done();
  }
});

test("record projections reject missing fields and validate query columns before reading files", async () => {
  const t = fixture();
  try {
    await t.execute("link", { from: "concept:a", relation: "cites", to: "task:1" });
    const file = linksPath(t.group);
    // Legacy provenance is normalized, but the original required link fields must be present.
    writeFileSync(file, '{"id":1}\n', "utf8");
    assert.deepEqual(t.query({ source: "links", select: ["id", "author_session_id"] }).rows, [[1, null]]);
    assert.deepEqual(t.query({ source: "links", select: ["note", "from_revision"] }).rows, [[null, null]]);
    assert.throws(() => t.query({ source: "links", select: ["relation"] }), /missing column relation/);
    writeFileSync(file, "not-json\n", "utf8");
    assert.throws(() => t.query({ source: "links", select: ["unknown"] }), /No column unknown/);
  } finally {
    t.done();
  }
});

test("native introspection projects immutable task completions, including legacy closures", async () => {
  const t = fixture();
  try {
    await t.execute("task_create", { title: "Complete repeatedly" });
    await t.execute("task_status", { task: 1, status: "closed", outcome: "Old detail" });
    const first = t.query({ source: "task_completions", where: { task: 1 } });
    assert.equal(first.rows.length, 1);
    assert.equal(first.rows[0]?.[first.columns.indexOf("outcome")], "unspecified");
    await t.execute("task_status", { task: 1, status: "ready" });
    assert.deepEqual(t.query({ source: "task_completions", where: { task: 1 } }), first);
    await t.execute("task_status", {
      task: 1,
      status: "closed",
      outcome: "New detail",
      completion: "success",
      result: { files: 2 },
    });
    const q = t.query({
      source: "task_completions",
      where: { task: 1 },
      select: ["outcome", "result", "detail", "changedBy"],
    });
    assert.deepEqual(q.rows, [
      ["success", '{"files":2}', "New detail", t.main.getSessionId()],
      ["unspecified", "null", "Old detail", t.main.getSessionId()],
    ]);
    assert.deepEqual(t.query({ source: "task_completions", where: { outcome: "failure" } }).rows, []);
    assert.deepEqual(t.query({ source: "schema", where: { source: "task_completions", column: "result" } }).rows, [
      ["task_completions", "result", "json"],
    ]);
  } finally {
    t.done();
  }
});

test("native task workspaces are opt-in cwd conventions, with explicit directory checks", async () => {
  const t = fixture();
  try {
    await t.execute("task_create", { title: "Default workspace" });
    const defaultWorkspace = join(t.group.dir, "tasks", "1", "workspace");
    assert.equal(existsSync(defaultWorkspace), false, "creating task does not create launch cwd");
    assert.equal(taskWorkspace(t.group, 1), defaultWorkspace);
    assert.ok(statSync(defaultWorkspace).isDirectory());
    await t.execute("task_create", { title: "Custom workspace", workspace: "custom" });
    const custom = join(t.dir, "custom");
    assert.throws(() => taskWorkspace(t.group, 2), /not an existing directory/);
    assert.equal(existsSync(custom), false, "explicit cwd is not auto-created");
    mkdirSync(custom);
    assert.equal(taskWorkspace(t.group, 2), custom);
    assert.deepEqual(t.query({ source: "tasks", select: ["id", "workspace"], order_by: "id" }).rows, [
      [1, defaultWorkspace],
      [2, custom],
    ]);
    // Legacy records retain their effective default without a migration write.
    const record = join(t.group.dir, "tasks", "1", "task.json");
    const old = JSON.parse(readFileSync(record, "utf8"));
    delete old.workspace;
    writeFileSync(record, JSON.stringify(old));
    assert.equal(taskWorkspace(t.group, 1), defaultWorkspace);
    assert.equal(JSON.parse(readFileSync(record, "utf8")).workspace, undefined);
  } finally {
    t.done();
  }
});

test("native introspection exposes state events and claim mode without mutating stores", async () => {
  const t = fixture();
  try {
    await t.execute("task_create", { title: "Records" });
    await t.execute("state", { task: 1, key: "a", value: null });
    await t.execute("state", { task: 1, key: "a", remove: true });
    await t.execute("lock", { resource: "build", task: 1, mode: "shared" });
    const stateFile = join(t.group.dir, "tasks", "state.json");
    const claimFile = join(t.group.dir, "tasks", "claims.json");
    const before = [stateFile, claimFile].map((path) => readFileSync(path, "utf8"));
    assert.deepEqual(
      t.query({ source: "task_state_events", select: ["key", "value", "removed"], order_by: "revision" }).rows,
      [
        ["a", "null", false],
        ["a", null, true],
      ],
    );
    assert.deepEqual(t.query({ source: "claims", select: ["resource", "mode", "expires_at"] }).rows, [
      ["build", "shared", null],
    ]);
    assert.deepEqual(
      [stateFile, claimFile].map((path) => readFileSync(path, "utf8")),
      before,
    );
  } finally {
    t.done();
  }
});

test("native introspection projects task-owned runs and observed cumulative usage", async () => {
  const t = fixture();
  try {
    await t.execute("task_create", { title: "Owned run" });
    const owned = beginRun(t.group, "Kit", t.kit.getSessionId(), 1);
    const unrelated = beginRun(t.group, "main", t.main.getSessionId());
    recordRunUsage(t.group, owned, { responses: 2, usd: 0.12, missingCost: 0 });
    settleRun(t.group, owned, { outcome: "success" });
    recordRunUsage(t.group, unrelated, { responses: 9, usd: 1, missingCost: 0 });
    assert.deepEqual(t.query({ source: "task_runs", select: ["task", "runId", "agent", "outcome"] }).rows, [
      [1, owned.runId, "Kit", "success"],
    ]);
    assert.deepEqual(t.query({ source: "task_execution", select: ["task", "state", "runs", "usage"] }).rows, [
      [1, "idle", 1, JSON.stringify({ usd: 0.12, responses: 2, missingCost: 0 })],
    ]);
  } finally {
    t.done();
  }
});
