import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, constants } from "node:sqlite";
import { test } from "node:test";
import { armSelect, resolveSelect, selectParameters } from "../src/select.ts";
import { openReader, openStore, recordSchemaVersions, Refusal, restoreDatabase } from "../src/store.ts";

test("the runtime reads live and closed WAL databases through read-only SQLite connections", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-sqlite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  const store = openStore(path);
  try {
    const reader = openReader(path);
    try {
      assert.deepEqual(reader.query("SELECT ? AS answer, ? AS answer", [42, null]), {
        columns: ["answer", "answer"],
        rows: [[42, null]],
      });
      assert.ok(reader.query("PRAGMA table_info(tasks)").rows.length > 0);
    } finally {
      reader.close();
    }
  } finally {
    store.close();
  }
  const reader = openReader(path);
  try {
    assert.deepEqual(reader.query("SELECT count(*) AS total FROM tasks"), { columns: ["total"], rows: [[0]] });
  } finally {
    reader.close();
  }
});

test("SQLite supports authorizer installation, denial and removal", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE items(value); INSERT INTO items VALUES (42)");
    db.setAuthorizer((action) => (action === constants.SQLITE_READ ? constants.SQLITE_DENY : constants.SQLITE_OK));
    assert.throws(() => db.prepare("SELECT value FROM items"), /authorized|prohibited|denied/);
    db.setAuthorizer(null);
    assert.equal(db.prepare("SELECT value FROM items").get()?.value, 42);
  } finally {
    db.close();
  }
});

// The fixtures contain record and derived DDL from the actual historical commits, not a
// current database with a different version number. The intermediate supported ID has
// the oldest shape plus the two nullable attachment columns, before budgets existed.
const versions = [
  -784036270, -726817921, -496260161, 915295238, -1683831077, -1069975186, -1501401728, 314032386, 694417728,
  -590142963, -282950918,
];

const budgetVersions = [
  -496260161, 915295238, -1683831077, -1069975186, -1501401728, 314032386, 694417728, -590142963, -282950918,
];

function legacyDatabase(path: string, version: number) {
  const db = new DatabaseSync(path);
  const fixture =
    (
      {
        [314032386]: "before-predicate-names",
        [694417728]: "before-attachments",
        [-590142963]: "before-attentiveness",
        [-282950918]: "before-blocked-status",
        [-1501401728]: "before-task-substrate",
        [-1069975186]: "before-run-completions",
        [-1683831077]: "before-task-coordination",
        [915295238]: "before-retained-readings",
        [-496260161]: "before-observations-and-deadlines",
      } as Record<number, string>
    )[version] ?? "before-message-refs";
  db.exec(readFileSync(join(import.meta.dirname, "fixtures", "schema", `${fixture}.sql`), "utf8"));
  if (version === -726817921) {
    db.exec(`ALTER TABLE messages ADD COLUMN refs TEXT; ALTER TABLE script_calls ADD COLUMN result_json TEXT;
      PRAGMA user_version = -726817921;`);
  }
  db.exec(`INSERT INTO hosts(id, hostname, pid, state_dir, started_at) VALUES ('h','source',1,'/old/state','2026-01-01');
    INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('a','Mira','/old/work','2026-01-01');
    INSERT INTO stack_versions(id,trajectory_id,base_seq,messages,origin,created_at) VALUES (1,'a',-1,'[]','start','2026-01-01');
    INSERT INTO entries(trajectory_id,seq,id,type,role,source,entry,stack_version_id) VALUES
      ('a',0,'e','message','assistant','self','{"timestamp":"2026-01-01","message":{"content":[{"type":"text","text":"historical witness"}],"usage":{"input":5,"output":2,"cost":{"total":0.1}}}}',1);
    INSERT INTO messages(kind,body,created_at) VALUES ('message','old body','2026-01-01');
    INSERT INTO script_calls(name,arguments,result,seq,created_at) VALUES ('link','{}','Recorded link:1.',-1,'2026-01-01');
    INSERT INTO tasks(id,title,dir,status,created_at) VALUES (1,'old task','/old/task','draft','2026-01-01');
    INSERT INTO checkpoints(id,host_id,dir,cwd,dependencies,created_at) VALUES ('cut','h','/old/cut','/old/work','[]','2026-01-01');
    INSERT INTO lineage VALUES ('a','a',NULL);
    INSERT INTO entry_usage VALUES ('a',0,5,2,NULL,NULL,0.1);
    INSERT INTO usage_totals VALUES ('a',1,5,2,0,0,0.1);
    INSERT INTO entry_times VALUES ('a',0,'2026-01-01','assistant');
    INSERT INTO entry_text(rowid,text) SELECT rowid,'historical witness' FROM entries;`);
  db.exec(`INSERT INTO task_status(id,task_id,status,outcome,changed_by,created_at) VALUES
    (1,1,'closed','legacy close','a','2026-01-02'), (2,1,'draft',NULL,'a','2026-01-03');`);
  if ([-1069975186, -1501401728, 314032386, 694417728, -590142963, -282950918].includes(version))
    db.exec(`INSERT INTO claims(id,resource,task_id,owner_id,acquired_at) VALUES (1,'legacy-active',1,'a','2026-01-01');
      INSERT INTO claims(id,resource,task_id,owner_id,acquired_at,released_at,released_by,release_reason)
        VALUES (2,'legacy-released',1,'a','2026-01-01','2026-01-02','a','explicit');`);
  if (version !== -784036270)
    db.exec(`UPDATE messages SET refs='["task:1"]'; UPDATE script_calls SET result_json='{"id":1}';`);
  if (budgetVersions.includes(version))
    db.exec(
      `INSERT INTO budgets(trajectory_id,responses,baseline_usd,baseline_responses,baseline_unknown,created_at) VALUES ('a',3,0,0,0,'2026-01-01');`,
    );
  db.exec(`INSERT INTO inferences(id,trajectory_id,host_id,model,effort,stack_version_id,through_seq,readings,request_sha256,context_tokens,created_at)
    VALUES (1,'a','h','faux/faux-1','off',1,0,'old transient reading','witness',10,'2026-01-01');`);
  db.close();
}

function assertUpgraded(path: string, version: number) {
  const store = openStore(path);
  try {
    assert.equal(store.message(1)?.body, "old body");
    assert.equal(store.message(1)!.attachments, null);
    assert.equal(store.message(1)?.refs, version === -784036270 ? null : '["task:1"]');
    assert.equal(store.ambientContext(1), undefined);
    assert.equal(store.inferenceRequest(1)?.readings, "old transient reading");
    assert.deepEqual(store.retainedReadings(store.stackVersion(1), 0), []);
    assert.deepEqual(store.taskCompletions(1), [
      {
        id: "1",
        task: 1,
        outcome: "unspecified",
        result: null,
        detail: "legacy close",
        changedBy: "a",
        completedAt: "2026-01-02",
      },
    ]);
    assert.equal(store.taskCursor(1), "1");
  } finally {
    store.close();
  }
  const reader = openReader(path);
  try {
    assert.deepEqual(reader.query("PRAGMA user_version").rows, [[recordSchemaVersions.current]]);
    assert.deepEqual(reader.query("SELECT schema_id FROM derived").rows, [[-1799657385]]);
    assert.deepEqual(reader.query("PRAGMA integrity_check").rows, [["ok"]]);
    assert.deepEqual(reader.query("PRAGMA foreign_key_check").rows, []);
    assert.deepEqual(reader.query("SELECT result, result_json FROM script_calls").rows, [
      ["Recorded link:1.", version === -784036270 ? null : '{"id":1}'],
    ]);
    assert.deepEqual(reader.query("SELECT responses FROM budgets").rows, budgetVersions.includes(version) ? [[3]] : []);
    assert.deepEqual(reader.query("SELECT count(*) FROM observations").rows, [[0]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM attachments").rows, [[0]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM task_state").rows, [[0]]);
    const hadClaims = [-1069975186, -1501401728, 314032386, 694417728, -590142963, -282950918].includes(version);
    assert.deepEqual(
      reader.query("SELECT resource, mode, expires_at FROM active_claims").rows,
      hadClaims ? [["legacy-active", "exclusive", null]] : [],
    );
    assert.deepEqual(
      reader.query("SELECT resource, mode, release_reason FROM claims ORDER BY id").rows,
      hadClaims
        ? [
            ["legacy-active", "exclusive", null],
            ["legacy-released", "exclusive", "explicit"],
          ]
        : [],
    );
    assert.deepEqual(reader.query("SELECT count(*) FROM run_task_owners").rows, [[0]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM process_status").rows, [[1]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM task_overview").rows, [[1]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM dependency_edges").rows, [[hadClaims ? 2 : 0]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM select_waits").rows, [[0]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM run_completions").rows, [[0]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM deadlines").rows, [[0]]);
    assert.deepEqual(
      reader.query("SELECT trajectory_id, responses, input_tokens, output_tokens, cost FROM usage").rows,
      [["a", 1, 5, 2, 0.1]],
    );
    assert.deepEqual(reader.query("SELECT entry_id FROM transcript WHERE trajectory_id='a'").rows, [["e"]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM entry_text WHERE entry_text MATCH 'witness'").rows, [[1]]);
  } finally {
    reader.close();
  }
}

for (const version of versions) {
  test(`legacy schema ${version} upgrades on open and on checkpoint restore, preserving records`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), "apple-pi-sqlite-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const source = join(dir, "workspace.db");
    legacyDatabase(source, version);
    const before = readFileSync(source);
    const destination = join(dir, "restored");
    mkdirSync(destination);
    const path = join(destination, "workspace.db");
    assert.deepEqual(restoreDatabase(dir, path, "/new/work", join(destination, "tasks")), {
      checkpoint: "cut",
      bases: [{ id: "a", name: "Mira", source: "/old/work", target: "/new/work", mode: "destination" }],
      dependencies: [],
      tasks: [{ id: 1, source: "/old/task", dir: join(destination, "tasks", "1") }],
    });
    assertUpgraded(path, version);
    const reader = openReader(path);
    try {
      assert.deepEqual(reader.query("SELECT cwd, restored_from FROM trajectories").rows, [["/new/work", "cut"]]);
      assert.deepEqual(reader.query("SELECT stop FROM hosts").rows, [["checkpoint"]]);
    } finally {
      reader.close();
    }
    assert.deepEqual(readFileSync(source), before, "restore upgrades only its copy");
    assertUpgraded(source, version);
    assertUpgraded(source, version); // Reopening is idempotent.
  });
}

test("unknown nonempty schemas refuse without changing the record", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-sqlite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE unknown(value); INSERT INTO unknown VALUES (42); PRAGMA user_version=123;");
  db.close();
  const before = readFileSync(path);
  assert.throws(() => openStore(path), Refusal);
  const destination = join(dir, "restored");
  mkdirSync(destination);
  assert.throws(
    () => restoreDatabase(dir, join(destination, "workspace.db"), "/new/work", join(destination, "tasks")),
    Refusal,
  );
  assert.deepEqual(readFileSync(path), before);
});

test("a failed legacy upgrade rolls back earlier DDL and keeps its original version", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-sqlite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  legacyDatabase(path, -784036270);
  const db = new DatabaseSync(path);
  // Both attachment ALTERs and the budget ADD succeed; a later CREATE fails.
  // No intermediate version or partially upgraded record should be committed.
  db.exec("CREATE INDEX observations ON tasks(title);");
  db.close();
  const before = readFileSync(path);
  assert.throws(() => openStore(path), /index named observations/);
  assert.deepEqual(readFileSync(path), before);
});

test("predicate vocabulary migration canonicalizes pending waits, graph and wake evidence without rewriting opaque values", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-predicate-names-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  legacyDatabase(path, 314032386);
  const seed = new DatabaseSync(path);
  const legacy = [
    { agent_completion: { agent: "a", outcome: "success" } },
    { task_completion: { task: 1, completionId: "1" } },
    { task_execution: { task: 1, state: "idle" } },
    { task_state: { task: 1, key: "opaque", value: { task_state: "opaque", claim_available: true } } },
    { claim_release: "legacy-active" },
    { claim_available: { resource: "legacy-active" } },
  ];
  seed.exec(`INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('b','Kit','/','2026-01-01');
    INSERT INTO coordination_runs(id,trajectory_id,host_id,start_seq,wake_ids,started_at,ended_at)
      VALUES (1,'a','h',0,'[]','2026-01-01','2026-01-02');
    INSERT INTO run_completions VALUES (1,'success','{"count":2}',NULL,'{}');
    INSERT INTO task_state_events(task_id,key,value,created_at) VALUES (1,'opaque','{"task_state":"opaque","claim_available":true}','2026-01-01');`);
  const raw = JSON.stringify([{ all: legacy }]);
  seed.prepare("INSERT INTO select_waits VALUES ('b','any',?,NULL,'2026-01-02')").run(raw);
  seed.close();
  const store = openStore(path);
  const reader = openReader(path);
  const other = new DatabaseSync(path);
  t.after(() => {
    other.close();
    reader.close();
    store.close();
  });
  const canonical = ["run_completion", "task_result", "task_control", "state", "lock_release", "lock_available"];
  const old = legacy.map((leaf) => Object.keys(leaf)[0]!);
  const queryKinds = (id: string) =>
    reader
      .query("SELECT relation FROM dependency_edges WHERE origin='select' AND source_key=? ORDER BY record_key", [id])
      .rows.flat();
  const migrated = legacy.map((leaf, i) => ({ [canonical[i]!]: Object.values(leaf)[0] }));
  assert.deepEqual(JSON.parse(store.selectWait("b")!.events), [{ all: migrated }]);
  assert.deepEqual(queryKinds("b"), canonical);
  assert.equal(resolveSelect(store, "b"), false);
  assert.deepEqual(reader.query("SELECT kind,resource FROM claim_wait_blockers ORDER BY path").rows, [
    ["lock_release", "legacy-active"],
    ["lock_available", "legacy-active"],
  ]);
  other.exec("UPDATE claims SET released_at='2026-01-03',release_reason='explicit' WHERE resource='legacy-active'");
  assert.equal(resolveSelect(store, "b"), true);
  // New calls use canonical keys; opaque state values are not rewritten.
  armSelect(store, "b", {
    any: [
      {
        all: [
          { run_completion: { agent: "Mira", outcome: "success" } },
          { task_result: { task: 1, completionId: "1" } },
          { task_control: { task: 1, state: "idle" } },
          { state: { task: 1, key: "opaque", value: { task_state: "opaque", claim_available: true } } },
          { lock_release: "legacy-active" },
          { lock_available: { resource: "legacy-active" } },
        ],
      },
    ],
  });
  assert.deepEqual(queryKinds("b"), canonical);
  assert.equal(resolveSelect(store, "b"), true);
  const evidence = reader.query("SELECT body FROM messages WHERE body LIKE 'Select resumed:%' ORDER BY id").rows;
  const matches = (evidence as unknown[][]).map(
    ([body]) => JSON.parse(String(body).slice("Select resumed: ".length)).any[0].event.all,
  );
  for (let i = 0; i < canonical.length; i++) {
    assert.deepEqual(Object.keys(matches[0][i].event), [canonical[i]]);
    assert.deepEqual(matches[0][i].event, matches[1][i].event);
  }
  // Old keys are storage migration inputs only.
  for (const key of old) assert.ok(!JSON.stringify(selectParameters).includes(`"${key}"`));
});

test("blocked schema upgrade retains references, trigger behavior, status history and attached indexes", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-blocked-schema-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  legacyDatabase(path, -282950918);
  const seed = new DatabaseSync(path);
  seed.exec(`INSERT INTO tasks(id,title,dir,status,created_at,parent_id,source_task_id,quiescent_since) VALUES
    (2,'child','/child','ready','2026-01-01',1,1,'2026-01-02');
    INSERT INTO task_completion_details(status_id,outcome,result) VALUES (1,'success','{"old":true}');
    INSERT INTO task_workspaces VALUES (2,'/custom');
    INSERT INTO task_state_events(task_id,key,value,created_at) VALUES (2,'old','42','2026-01-01');
    CREATE INDEX task_title_test ON tasks(title);
    CREATE VIEW task_history_test AS SELECT t.id AS task_id,s.id AS status_id FROM tasks t JOIN task_status s ON s.task_id=t.id;
    CREATE TRIGGER task_title_test_trigger AFTER UPDATE OF title ON tasks BEGIN SELECT NEW.title; END;`);
  seed.close();
  const store = openStore(path);
  const reader = openReader(path);
  t.after(() => {
    reader.close();
    store.close();
  });
  assert.deepEqual(reader.query("PRAGMA foreign_key_check").rows, []);
  assert.deepEqual(reader.query("SELECT parent_id,source_task_id,quiescent_since FROM tasks WHERE id=2").rows, [
    [1, 1, "2026-01-02"],
  ]);
  assert.equal(store.configuredTaskWorkspace(2), "/custom");
  assert.deepEqual(reader.query("SELECT value FROM task_state WHERE task_id=2 AND key='old'").rows, [["42"]]);
  assert.deepEqual(
    store.taskCompletions(1).map(({ id, result }) => ({ id, result })),
    [{ id: "1", result: { old: true } }],
  );
  assert.deepEqual(reader.query("SELECT * FROM task_history_test ORDER BY status_id").rows, [
    [1, 1],
    [1, 2],
  ]);
  assert.deepEqual(
    reader.query(
      "SELECT name FROM sqlite_schema WHERE name IN ('task_title_test','task_title_test_trigger','task_completion_history') ORDER BY name",
    ).rows,
    [["task_completion_history"], ["task_title_test"], ["task_title_test_trigger"]],
  );
  store.joinTask(2, "a", 0, false);
  assert.equal(store.task(2).quiescent_since, null); // Existing quiescence trigger still works.
  store.setTaskStatus(2, "blocked", null, null, undefined, undefined, { reason: "Waiting", refs: ["task:1"] });
  assert.equal(store.task(2).blocked_reason, "Waiting");
  assert.deepEqual(reader.query("SELECT * FROM task_history_test ORDER BY status_id").rows, [
    [1, 1],
    [1, 2],
    [2, 3],
  ]);
});

test("pre-elicitation record migration preserves pending waits and replaces dependency projections", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-elicitation-migration-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspace.db");
  const db = new DatabaseSync(path);
  const events = JSON.stringify([{ task_status: { task: 1, status: "ready" } }]);
  db.exec(readFileSync(join(import.meta.dirname, "fixtures", "schema", "before-elicitation.sql"), "utf8"));
  db.exec(`INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('a','Mira','/old/work','2026-01-01');
    INSERT INTO tasks(id,title,dir,status,created_at) VALUES (1,'old task','/old/task','draft','2026-01-01');
    INSERT INTO messages(kind,body,created_at) VALUES ('message','old body','2026-01-01');`);
  db.prepare("INSERT INTO select_waits VALUES ('a','any',?,NULL,'2026-01-01')").run(events);
  db.close();
  const store = openStore(path);
  const reader = openReader(path);
  try {
    assert.equal(store.message(1)?.body, "old body");
    assert.equal(store.selectWait("a")?.events, events);
    assert.equal(resolveSelect(store, "a"), false);
    assert.deepEqual(reader.query("PRAGMA integrity_check").rows, [["ok"]]);
    assert.deepEqual(reader.query("PRAGMA foreign_key_check").rows, []);
    assert.deepEqual(reader.query("PRAGMA user_version").rows, [[recordSchemaVersions.current]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM elicitations").rows, [[0]]);
    assert.deepEqual(reader.query("SELECT count(*) FROM consultations").rows, [[0]]);
    const other = new DatabaseSync(path);
    other.exec("UPDATE tasks SET status='ready' WHERE id=1");
    other.close();
    assert.equal(resolveSelect(store, "a"), true);
    const record = store.elicitations.create("a", 1, {
      title: "Decision",
      fields: [{ id: "ok", label: "OK?", kind: "boolean" }],
    });
    armSelect(store, "a", { any: [{ elicitation: { id: record.id } }] });
    assert.deepEqual(
      reader.query(
        "SELECT relation,target_kind FROM dependency_edges WHERE origin='select' AND source_key='a' ORDER BY target_kind",
      ).rows,
      [
        ["elicitation", "elicitation"],
        ["elicitation", "human"],
      ],
    );
    store.elicitations.answer(record.id, { ok: true });
    assert.equal(resolveSelect(store, "a"), true);
  } finally {
    reader.close();
    store.close();
  }
});
