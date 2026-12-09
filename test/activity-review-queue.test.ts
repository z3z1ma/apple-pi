import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { Inbox } from "../examples/activity/inbox.ts";
import { ReviewQueue } from "../examples/activity/review-queue.ts";
import type { Observation, SourceConfig } from "../examples/activity/adapter.ts";

const config: SourceConfig = {
  sourceKey: "shadow",
  adapter: "atlassian-attention",
  scopeFingerprint: "fixture",
  initialCutoff: "2020-01-01T00:00:00Z",
  mode: "list",
  policyVersion: "1",
};
const event = (revision = "1"): Observation => ({
  eventId: "event",
  revision,
  conversationKey: "c",
  occurredAt: "2025-01-01T00:00:00Z",
  kind: "fixture",
  title: "Synthetic",
  excerpt: "Local observation",
  direct: true,
});
const pass = { disposition: "pass" as const, note: "No follow-up required" };
const page = (revision = "1") => ({ items: [event(revision)], nextCursor: revision, more: false });

test("review queue covers preexisting and new revisions independently of active disposition and cursor", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "activity-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "inbox.sqlite");
  let inbox = new Inbox(path);
  t.after(() => inbox.close());
  inbox.registerSource(config);
  inbox.registerSource({ ...config, sourceKey: "legacy", adapter: "local-jsonl" });
  inbox.commitPage("shadow", 0, page());
  inbox.commitPage("legacy", 0, page());
  // Simulate a historical active row and its old disposition, not a new active path.
  inbox.db.exec(`UPDATE items SET eligible=1 WHERE source_key='legacy';
    UPDATE sources SET mode='all' WHERE source_key='legacy';
    INSERT INTO decisions VALUES('legacy','event','1','pass','Old decision',NULL,'2025-01-01T00:00:00Z');`);
  const sourceBefore = inbox.getSource("shadow");
  inbox.db.exec("DROP TABLE review_dispositions"); // old v1 file before ledger creation
  inbox.close();
  inbox = new Inbox(path);
  assert.deepEqual(inbox.getSource("shadow"), sourceBefore);
  const active = inbox.getConversation("legacy", "c")[0]!;
  const queue = new ReviewQueue(inbox);
  const [passive, a] = queue.listUnreviewed();
  assert.ok(passive);
  assert.equal(passive.eligible, 0);
  assert.deepEqual(a, active);
  assert.deepEqual(queue.listUnreviewed({ limit: 1 }), [passive]);
  assert.deepEqual(queue.listUnreviewed({ after: passive.seq }), [active]);
  assert.deepEqual(queue.listUnreviewed({ sourceKey: "shadow" }), [passive]);
  assert.equal(queue.recordReview(passive, pass), true);
  const original = queue.getReview(passive)!;
  assert.equal(queue.recordReview(passive, pass), false);
  assert.deepEqual(queue.getReview(passive), original);
  assert.throws(() => queue.recordReview(passive, { ...pass, note: "changed" }), /review_conflict/);
  assert.deepEqual(inbox.getSource("shadow"), sourceBefore);
  assert.deepEqual(queue.listUnreviewed(), [active]);
  assert.equal(queue.recordReview(active, { disposition: "consider", note: "Separate approval needed" }), true);
  assert.equal(inbox.status().counts!.decided, 1);
  assert.equal(inbox.status().counts!.reviewed, 2);
  assert.deepEqual(queue.listUnreviewed(), []);
  const other = new Inbox(path);
  t.after(() => other.close());
  const reopened = new ReviewQueue(other);
  assert.deepEqual(reopened.getReview(passive), original);
  inbox.commitPage("shadow", 1, page()); // replay exact revision
  assert.deepEqual(reopened.listUnreviewed(), []);
  inbox.commitPage("shadow", 2, page("2"));
  const revised = reopened.listUnreviewed()[0]!;
  assert.equal(revised.revision, "2");
  assert.equal(revised.eligible, 0);
  assert.equal(reopened.recordReview(revised, { disposition: "ask", note: "Needs clarification" }), true);
  assert.deepEqual(queue.listUnreviewed(), []);
  assert.equal(inbox.db.prepare("PRAGMA integrity_check").get()!.integrity_check, "ok");
});

test("review validation and explicit local CLI", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "activity-review-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "inbox.sqlite");
  const inbox = new Inbox(path);
  t.after(() => inbox.close());
  inbox.registerSource(config);
  inbox.commitPage("shadow", 0, page());
  const queue = new ReviewQueue(inbox),
    item = queue.listUnreviewed()[0]!;
  assert.throws(() => queue.recordReview(item, { ...pass, note: " " }), /invalid_review/);
  assert.throws(() => queue.recordReview(item, { ...pass, note: "a".repeat(8193) }), /invalid_review/);
  assert.throws(() => queue.recordReview(item, { ...pass, target_ref: "task:1" } as typeof pass), /invalid_review/);
  assert.throws(() => queue.recordReview({ ...item, revision: "missing" }, pass), /unknown_item/);
  assert.throws(() => queue.listUnreviewed({ limit: 0 }), /invalid_limit/);
  assert.throws(() => queue.listUnreviewed({ after: -1 }), /invalid_after/);
  const cli = new URL("../examples/activity/review-queue.ts", import.meta.url);
  const args = [decodeURIComponent(cli.pathname), path];
  const run = (...extra: string[]) =>
    JSON.parse(execFileSync(process.execPath, [...args, ...extra], { encoding: "utf8" }));
  assert.deepEqual(run("list", "1"), [{ ...item }]);
  const data = JSON.stringify({
    source_key: item.source_key,
    event_id: item.event_id,
    revision: item.revision,
    ...pass,
  });
  assert.deepEqual(run("record", data), { inserted: true });
  assert.deepEqual(run("record", data), { inserted: false });
  assert.deepEqual(run("list"), []);
  assert.equal(spawnSync(process.execPath, [...args, "record", "{}"]).status, 1);
  assert.equal(inbox.status().counts!.decided, 0);
});
