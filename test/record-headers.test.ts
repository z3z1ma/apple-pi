import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { openReports } from "../src/reports.ts";
import { panelReads } from "../src/panel-read.ts";
import { backfillRecordHeaders, entryHeaders, stackHeaders } from "../src/record-headers.ts";
import { openStore } from "../src/store.ts";
import { tempDir } from "./harness.ts";

const start = { base_seq: -1, origin: "start" as const, note: null, messages: [] };

test("hot, mixed and pre-upgrade records have identical timeline and comparison metadata", (t) => {
  const root = tempDir("record-headers-");
  const path = join(root, "workspace.db");
  let store = openStore(path);
  const db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    store.close();
  });
  store.claimHost({ id: "h", hostname: "host", pid: 1, state_dir: root }, () => false);
  store.addTrajectory({ id: "a", name: "A", started_by: null, cwd: root }, start);
  const timestamp = new Date().toISOString();
  const call = fauxToolCall("spawn", { name: "B" });
  const message = fauxAssistantMessage([call, fauxToolCall("yield", {})]);
  store.addEntry("a", 0, { type: "message", id: "e", parentId: null, timestamp, message });
  store.addEntry("a", 1, {
    type: "message",
    id: "r",
    parentId: "e",
    timestamp,
    message: {
      role: "toolResult",
      toolCallId: call.id,
      toolName: "spawn",
      content: [{ type: "text", text: "x".repeat(256 * 1024) }],
      timestamp: 1,
      isError: false,
    },
  });
  store.addTrajectory({ id: "b", name: "B", started_by: "a", cwd: root }, start);
  const id = store.addStackVersion({
    trajectory_id: "a",
    base_seq: 1,
    origin: "edit",
    note: null,
    messages: [message],
  });
  const inf = store.addInference({
    trajectory_id: "a",
    host_id: "h",
    leaf_entry_id: "r",
    model: "faux/test",
    effort: "off",
    stack_version_id: id,
    through_seq: 1,
    readings: "",
    request_sha256: "hash",
    context_tokens: 1,
  });
  assert.throws(() => backfillRecordHeaders(db), /Stop the workspace/);
  store.markHostStopped("h", "deliberate");
  function read() {
    return { timeline: store.timeline(), edits: store.stackEdits("a"), compare: panelReads.compare(db, inf, inf) };
  }
  const hot = read();
  assert.equal(hot.timeline.trajectories.find((x) => x.name === "B")?.start_seq, 0);
  assert.equal(hot.timeline.entries[0]?.calls, "spawn yield");
  assert.equal(hot.timeline.entries[1]?.is_error, 0);
  assert.equal(hot.compare?.calls[0]?.call_id, call.id);
  assert.equal(hot.compare?.version.message_count, 1);
  assert.deepEqual(backfillRecordHeaders(db), { entries: 0, stacks: 0 });
  db.exec("DELETE FROM entry_headers WHERE seq=1; DELETE FROM stack_headers WHERE origin='edit'");
  assert.deepEqual(read(), hot);
  store.close();
  db.exec("DROP TABLE entry_headers; DROP TABLE stack_headers; DROP INDEX entries_by_marker");
  const legacy = openReports(path);
  assert.equal(String(legacy("timeline", [])), JSON.stringify(hot.timeline));
  assert.equal(String(legacy("compare", [inf, inf])), JSON.stringify(hot.compare));
  store = openStore(path);
  assert.equal(db.prepare("SELECT count(*) AS n FROM stack_headers").get()?.n, 0);
  assert.deepEqual(read(), hot);
  assert.deepEqual(backfillRecordHeaders(db), { entries: 2, stacks: 3 });
  assert.deepEqual(read(), hot);
  assert.deepEqual(backfillRecordHeaders(db), { entries: 0, stacks: 0 });
  db.exec("UPDATE stack_versions SET note='repaired' WHERE origin='edit'");
  assert.equal(read().compare?.version.note, "repaired");
  const plan = (sql: string) =>
    db
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all()
      .map((row) => row.detail)
      .join("\n");
  assert.match(plan(entryHeaders), /USING INDEX entries_by_role/);
  assert.match(plan(stackHeaders), /USING INDEX stacks_by_agent/);
  assert.match(
    plan(
      `SELECT entry FROM entries INDEXED BY entries_by_marker WHERE trajectory_id=? AND type IN ('model_change','thinking_level_change','custom_message') AND type=? AND seq<=? ORDER BY seq DESC LIMIT 1`,
    ),
    /USING INDEX entries_by_marker/,
  );
});

test("record and header writes roll back together, and interrupted offline batches resume", (t) => {
  const root = tempDir("headers-rollback-");
  const store = openStore(join(root, "workspace.db"));
  const db = new DatabaseSync(store.path);
  t.after(() => {
    db.close();
    store.close();
  });
  store.addTrajectory({ id: "a", name: "A", started_by: null, cwd: root }, start);
  assert.throws(
    () =>
      store.transaction(() => {
        store.addStackVersion({ ...start, trajectory_id: "a", origin: "edit" });
        store.addEntry("a", 0, {
          id: "id",
          parentId: null,
          timestamp: new Date().toISOString(),
          type: "message",
          message: fauxAssistantMessage("ok"),
        });
        throw new Error("abort writes");
      }),
    /abort writes/,
  );
  const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n;
  assert.equal(count("stack_versions"), 1);
  assert.equal(count("stack_headers"), 1);
  assert.equal(count("entries"), 0);
  assert.equal(count("entry_headers"), 0);
  db.exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<130)
    INSERT INTO entries SELECT 'a',x,cast(x AS TEXT),NULL,'message','user','human','{}',1 FROM n;
    CREATE TRIGGER interrupt BEFORE INSERT ON entry_headers WHEN new.seq=130 BEGIN SELECT raise(ABORT,'interrupted'); END;`);
  assert.throws(() => backfillRecordHeaders(db), /interrupted/);
  assert.equal(db.isTransaction, false);
  assert.equal(count("entry_headers"), 128);
  db.exec("DROP TRIGGER interrupt");
  assert.deepEqual(backfillRecordHeaders(db), { entries: 2, stacks: 0 });
  assert.equal(count("entries"), 130);
});
