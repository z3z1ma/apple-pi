import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openStore } from "../src/store.ts";
import { readInbox, readReview, readSupervision } from "../src/supervision.ts";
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
  for (const row of history) assert.deepEqual(readReview(db, row.id), row);
  assert.equal(readReview(db, "run-999999"), null);
  const past = readInbox(db, null, { ...all, scope: "past", query: "original" });
  assert.deepEqual(
    past.reviews.map((r) => r.id),
    [history[1]!.id],
  );
  assert.equal(past.latest?.id, history[0]!.id);
  assert.equal(readInbox(db, null, { ...all, query: "about mira" }).reviews[0]?.id, history[0]!.id);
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

const all = { scope: "all", query: "", locale: "en-US", zone: "America/New_York" };
test("inbox pages omit details; search reaches beyond both the page and the excerpt", (t) => {
  const path = join(tempDir("inbox-"), "workspace.db");
  openStore(path).close();
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec(`WITH RECURSIVE n(id) AS (VALUES (1) UNION ALL SELECT id+1 FROM n WHERE id<205)
    INSERT INTO supervisor_reviews(id,requested,trigger,status,body)
    SELECT id,'2026-02-01T02:00:00Z','manual','reported',printf('%.*c',3000,'x')||'Résumé '||id FROM n;
    INSERT INTO supervisor_publications(id,author_id,at,body,refs,agents)
    VALUES (106,'old','2026-02-01T02:00:00Z','Same key','[]','[]');`);
  const page = readInbox(db, null, all);
  assert.equal(page.cursor, "review-106");
  assert.equal(page.activity.length, 32);
  assert.equal(page.reviews.length, 100);
  assert.equal(page.reviews[0]!.excerpt?.length, 481);
  assert.doesNotMatch(JSON.stringify(page), /Résumé|"(?:body|tools|shell|steering|refs)":/);
  const second = readInbox(db, page.cursor!, all);
  assert.equal(second.reviews[0]!.id, "publication-106");
  const third = readInbox(db, second.cursor!, all);
  assert.equal(third.hasMore, false);
  assert.equal(new Set([...page.reviews, ...second.reviews, ...third.reviews].map((r) => r.id)).size, 206);
  const query = "RÉSUMÉ Jan 31 request";
  const hits = readInbox(db, null, { ...all, query });
  const older = readInbox(db, hits.cursor!, { ...all, query });
  assert.equal(older.reviews[0]?.id, "review-105");
  db.exec(`UPDATE supervisor_reviews SET body=body||' Unique marker' WHERE id=1`);
  const match = readInbox(db, null, { ...all, query: query + " unique" });
  assert.deepEqual(
    match.reviews.map((r) => r.id),
    ["review-1"],
  );
  assert.match(readReview(db, "review-1")!.body!, /Unique marker/);
  assert.equal(readInbox(db, null, { ...all, query: "%_" }).reviews.length, 0);
  assert.equal(readReview(db, "review-1 OR 1=1"), null);
});
