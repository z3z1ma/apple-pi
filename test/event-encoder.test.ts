import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostState, HumanMail } from "../src/browser-contract.ts";
import { applyChanges, stateChanges } from "../src/changes.ts";
import { eventEncoder } from "../src/event-encoder.ts";

const mail = (id: number): HumanMail => ({
  id,
  sender: null,
  task_id: null,
  body: "message",
  refs: null,
  created_at: "now",
  recipients: ["owner"],
  answers: null,
  is_request: 0,
});
const state = (model: string): HostState => ({
  host: { id: "id", hostname: "host", pid: 1, state_dir: "/", started_at: "now" },
  cwd: "/",
  model,
  humanMail: [mail(1), mail(2)],
  browsers: [],
  trajectories: [],
  requests: [],
  attention: [],
  bash: { total: 1, reserved: 0, queued: 0 },
  commands: [],
  tasks: [],
  views: [],
  terminals: [],
  extensions: [],
});

test("stable ID lists compare fresh nested values and send only changed rows", () => {
  const before = state("a");
  const after = state("a");
  assert.deepEqual(stateChanges(before, after), { fields: {}, lists: {} });
  const row = after.humanMail![1]!;
  row.recipients.push("member");
  const changes = stateChanges(before, after);
  assert.deepEqual(changes, { fields: {}, lists: { humanMail: { set: [row], removed: [] } } });
  assert.deepEqual(applyChanges(before, changes), after);
});

test("shared deltas distinguish stalled baselines and keep browser updates owner-only", () => {
  const encoder = eventEncoder();
  const stalled = state("old");
  const current = state("new");
  const next = state("new");
  next.supervisorRevision = "private";
  next.supervisorPaused = false;
  next.workspaceReport = "review-42";
  next.browsers!.push({ id: "b", url: "private", driver: null, opened_by: "owner", title: "tab" });
  let reads = 0;
  Object.defineProperty(next, "model", {
    enumerable: true,
    get: () => {
      reads++;
      return "new";
    },
  });
  const line = encoder.delta(current, next);
  assert.ok(line.endsWith("\n"));
  assert.ok(reads > 0);
  const initial = reads;
  assert.equal(encoder.delta(current, next), line);
  assert.equal(reads, initial);
  assert.deepEqual(applyChanges(current, JSON.parse(line).changes), next);
  assert.deepEqual(applyChanges(stalled, JSON.parse(encoder.delta(stalled, next)).changes), next);
  const member = encoder.visible(next, true);
  assert.equal(encoder.visible(next, true), member);
  assert.deepEqual(member.browsers, []);
  assert.equal(member.supervisorRevision, undefined);
  assert.equal(member.supervisorPaused, undefined);
  assert.equal(member.workspaceReport, undefined);
  assert.deepEqual(JSON.parse(encoder.delta(encoder.visible(current, true), member)), {
    type: "state",
    changes: { fields: {}, lists: {} },
  });
});
