import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { Inbox } from "../examples/activity/inbox.ts";
import { ReviewQueue } from "../examples/activity/review-queue.ts";
// @ts-expect-error The housekeeping module is standalone JavaScript.
import { prune } from "../examples/activity/retention.mjs";

function fixture(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "activity-retention-"));
  const path = join(dir, "inbox.sqlite"),
    inbox = new Inbox(path);
  t.after(() => {
    inbox.close();
    rmSync(dir, { recursive: true, force: true });
  });
  inbox.registerSource({
    sourceKey: "src",
    adapter: "github-attention",
    scopeFingerprint: "fixture",
    initialCutoff: "2020-01-01T00:00:00Z",
    mode: "list",
    policyVersion: "1",
  });
  inbox.commitPage("src", 0, {
    items: ["1", "2", "3"].map((revision) => ({
      eventId: "a",
      revision,
      conversationKey: "a",
      occurredAt: "2020-01-01T00:00:00Z",
      kind: "fixture",
      title: "Fixture",
      excerpt: "Observation",
      direct: true,
    })),
    nextCursor: "keep",
    more: false,
  });
  inbox.db.exec(`UPDATE items SET received_at='2026-01-01T00:00:00.000Z' WHERE revision='1';
    UPDATE items SET received_at='2026-01-01T00:00:00.001Z' WHERE revision='2';
    UPDATE items SET received_at='2025-01-01T00:00:00.000Z' WHERE revision='3';
    INSERT INTO decisions VALUES('src','a','1','pass','Legacy decision',NULL,'2026-01-01T00:00:00Z');`);
  const review = new ReviewQueue(inbox);
  review.recordReview({ source_key: "src", event_id: "a", revision: "1" }, { disposition: "pass", note: "Reviewed" });
  inbox.recordHealth("src", 1, "rate_limited", "2026-01-31T00:00:00.000Z");
  return { dir, path, inbox, review };
}
const now = Date.parse("2026-01-31T00:00:00Z");

test("expires reviewed and unattended rows at the received-time boundary; retains health and cursor", (t) => {
  const { path, inbox, review } = fixture(t),
    before = inbox.getSource("src");
  assert.equal(prune(path, 30, now), 2);
  assert.equal(prune(path, 30, now), 0);
  assert.deepEqual(
    review.listUnreviewed().map((i) => i.revision),
    ["2"],
  );
  assert.deepEqual(inbox.getSource("src"), before);
  assert.equal(inbox.status().counts!.reviewed, 0);
  assert.equal(inbox.status().counts!.decided, 0);
  assert.equal(inbox.db.prepare("PRAGMA integrity_check").get()!.integrity_check, "ok");
});
test("fails closed on foreign-key dependencies and rolls back expired dispositions", (t) => {
  const { path, inbox } = fixture(t);
  inbox.db
    .exec(`CREATE TABLE triage_intents(source_key TEXT,event_id TEXT,revision TEXT,FOREIGN KEY(source_key,event_id,revision) REFERENCES items(source_key,event_id,revision));
    INSERT INTO triage_intents VALUES('src','a','1')`);
  assert.throws(() => prune(path, 30, now), /FOREIGN KEY/);
  assert.equal(inbox.status().counts!.total, 3);
  assert.equal(inbox.status().counts!.reviewed, 1);
  assert.equal(inbox.status().counts!.decided, 1);
});
test("explicit retention CLI is independent of acquisition deadlines and rejects invalid paths/windows", (t) => {
  const { dir, path, inbox } = fixture(t),
    config = join(dir, "config.json");
  const cli = decodeURIComponent(new URL("../examples/activity/retention.mjs", import.meta.url).pathname);
  assert.throws(() => prune(path, 7, now), /invalid retention/);
  assert.throws(() => prune(join(dir, "missing.sqlite"), 30, now), /invalid retention/);
  writeFileSync(
    config,
    JSON.stringify({ inbox: path, retentionDays: 30, sources: { github: { approvedUntil: "2000-01-01T00:00:00Z" } } }),
  );
  inbox.db.exec(`UPDATE items SET received_at='2000-01-01T00:00:00.000Z'`);
  assert.equal(spawnSync(process.execPath, [cli, config]).status, 0);
  assert.equal(inbox.status().counts!.total, 0);
  assert.equal(spawnSync(process.execPath, [cli]).status, 1);
});
