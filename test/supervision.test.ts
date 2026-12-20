import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openStore } from "../src/store.ts";
import { readSupervision } from "../src/supervision.ts";
import { call, say, scriptedProvider, startHost, tempDir, until } from "./harness.ts";

test("a legacy Supervisor reply survives alongside old publications without inferring a worker scope from prose", async (t) => {
  const state = tempDir("legacy-");
  const { faux } = scriptedProvider({ Supervisor: [call("yield", { message: "Not a report" }), say("About Mira.")] });
  const host = await startHost(state, tempDir("work-"), faux);
  const mira = host.store.requireTrajectory("Mira").id;
  host.review();
  host.review();
  const db = new DatabaseSync(join(state, "workspace.db"));
  t.after(() => db.close());
  const report = await until(() => readSupervision(db).reviews.find((r) => r.status === "reported"), "report");
  await host.stop();
  // Simulate the previous host, which did not persist typed review assignments.
  db.exec("DELETE FROM supervisor_review_runs; DELETE FROM supervisor_reviews");
  db.prepare(`INSERT INTO supervisor_publications(author_id,at,body,refs,agents,archived) VALUES (?,?,?,?,?,?)`).run(
    report.supervisor!,
    "2020-01-01",
    "Original",
    '["message:1"]',
    JSON.stringify([mira]),
    "2020-01-02",
  );
  const history = readSupervision(db, "workspace").reviews;
  assert.deepEqual(
    history.map((r) => [r.trigger, r.body]),
    [
      ["legacy", "About Mira."],
      ["legacy", "Original"],
    ],
  );
  assert.equal(history[0]!.entry, report.entry);
  assert.equal(history[0]!.inferences, 1);
  assert.deepEqual(history[1]!.refs, ["message:1"]);
  assert.deepEqual(readSupervision(db, mira).reviews, [history[1]]);
});

test("pages keep stable request order across same-millisecond requests, a newly finished review and a deep link", (t) => {
  const path = join(tempDir("history-"), "workspace.db");
  openStore(path).close();
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec(`WITH RECURSIVE n(id) AS (VALUES (1) UNION ALL SELECT id+1 FROM n WHERE id<107)
    INSERT INTO supervisor_reviews(id,requested,trigger) SELECT id,'2026-01-01','manual' FROM n;
    UPDATE supervisor_reviews SET status='reported',body='Latest report' WHERE id=2;
    UPDATE supervisor_reviews SET status='running' WHERE id=3;`);
  const page = readSupervision(db, null, "review-1");
  assert.equal(page.hasMore, true);
  assert.ok(page.cursor);
  const ids = page.reviews.map((r) => r.id);
  assert.deepEqual(ids.slice(0, 3), ["review-107", "review-106", "review-105"]);
  assert.deepEqual(ids.slice(-3), ["review-3", "review-2", "review-1"]);
  db.exec(`UPDATE supervisor_reviews SET status='reported',body='Finished' WHERE id=3;
    INSERT INTO supervisor_reviews(trigger) VALUES ('manual')`);
  const older = readSupervision(db, null, null, page.cursor);
  assert.equal(older.hasMore, false);
  assert.deepEqual(
    older.reviews.map((r) => r.id),
    Array.from({ length: 7 }, (_, i) => `review-${7 - i}`),
  );
  assert.equal(older.reviews.find((r) => r.id === "review-3")!.body, "Finished");
});
