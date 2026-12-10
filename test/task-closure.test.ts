import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { recordSchemaVersions } from "../src/store.ts";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf, until } from "./harness.ts";

test("closure ends every membership and only that task's focus, quietly notifying its former participants including the closer", async () => {
  const state = tempDir("closure-state-");
  const scripts = {
    Mira: [
      call("task_join", { task: 1 }),
      say("Joined"),
      call("task_status", { task: 1, status: "closed", completion: "success", result: { done: true } }),
      say("Closed"),
    ],
    Kit: [call("task_join", { task: 1 }), say("Joined"), say("Got the notice")],
    Sol: [call("task_join", { task: 1 }), call("task_join", { task: 2 }), say("On both")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(state, tempDir("closure-work-"), faux);
  try {
    await host.call(null, "task_create", { title: "Complete" });
    await host.call(null, "task_create", { title: "Other" });
    await send(host, "Mira", "Join");
    await host.call(null, "spawn", { name: "Kit", message: "Join" });
    await host.call(null, "spawn", { name: "Sol", message: "Join both" });
    await settled(host);
    const before = { Kit: requests.Kit!.length, Sol: requests.Sol!.length };
    await send(host, "Mira", "Close it");
    await settled(host);
    assert.equal(host.store.task(1).status, "closed");
    assert.deepEqual(
      rows(
        state,
        "SELECT t.name, p.task_id, p.left_at IS NULL FROM participation p JOIN trajectories t ON t.id=p.trajectory_id ORDER BY t.name, p.task_id",
      ),
      [
        ["Kit", 1, 0],
        ["Mira", 1, 0],
        ["Sol", 1, 0],
        ["Sol", 2, 1],
      ],
    );
    assert.deepEqual(
      rows(
        state,
        "SELECT t.name, f.task_id FROM focus f JOIN trajectories t ON t.id=f.trajectory_id WHERE f.ended_at IS NULL",
      ),
      [["Sol", 2]],
    );
    // The closer's span ends at the close call; the idle peer's span ends at its last existing entry.
    const boundaries = rows(
      state,
      `SELECT t.name, e.entry FROM focus f JOIN trajectories t ON t.id=f.trajectory_id JOIN entries e ON e.trajectory_id=f.trajectory_id AND e.seq=f.end_seq WHERE f.task_id=1 AND t.name IN ('Mira','Kit') ORDER BY t.name`,
    );
    assert.equal(boundaries.length, 2);
    assert.match(String(boundaries[0]![1]), /Joined/);
    assert.match(String(boundaries[1]![1]), /"name":"task_status"/);
    assert.deepEqual(
      rows(
        state,
        `SELECT t.name, d.reason, d.wake, d.entry_id IS NULL FROM deliveries d JOIN messages m ON m.id=d.message_id JOIN trajectories t ON t.id=d.trajectory_id WHERE m.kind='notice' AND m.body LIKE 'Status closed%' ORDER BY t.name`,
      ),
      [
        ["Kit", "participant", 0, 1],
        ["Mira", "participant", 0, 0],
        ["Sol", "participant", 0, 1],
      ],
    );
    assert.equal(requests.Kit!.length, before.Kit);
    assert.equal(requests.Sol!.length, before.Sol);
    assert.match(JSON.stringify(requests.Mira!.at(-1)), /Status closed: success/);
    await send(host, "Kit", "Resume");
    await settled(host);
    const next = requests.Kit![before.Kit]!.slice(-2).map(textOf);
    assert.match(next[0]!, /Status closed: success/);
    assert.equal(next[1], "Resume");

    // Refusal is independent of the join mode and preserves unrelated focus and membership.
    const membership = () => rows(state, "SELECT * FROM participation ORDER BY id");
    const focus = () => rows(state, "SELECT * FROM focus ORDER BY id");
    const snapshot = [membership(), focus()];
    for (const args of [{}, { pickup: true }, { when: "SELECT 1" }]) {
      await assert.rejects(host.call("Sol", "task_join", { task: 1, ...args }), /closed|not ready/);
      assert.deepEqual([membership(), focus()], snapshot);
    }
    await host.call(null, "task_status", { task: 1, status: "ready" });
    assert.deepEqual([membership(), focus()], snapshot, "reopen does not restore memberships or focus");
    assert.match((await host.call("Sol", "task_join", { task: 1, pickup: true })).text, /Joined task 1/);
    assert.equal(membership().length, snapshot[0]!.length + 1, "rejoining starts a new membership span");
    assert.equal(focus().length, snapshot[1]!.length + 1, "rejoining starts a new focus span");
    assert.equal(rows(state, "SELECT count(*) FROM task_status WHERE task_id=1 AND status='closed'")[0]![0], 1);
  } finally {
    await host.stop();
  }
});

test("failure to record a closure notice rolls back status, completion, membership, focus and delivery together", async () => {
  const state = tempDir("closure-atomic-");
  const host = await startHost(state, tempDir("closure-work-"), scriptedProvider({ Mira: [] }).faux);
  const db = new DatabaseSync(join(state, "workspace.db"));
  try {
    await host.call(null, "task_create", { title: "Complete atomically" });
    await host.call("Mira", "task_join", { task: 1 });
    const snapshot = () => [
      rows(state, "SELECT status FROM tasks WHERE id=1"),
      rows(state, "SELECT * FROM task_status"),
      rows(state, "SELECT * FROM participation"),
      rows(state, "SELECT * FROM focus"),
      rows(state, "SELECT * FROM messages"),
      rows(state, "SELECT * FROM deliveries"),
    ];
    const before = snapshot();
    // Fail at delivery insertion, after the notice itself has been inserted.
    db.exec(`CREATE TRIGGER reject_closure_delivery BEFORE INSERT ON deliveries
      WHEN EXISTS (SELECT 1 FROM messages WHERE id=NEW.message_id AND body LIKE 'Status closed%')
      BEGIN SELECT RAISE(ABORT, 'injected closure failure'); END`);
    await assert.rejects(
      host.call(null, "task_status", { task: 1, status: "closed", completion: "success" }),
      /injected closure failure/,
    );
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(JSON.parse((await host.call(null, "task_results", { task: 1 })).text).completions, []);
    db.exec("DROP TRIGGER reject_closure_delivery");
    await host.call(null, "task_status", { task: 1, status: "closed", completion: "success" });
    assert.deepEqual(rows(state, "SELECT status FROM tasks WHERE id=1"), [["closed"]]);
    assert.deepEqual(rows(state, "SELECT count(*) FROM participation WHERE left_at IS NULL"), [[0]]);
    assert.deepEqual(rows(state, "SELECT count(*) FROM focus WHERE ended_at IS NULL"), [[0]]);
    assert.deepEqual(
      rows(
        state,
        "SELECT d.reason, d.wake FROM deliveries d JOIN messages m ON m.id=d.message_id WHERE m.body LIKE 'Status closed%'",
      ),
      [["participant", 0]],
    );
  } finally {
    db.close();
    await host.stop();
  }
});

test("closing a task neither stops its existing owned run nor changes task admission", async () => {
  const state = tempDir("closure-execution-");
  const { promise: gate, resolve } = Promise.withResolvers<void>();
  const { faux, requests } = scriptedProvider({
    Mira: [
      async () => {
        await gate;
        return say("Finished run")([]);
      },
    ],
  });
  const host = await startHost(state, tempDir("closure-work-"), faux);
  try {
    await host.call(null, "task_create", { title: "Execution continues" });
    await host.call("Mira", "task_join", { task: 1 });
    await send(host, "Mira", "Run");
    await until(
      () => requests.Mira?.length === 1 && host.store.taskExecution.status(1).runs.length === 1,
      "owned run active",
    );
    const active = host.store.taskExecution.status(1);
    await host.call(null, "task_status", { task: 1, status: "closed", completion: "success" });
    assert.deepEqual(host.store.taskExecution.status(1), active);
    assert.deepEqual(host.store.participants(1), []);
    resolve();
    await settled(host);
    assert.equal(host.store.taskExecution.status(1).idle, true);
    assert.equal(host.store.taskExecution.status(1).mode, "enabled");
    assert.deepEqual(
      rows(
        state,
        "SELECT count(*) FROM coordination_runs r JOIN run_task_owners o ON o.run_id=r.id WHERE o.task_id=1 AND r.ended_at IS NOT NULL",
      ),
      [[1]],
    );
  } finally {
    resolve();
    await host.stop();
  }
});

test("closing permanently releases spawn defaults and leaves their run history intact across reopen", async () => {
  const state = tempDir("closure-spawn-");
  const { faux, requests } = scriptedProvider({ Mira: [], Kit: [say("Assigned work"), say("New work")] });
  const host = await startHost(state, tempDir("closure-work-"), faux);
  try {
    await host.call(null, "task_create", { title: "Spawn owner" });
    await host.call(null, "spawn", { task: 1, name: "Kit", message: "Assigned work" });
    await settled(host);
    const owners = () =>
      rows(
        state,
        `SELECT o.task_id FROM run_task_owners o JOIN coordination_runs r ON r.id=o.run_id JOIN trajectories t ON t.id=r.trajectory_id WHERE t.name='Kit' ORDER BY r.id`,
      );
    const projected = () => rows(state, "SELECT spawn_task_id FROM process_status WHERE name='Kit'");
    assert.deepEqual(owners(), [[1]]);
    assert.deepEqual(projected(), [[1]]);
    assert.deepEqual(host.store.participants(1), [], "spawn assignment alone is not membership");
    await host.call(null, "task_status", { task: 1, status: "closed", completion: "success" });
    assert.deepEqual(projected(), [[null]]);
    assert.deepEqual(rows(state, "SELECT count(*) FROM task_ownership WHERE task_id=1 AND role='spawn_assignment'"), [
      [0],
    ]);
    assert.deepEqual(
      rows(state, "SELECT count(*) FROM spawn_task_owners WHERE task_id=1"),
      [[1]],
      "spawn provenance retained",
    );
    assert.deepEqual(
      rows(
        state,
        "SELECT t.name, d.wake, d.entry_id IS NULL FROM deliveries d JOIN messages m ON m.id=d.message_id JOIN trajectories t ON t.id=d.trajectory_id WHERE m.body LIKE 'Status closed%'",
      ),
      [["Kit", 0, 1]],
    );
    assert.equal(requests.Kit!.length, 1);
    await host.call(null, "task_status", { task: 1, status: "ready" });
    assert.deepEqual(projected(), [[null]]);
    await send(host, "Kit", "Work again with no assignment");
    await settled(host);
    assert.deepEqual(owners(), [[1], [null]]);
    assert.match(JSON.stringify(requests.Kit!.at(-1)), /your participation or assignment has ended/);
  } finally {
    await host.stop();
  }
});

test("startup repairs legacy closed-task assignments once, preserving closure history", async () => {
  const state = tempDir("closure-legacy-");
  const work = tempDir("closure-work-");
  let host = await startHost(state, work, scriptedProvider({ Mira: [], Kit: [] }).faux);
  const closures = () => rows(state, "SELECT * FROM task_status WHERE task_id=1");
  const notices = () => rows(state, "SELECT id FROM messages WHERE task_id=1 AND body LIKE 'Status closed%'");
  try {
    await host.call(null, "task_create", { title: "Legacy closed" });
    await host.call("Mira", "task_join", { task: 1 });
    await host.call(null, "spawn", { name: "Kit", task: 1, message: "" });
    await host.stop();
    // Simulate records written by a host before closure released assignments.
    const db = new DatabaseSync(join(state, "workspace.db"));
    try {
      // Reverse the additive schema change as well as the record behavior. Retain the old view definitions,
      // which must be replaced by migration (CREATE VIEW IF NOT EXISTS alone would leave them stale).
      for (const name of ["process_status", "task_ownership"]) {
        const definition = String(db.prepare("SELECT sql FROM sqlite_schema WHERE name=?").get(name)!.sql);
        const prior = definition.replace(
          /\n\s+AND NOT EXISTS \(SELECT 1 FROM released_spawn_task_owners x WHERE x.trajectory_id=so.trajectory_id\)/,
          "",
        );
        assert.notEqual(prior, definition);
        db.exec(`DROP VIEW ${name}; ${prior};`);
      }
      db.exec(`DROP TABLE released_spawn_task_owners;
        PRAGMA user_version=364188529;
        UPDATE tasks SET status='closed' WHERE id=1;
        INSERT INTO task_status(task_id,status,outcome,created_at) VALUES (1,'closed','Legacy record','2026-01-01');`);
    } finally {
      db.close();
    }
    const historical = closures();
    host = await startHost(state, work, scriptedProvider({ Mira: [], Kit: [] }).faux);
    assert.deepEqual(closures(), historical);
    assert.deepEqual(rows(state, "PRAGMA user_version"), [[recordSchemaVersions.current]]);
    assert.deepEqual(rows(state, "PRAGMA foreign_key_check"), []);
    assert.deepEqual(rows(state, "SELECT spawn_task_id FROM process_status WHERE name='Kit'"), [[null]]);
    assert.deepEqual(host.store.participants(1), []);
    assert.deepEqual(rows(state, "SELECT count(*) FROM focus WHERE task_id=1 AND ended_at IS NULL"), [[0]]);
    assert.deepEqual(rows(state, "SELECT count(*) FROM task_ownership WHERE task_id=1 AND role='spawn_assignment'"), [
      [0],
    ]);
    assert.equal(notices().length, 1);
    assert.deepEqual(
      rows(
        state,
        "SELECT t.name, d.wake FROM deliveries d JOIN messages m ON m.id=d.message_id JOIN trajectories t ON t.id=d.trajectory_id WHERE m.body LIKE 'Status closed%' ORDER BY t.name",
      ),
      [
        ["Kit", 0],
        ["Mira", 0],
      ],
    );
    await host.stop();
    host = await startHost(state, work, scriptedProvider({ Mira: [], Kit: [] }).faux);
    assert.deepEqual(closures(), historical);
    assert.equal(notices().length, 1, "repair is idempotent");
  } finally {
    await host.stop();
  }
});
