import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { openReader, openStore } from "../src/store.ts";
import { call, launchBrowser, openTask, say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
function sqlExamples(file: string) {
  return [...readFileSync(join(root, "docs", file), "utf8").matchAll(/^```sql(?: [^\n]*)?\n([\s\S]*?)^```$/gm)].map(
    (match) => match[1]!,
  );
}

// Nonempty examples match the guide's distinctions: current focus versus fixed owner, nested waits, and active claims.
function seedProjections(db: DatabaseSync) {
  db.exec(`INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('a','Ada','/','2026-01-01'),('b','Mira','/','2026-01-01');
    INSERT INTO trajectories(id,name,cwd,created_at,retired_at) VALUES ('c','Kit','/','2026-01-01','2026-02-01');
    INSERT INTO tasks(id,title,dir,status,created_at,parent_id) VALUES
      (1,'One','/one','ready','2026-01-01',NULL),(2,'Two','/two','draft','2026-01-01',1);
    INSERT INTO hosts(id,hostname,pid,state_dir,started_at) VALUES ('host','local',1,'/','2026-01-01');
    INSERT INTO participation(task_id,trajectory_id,joined_at) VALUES (1,'a','2026-01-01'),(2,'a','2026-01-01');
    INSERT INTO focus(trajectory_id,task_id,started_at,start_seq) VALUES ('a',2,'2026-01-01',0);
    INSERT INTO spawn_task_owners VALUES ('a',1);
    INSERT INTO coordination_runs(id,trajectory_id,host_id,start_seq,wake_ids,started_at) VALUES (10,'a','host',0,'[]','2026-01-01');
    INSERT INTO run_task_owners VALUES (10,1);
    INSERT INTO commands(id,trajectory_id,host_id,call_id,command,background,steer_lines,load,state,stdout_path,stderr_path,queued_at)
      VALUES (11,'a','host','call','echo ok',1,0,1,'running','/out','/err','2026-01-01');
    INSERT INTO command_run_owners VALUES (11,10);
    INSERT INTO task_execution_events(task_id,mode,created_at) VALUES (1,'paused','2026-01-01');
    INSERT INTO links(from_ref,relation,to_ref,created_at,from_kind,from_key,to_kind,to_key)
      VALUES ('task:1','depends-on','task:2','2026-01-01','task','1','task','2');
    UPDATE trajectories SET state='running' WHERE id='a';
    INSERT INTO claims(resource,task_id,owner_id,acquired_at,mode,expires_at) VALUES
      ('shared',1,'b','2026-01-01','shared',NULL),('shared',1,'a','2026-01-01','shared',NULL),
      ('expired',1,NULL,'2026-01-01','exclusive','2000-01-01T00:00:00.000Z'),('locked',2,NULL,'2026-01-01','exclusive',NULL);
    INSERT INTO select_waits VALUES ('a','all','[{"lock_available":{"resources":["shared","expired","locked"],"mode":"shared","task":1}},{"lock_release":"shared"}]',NULL,'2026-01-01');`);
}

test("all six projection SQL snippets in the documentation run against the real read-only reader", () => {
  const file = join(tempDir("docs-projections-"), "workspace.db");
  openStore(file).close();
  const db = new DatabaseSync(file);
  try {
    seedProjections(db);
  } finally {
    db.close();
  }
  const reader = openReader(file);
  try {
    const queries = sqlExamples("coordination-projections.md");
    assert.equal(queries.length, 6, "new example queries need fixture assertions");
    const results = queries.map((query, index) => reader.query(query, index === 3 ? ["a"] : [], true));
    assert.deepEqual(results[0]!.rows, [
      ["Ada", "running", 2, 1, "all"],
      ["Mira", "idle", null, null, null],
    ]);
    assert.deepEqual(results[1]!.rows, [
      [1, "One", "ready", null, "paused", 1, 0, 1, 1],
      [2, "Two", "draft", null, "enabled", 1, 1, 0, 0],
    ]);
    assert.deepEqual(results[2]!.rows, [], "active runs are not completed work returns");
    assert.deepEqual(
      results[3]!.rows.map((row) => {
        assert.ok(Array.isArray(row));
        return row.slice(0, 4);
      }),
      [
        ["$", null, null, "all"],
        ["$[0]", "$", 0, "lock_available"],
        ["$[1]", "$", 1, "lock_release"],
      ],
    );
    const edges = results[4]!.rows;
    assert.ok(
      edges.some(
        (row) => JSON.stringify(row) === JSON.stringify(["task", "1", "depends-on", "task", "2", "link", "1"]),
      ),
    );
    assert.ok(edges.some((row) => Array.isArray(row) && row[2] === "claim_conflict"));
    assert.deepEqual(results[5]!.rows, [
      ["a", "$[0]", "locked", "human", "exclusive", null],
      ["a", "$[1]", "shared", "Mira", "shared", null],
      ["a", "$[1]", "shared", "Ada", "shared", null],
    ]);
  } finally {
    reader.close();
  }
});

test("the context queries trace a real checkpoint, its tool call, readings and run", async () => {
  const { faux } = scriptedProvider({
    Mira: [call("checkpoint", { memory: "Docs example", commitments: [], reset: false }), say("Done")],
  });
  const host = await startHost(tempDir("docs-checkpoint-state-"), tempDir("docs-checkpoint-work-"), faux);
  try {
    await send(host, "Mira", "Checkpoint the demonstration.");
    await settled(host);
    const queries = sqlExamples("context-lifecycle.md");
    assert.equal(queries.length, 7);
    const id = host.state().trajectories[0]!.id;
    const rows = async (index: number, params: (string | number)[]) => {
      const result = await host.call(null, "introspect", { query: queries[index], params }, undefined, true);
      return JSON.parse(result.text).rows;
    };
    assert.ok((await rows(0, ["checkpoint"])).some((row: string[]) => row[0] === id));
    assert.deepEqual(await rows(1, []), []); // No Git commands ran in this workspace.
    const versions = await rows(2, [id]);
    assert.match(versions[0][3], /checkpoint .*Docs example/);
    assert.deepEqual(await rows(3, [versions[0][0]]), []); // reset: false preserves every entry.
    assert.equal((await rows(4, [id, 0, 100]))[0][2], "checkpoint");
    assert.equal((await rows(5, [id])).length, 2);
    assert.equal((await rows(6, [id])).length, 1);
  } finally {
    await host.stop();
  }
});

test(
  "the scripted test host reaches its first visible task without provider credentials",
  { timeout: 90_000 },
  async () => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/API_KEY|TOKEN|^PI_|^APPLE_PI_/.test(key)),
    );
    const child = spawn(process.execPath, ["test/demo.ts"], {
      cwd: root,
      env: { ...env, PORT: "0" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const exited = once(child, "exit");
    const lines = createInterface({ input: child.stdout });
    try {
      let launch: string | undefined;
      for await (const line of lines) {
        launch = /^http:\/\/127\.0\.0\.1:\d+\/#code=\S+$/.exec(line.trim())?.[0];
        if (launch) break;
      }
      assert.ok(launch, `demo did not print a loopback launch URL: ${stderr}`);
      const browser = await launchBrowser();
      const page = await browser.newPage();
      await page.goto(launch);
      await openTask(page, "Choose a board layout");
      await page.locator(".task-bar", { hasText: "Choose a board layout" }).waitFor();
      await browser.close();
    } finally {
      lines.close();
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      const status = await Promise.race([exited, delay(15_000, null, { ref: false })]);
      if (status === null) child.kill("SIGKILL");
      assert.deepEqual(status, [0, null], `demo did not shut down cleanly: ${stderr}`);
    }
  },
);
