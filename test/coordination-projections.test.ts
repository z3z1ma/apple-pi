import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { openReader, openStore } from "../src/store.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "coordination-projections-"));
  const path = join(dir, "workspace.db");
  openStore(path).close();
  const db = new DatabaseSync(path);
  const reader = openReader(path);
  t.after(() => {
    reader.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec(`INSERT INTO trajectories(id,name,cwd,created_at,retired_at) VALUES
    ('a','Ada','/','2026-01-01',NULL),('b','Mira','/','2026-01-01',NULL),('c','Kit','/','2026-01-01','2026-02-01');
    INSERT INTO tasks(id,title,dir,status,created_at,parent_id) VALUES
    (1,'One','/one','ready','2026-01-01',NULL),(2,'Two','/two','draft','2026-01-01',1);
    INSERT INTO hosts(id,hostname,pid,state_dir,started_at) VALUES ('host','local',1,'/','2026-01-01');`);
  return { db, query: (sql: string) => reader.query(sql).rows };
}

test("nested waits retain their group, parent, order and immutable identity; edges are removed when waits disarm", (t) => {
  const { db, query } = fixture(t);
  const events = [
    { all: [{ agent_idle: "c" }, { command_exit: { id: 10, success: true } }] },
    { any: [{ message: { from: "b", task: 2 } }, { task_completion: { task: 1, after: "0" } }, { timeout_ms: 500 }] },
  ];
  db.prepare("INSERT INTO select_waits VALUES ('a','any',?,999,'2026-01-01')").run(JSON.stringify(events));
  db.exec("INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('d','Kit','/','2026-03-01')");
  assert.deepEqual(query("SELECT path,parent_path,position,kind FROM select_wait_nodes ORDER BY path"), [
    ["$", null, null, "any"],
    ["$[0]", "$", 0, "all"],
    ["$[0][0]", "$[0]", 0, "agent_idle"],
    ["$[0][1]", "$[0]", 1, "command_exit"],
    ["$[1]", "$", 1, "any"],
    ["$[1][0]", "$[1]", 0, "message"],
    ["$[1][1]", "$[1]", 1, "task_completion"],
    ["$[1][2]", "$[1]", 2, "timeout_ms"],
  ]);
  assert.deepEqual(
    query(
      "SELECT target_kind,target_key,relation,record_key FROM dependency_edges WHERE origin='select' ORDER BY record_key,target_kind",
    ),
    [
      ["trajectory", "c", "agent_idle", "$[0][0]"],
      ["command", "10", "command_exit", "$[0][1]"],
      ["task", "2", "message", "$[1][0]"],
      ["trajectory", "b", "message", "$[1][0]"],
      ["task", "1", "task_completion", "$[1][1]"],
    ],
  );
  assert.deepEqual(query("SELECT status,wait_mode,wait_deadline_ms FROM process_status WHERE trajectory_id='a'"), [
    ["waiting", "any", 999],
  ]);
  db.exec("DELETE FROM select_waits WHERE trajectory_id='a'");
  assert.deepEqual(query("SELECT count(*) FROM dependency_edges WHERE origin='select'"), [[0]]);
  assert.deepEqual(query("SELECT status FROM process_status WHERE trajectory_id='a'"), [["idle"]]);
});

test("ownership is independent of focus; task completion, parent links and execution mode have distinct projections", (t) => {
  const { db, query } = fixture(t);
  db.exec(`INSERT INTO participation(task_id,trajectory_id,joined_at) VALUES (1,'a','2026-01-01'),(2,'a','2026-01-01');
    INSERT INTO focus(trajectory_id,task_id,started_at,start_seq) VALUES ('a',2,'2026-01-01',0);
    INSERT INTO spawn_task_owners VALUES ('a',1);
    INSERT INTO coordination_runs(id,trajectory_id,host_id,start_seq,wake_ids,started_at) VALUES (10,'a','host',0,'[]','2026-01-01');
    INSERT INTO run_task_owners VALUES (10,1);
    INSERT INTO commands(id,trajectory_id,host_id,call_id,command,background,steer_lines,load,state,stdout_path,stderr_path,queued_at)
      VALUES (11,'a','host','call','echo ok',1,0,1,'running','/out','/err','2026-01-01');
    INSERT INTO command_run_owners VALUES (11,10);
    INSERT INTO task_execution_events(task_id,mode,created_at) VALUES (1,'paused','2026-01-01');
    INSERT INTO task_workspaces VALUES (2,'/custom');
    INSERT INTO task_budgets(task_id,usd,responses,max_concurrent_runs,max_active_commands,updated_at) VALUES (1,2,5,1,3,'2026-01-01');
    INSERT INTO links(from_ref,relation,to_ref,created_at,from_kind,from_key,to_kind,to_key)
      VALUES ('task:1','depends-on','task:2','2026-01-01','task','1','task','2');
    UPDATE trajectories SET state='running' WHERE id='a';`);
  assert.deepEqual(
    query(
      "SELECT focused_task_id,spawn_task_id,active_run_task_id,active_run_id,status FROM process_status WHERE trajectory_id='a'",
    ),
    [[2, 1, 1, 10, "running"]],
  );
  assert.deepEqual(
    query(
      "SELECT task_id,member_count,focused_count,active_run_count,active_command_count,execution_mode,workspace_path FROM task_overview ORDER BY task_id",
    ),
    [
      [1, 1, 0, 1, 1, "paused", "/one/workspace"],
      [2, 1, 1, 0, 0, "enabled", "/custom"],
    ],
  );
  assert.deepEqual(
    query("SELECT task_id,role,record_key FROM task_ownership WHERE role IN ('run','command','focus') ORDER BY role"),
    [
      [1, "command", "11"],
      [2, "focus", "1"],
      [1, "run", "10"],
    ],
  );
  assert.deepEqual(
    query(
      "SELECT source_key,target_key,relation,origin FROM dependency_edges WHERE source_kind='task' AND target_kind='task' ORDER BY origin",
    ),
    [
      ["1", "2", "depends-on", "link"],
      ["2", "1", "parent", "task"],
    ],
  );
  db.exec(`UPDATE tasks SET status='closed' WHERE id=2;
    INSERT INTO task_status(task_id,status,outcome,created_at) VALUES (2,'closed','legacy','2026-01-02');`);
  assert.deepEqual(
    query(
      "SELECT budget_usd,budget_responses,max_concurrent_runs,max_active_commands FROM task_overview WHERE task_id=1",
    ),
    [[2, 5, 1, 3]],
  );
  assert.deepEqual(query("SELECT outcome,result,detail FROM task_overview WHERE task_id=2"), [
    ["unspecified", "null", "legacy"],
  ]);
  db.exec("INSERT INTO task_completion_details VALUES (1,'failure','{\"failed\":true}')");
  assert.deepEqual(query("SELECT outcome,result,detail FROM task_overview WHERE task_id=2"), [
    ["failure", '{"failed":true}', "legacy"],
  ]);
});

test("shared claims only produce actor-relative conflicts; expired holdings disappear and all resources are visible", (t) => {
  const { db, query } = fixture(t);
  db.exec(`INSERT INTO claims(resource,task_id,owner_id,acquired_at,mode,expires_at) VALUES
    ('shared',1,'b','2026-01-01','shared',NULL),
    ('shared',1,'a','2026-01-01','shared',NULL),
    ('expired',1,NULL,'2026-01-01','exclusive','2000-01-01T00:00:00.000Z'),
    ('locked',2,NULL,'2026-01-01','exclusive',NULL);
    INSERT INTO select_waits VALUES ('a','all','[{"claim_available":{"resources":["shared","expired","locked"],"mode":"shared","task":1}},{"claim_release":"shared"}]',NULL,'2026-01-01');`);
  assert.deepEqual(query("SELECT path,resource,owner_id FROM claim_wait_blockers ORDER BY path,owner_id"), [
    ["$[0]", "locked", null],
    ["$[1]", "shared", "a"],
    ["$[1]", "shared", "b"],
  ]);
  assert.deepEqual(
    query(
      "SELECT record_key,target_key FROM dependency_edges WHERE source_key='a' AND origin='select' ORDER BY record_key,target_key",
    ),
    [
      ["$[0]", "expired"],
      ["$[0]", "locked"],
      ["$[0]", "shared"],
      ["$[1]", "shared"],
    ],
  );
  assert.deepEqual(query("SELECT resource,owner_id FROM active_claims ORDER BY resource,owner_id"), [
    ["locked", null],
    ["shared", "a"],
    ["shared", "b"],
  ]);
  assert.throws(() => query("DELETE FROM task_ownership"));
});

test("record predicates retain exact reference filters, scalar command targets and timeout-only waits", (t) => {
  const { db, query } = fixture(t);
  const events = [
    { task_execution: { task: 1, state: "idle" } },
    { task_budget: { task: 2, dimension: "usd", threshold: 1 } },
    { task_state: { task: 2, prefix: "artifacts", after: 4 } },
    { command_event: 20 },
    { command_exit: 21 },
    { message: { from: "human", answers: 5 } },
    { observation: { subject: "task:2", task: 2 } },
    { link: { from: "file:/a@123", to: "task:1", relation: "evidence" } },
    { human_answer: { request: 6 } },
    { artifact_revision: { path: "/a", after: 10 } },
  ];
  db.prepare("INSERT INTO select_waits VALUES ('a','all',?,NULL,'2026-01-01')").run(JSON.stringify(events));
  db.exec("INSERT INTO select_waits VALUES ('b','any','[]',100,'2026-01-01')");
  assert.deepEqual(query("SELECT kind,event,deadline_ms FROM select_wait_nodes WHERE trajectory_id='b'"), [
    ["any", '{"any":[]}', 100],
  ]);
  assert.deepEqual(
    query(
      "SELECT relation,target_kind,target_key FROM dependency_edges WHERE source_key='a' AND origin='select' ORDER BY record_key,target_kind,target_key",
    ),
    [
      ["task_execution", "task", "1"],
      ["task_budget", "task", "2"],
      ["task_state", "task", "2"],
      ["command_event", "command", "20"],
      ["command_exit", "command", "21"],
      ["message", "human", "human"],
      ["message", "message", "5"],
      ["observation", "reference", "task:2"],
      ["observation", "task", "2"],
      ["link", "reference", "file:/a@123"],
      ["link", "reference", "task:1"],
      ["human_answer", "human", "human"],
      ["human_answer", "message", "6"],
      ["artifact_revision", "file", "/a"],
    ],
  );
});
