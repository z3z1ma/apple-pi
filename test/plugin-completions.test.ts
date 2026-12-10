import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  beginRun,
  completionHistory,
  recoverRuns,
  settleRun,
  matchCompletion,
  interruptRuns,
} from "../extensions/completions.ts";
import type { Group } from "../extensions/peers.ts";

function groupAt(dir: string): Group {
  const group = {
    closed: false,
    sessionId: "same-foreground-session",
    dir,
    cwd: dir,
    members: new Map(),
    reservations: new Set(),
    spawning: new Set(),
    options: {},
    notifyHuman() {},
    changed() {},
  } satisfies Group;
  group.members.set("main", {});
  return group;
}

test("native completion journal recovers interrupted runs, preserves stable cursor, and deduplicates late settlement", () => {
  const dir = mkdtempSync(join(tmpdir(), "apple-pi-run-journal-"));
  const file = join(dir, "records", "runs.jsonl");
  try {
    const original = groupAt(dir);
    const first = beginRun(original, "main", original.sessionId);
    settleRun(original, first, { outcome: "success", result: null });
    const abandoned = beginRun(original, "main", original.sessionId);
    assert.deepEqual(
      completionHistory(original, "main").completions.map((r) => r.runId),
      [first.runId],
    );
    appendFileSync(file, '{"run":'); // torn terminal append is not a completion
    const reopened = groupAt(dir);
    recoverRuns(reopened);
    assert.equal(completionHistory(reopened, "main").cursor, abandoned.runId);
    assert.equal(matchCompletion(reopened, { agent: "main", after: first.runId })?.outcome, "interrupted");
    assert.equal(matchCompletion(reopened, { agent: "main", runId: first.runId })?.result, null);
    assert.equal(matchCompletion(reopened, { agent: "main", outcome: "success", after: first.runId }), undefined);
    const newRun = beginRun(reopened, "main", reopened.sessionId);
    assert.ok(BigInt(newRun.runId) > BigInt(abandoned.runId));
    interruptRuns(reopened, reopened.sessionId);
    settleRun(reopened, newRun, { outcome: "success" }); // late callback cannot override the terminal state
    assert.equal(matchCompletion(reopened, { agent: "main", runId: newRun.runId })?.outcome, "interrupted");
    const snapshot = readFileSync(file, "utf8");
    recoverRuns(groupAt(dir));
    assert.equal(readFileSync(file, "utf8"), snapshot, "recovery is idempotent");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
