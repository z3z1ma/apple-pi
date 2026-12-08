import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Inbox } from "../examples/activity/inbox.ts";
import type { Observation, SourceConfig } from "../examples/activity/adapter.ts";

const config: SourceConfig = {
  sourceKey: "a",
  adapter: "local-jsonl",
  scopeFingerprint: "fixture",
  initialCutoff: "2020-01-01T00:00:00Z",
  mode: "list",
  policyVersion: "1",
};
const event = (id = "x", rev = "1", direct = true): Observation => ({
  eventId: id,
  revision: rev,
  conversationKey: id,
  occurredAt: "2025-01-01T00:00:00Z",
  kind: "fixture",
  title: "Synthetic",
  excerpt: "Local observation",
  direct,
});
const page = (items: Observation[], cursor = "1") => ({ items, nextCursor: cursor, more: false });

test("atomic acceptance, CAS, namespace and revision identity, passive acquisition", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "activity-inbox-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Inbox(join(dir, "inbox.sqlite"));
  t.after(() => db.close());
  const second = new Inbox(join(dir, "inbox.sqlite"));
  t.after(() => second.close());
  db.registerSource(config);
  second.registerSource({ ...config, sourceKey: "b" });
  assert.deepEqual(db.commitPage("a", 0, page([event(), event(), event("passive", "1", false)])), {
    inserted: 2,
    advanced: true,
    eligible: 0,
  });
  assert.deepEqual(second.commitPage("a", 0, page([event("stale")])), { inserted: 0, advanced: false, eligible: 0 });
  assert.throws(
    () => db.commitPage("a", 1, page([event("rollback"), { ...event(), excerpt: "conflicting revision" }], "2")),
    /revision_conflict/,
  );
  assert.equal(db.getSource("a")!.cursor, "1");
  assert.equal(db.getSource("a")!.cursor_version, 1);
  assert.equal(db.status().counts!.total, 2);
  db.commitPage("a", 1, page([event("x", "2")], "2"));
  second.commitPage("b", 0, page([event()]));
  assert.throws(() => db.commitPage("a", 2, { ...page([], "2"), more: true }), /cursor_stalled/);
  assert.throws(
    () => db.commitPage("a", 2, page([event("valid"), { ...event(), direct: "bad" } as unknown as Observation], "3")),
    /invalid_record/,
  );
  assert.equal(db.getSource("a")!.cursor, "2");
  assert.ok(db.status().sources.every((s) => !Object.hasOwn(s, "cursor")));
  assert.deepEqual(
    db.getConversation("a", "x").map((i) => i.revision),
    ["2", "1"],
  );
  assert.equal(db.status().counts!.passive, 4);
  assert.equal(db.status().counts!.unreviewed, 4);
  db.recordHealth("a", 2, "temporary", "2025-01-02T00:00:00Z");
  assert.equal(db.getSource("a")!.cursor, "2");
  assert.equal(db.getSource("a")!.consecutive_errors, 1);
  db.commitPage("a", 2, page([], "2"));
  assert.equal(db.getSource("a")!.error_code, null);
  for (const mode of ["off", "direct", "all"] as const)
    assert.throws(() => db.registerSource({ ...config, mode } as unknown as SourceConfig), /invalid_config/);
  assert.throws(() => db.registerSource({ ...config, scopeFingerprint: "changed" }), /source_config_changed/);
  db.recordHealth("a", 2, "stale", null);
  assert.equal(db.getSource("a")!.error_code, null);
  db.db.prepare("UPDATE sources SET mode=? WHERE source_key=?").run("direct", "a");
  assert.throws(() => db.commitPage("a", 3, page([event("legacy-active")])), /source_disabled/);
  assert.equal(db.db.prepare("PRAGMA integrity_check").get()!.integrity_check, "ok");
});
