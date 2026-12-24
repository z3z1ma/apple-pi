import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openStore } from "../src/store.ts";
import { readInbox, readReview } from "../src/supervision.ts";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "review-dismiss-"));
  const path = join(dir, "test.db");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = openStore(path);
  const db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    store.close();
  });
  store.addTrajectory(
    { id: "supervisor", name: "Supervisor", cwd: process.cwd(), started_by: null },
    { base_seq: -1, messages: [], origin: "start", note: null },
  );
  store.registerSupervisor("supervisor");
  const inbox = (scope, query = "") => readInbox(db, null, { query, scope, locale: "en", zone: "UTC" });
  return { store, db, inbox };
}

test("only queued reviews can be dismissed; dispatch and dismissal exclude one another", (t) => {
  const { store, db, inbox } = fixture(t);
  store.enqueueReview();
  store.enqueueReview();
  store.enqueueReview();
  store.dispatchReview("supervisor", false);
  const active = store.activeReview();
  const revision = store.supervisorRevision();
  assert.equal(store.dismissReview(active.id, "owner"), false);
  assert.equal(store.dismissReview(99, "owner"), false);
  assert.equal(store.supervisorRevision(), revision);
  assert.equal(store.dismissReview(2, "owner"), true);
  assert.notEqual(store.supervisorRevision(), revision);
  assert.equal(store.dismissReview(2, "other"), false);
  assert.deepEqual(store.activeReview(), active);
  assert.equal(db.prepare("SELECT dismissed_by FROM supervisor_reviews WHERE id=2").get().dismissed_by, "owner");
  const dismissed = readReview(db, "review-2");
  assert.equal(dismissed.status, "dismissed");
  assert.ok(dismissed.ended);
  assert.equal(dismissed.started, undefined);
  assert.equal(inbox("queued").queued, 1);
  assert.deepEqual(
    inbox("queued").reviews.map((r) => r.id),
    ["review-3"],
  );
  assert.equal(inbox("dismissed").reviews[0].status, "dismissed");
  assert.equal(inbox("all", "dismissed").reviews[0].id, "review-2");
  store.interruptReview(active.id);
  assert.equal(store.dismissReview(active.id, "owner"), false);
  assert.deepEqual(
    inbox("gaps").reviews.map((r) => r.id),
    ["review-1"],
  );
  store.dispatchReview("supervisor", false);
  assert.equal(store.activeReview().id, 3);
});

test("dismissing automatic work clears its queue entry without releasing a pause or disabling future reviews", (t) => {
  const { store, db } = fixture(t);
  store.pauseSupervisor(true);
  const schedule = store.supervisorSchedule();
  db.exec("INSERT INTO supervisor_reviews(trigger) VALUES ('settled')");
  assert.equal(store.supervisorProgress().settled, 1);
  assert.equal(store.dismissReview(1, "owner"), true);
  assert.equal(store.supervisorProgress().settled, 0);
  assert.equal(store.reviewDue(true), false);
  assert.equal(store.supervisorPaused(), true);
  assert.deepEqual(store.supervisorSchedule(), schedule);
});

test("a large backlog cannot hide the running review or flatten the activity chart", (t) => {
  const { store, inbox } = fixture(t);
  store.enqueueReview();
  store.dispatchReview("supervisor", false);
  for (let i = 0; i < 111; i++) store.enqueueReview();
  const data = inbox("queued");
  assert.equal(data.queued, 111);
  assert.equal(data.reviews.length, 100);
  assert.equal(data.active.id, "review-1");
  assert.equal(data.active.limitMinutes, 5);
  assert.deepEqual(
    data.activity.map((r) => r.id),
    ["review-1"],
  );
});
