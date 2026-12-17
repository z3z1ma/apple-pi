import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import { matchRecordLeaf } from "../src/select-records.ts";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, until } from "./harness.ts";
import { seedConsultation } from "./legacy-consultation.ts";

const spec = { title: "Which plan?", fields: [{ kind: "text" as const, id: "plan", label: "Plan" }] };
const base = { task: 1, title: "Review" };
async function setup() {
  const state = tempDir("legacy-decision-state-");
  const work = tempDir("legacy-decision-work-");
  const provider = scriptedProvider({ Mira: [say("Noted."), say("Thanks.")] });
  const host = await startHost(state, work, provider.faux);
  await host.call(null, "task_create", { title: "Choice to make" });
  await host.call("Mira", "task_join", { task: 1 });
  const mira = host.store.requireTrajectory("Mira").id;
  return { state, work, host, mira, provider };
}

test("consultation creation and review methods are not callable from the host or model", async () => {
  const { host } = await setup();
  assert.deepEqual(
    host.operations.filter((o) => o.name.startsWith("consult")),
    [],
  );
  for (const name of ["consult", "consultation_get", "consultation_followup", "consultation_contribute"]) {
    await assert.rejects(host.call(null, name, base));
    await assert.rejects(host.call("Mira", name, base));
  }
  assert.deepEqual(host.store.consultations.list(), []);
});

test("restart preserves sealed dissent and pending decisions, cancels unfinished advice, and never dispatches more model rounds", async () => {
  const { host, state, work, mira, provider } = await setup();
  const judgment = {
    participantId: mira,
    recommendation: "Alpha",
    answer: { plan: "a" },
    rationale: "Safer",
    dissent: "Keep rollback available",
  };
  const linked = seedConsultation(host, null, {
    ...base,
    phase: "peer_review",
    elicitation: spec,
    judgments: [judgment],
    reviewDecision: true,
  });
  const standalone = seedConsultation(host, null, { ...base, phase: "independent", reviewDecision: true });
  const advice = seedConsultation(host, null, { ...base, phase: "independent", reviewDecision: false });
  const reviewing = seedConsultation(host, null, {
    ...base,
    phase: "decision_review",
    decision: "Proceed",
    feedback: { rationale: "Accepted" },
  });
  const pending = seedConsultation(host, null, {
    ...base,
    phase: "followup",
    elicitation: spec,
    reviews: [judgment],
    followups: [
      {
        id: 1,
        participantIds: [mira],
        fieldId: "plan",
        kind: "clarification",
        question: "Why?",
        responses: [],
        status: "pending",
        createdAt: new Date().toISOString(),
        resolvedAt: null,
      },
    ],
  });
  const form = host.store.elicitations.create(null, 1, spec);
  const prelinked = seedConsultation(host, null, {
    ...base,
    phase: "contribution_review",
    elicitationId: form.id,
    elicitation: spec,
    contributions: [
      {
        id: 1,
        createdAt: new Date().toISOString(),
        kind: "constraint",
        round: "contribution_review",
        text: "Check rollback",
      },
    ],
  });
  await host.stop();
  const db = new DatabaseSync(join(state, "workspace.db"));
  try {
    db.prepare(
      `INSERT INTO consultation_attempts(consultation_id,task_id,participant_id,phase,model,effort,started_at) VALUES(?,1,?,'independent','faux','low',?)`,
    ).run(standalone.id, mira, new Date().toISOString());
  } finally {
    db.close();
  }
  const next = await startHost(state, work, provider.faux);
  const { get } = next.store.consultations;
  await until(() => get(linked.id).phase === "awaiting_decision", "interrupted consultation recovered");
  assert.deepEqual(rows(state, "SELECT outcome FROM consultation_attempts"), [["interrupted"]]);
  assert.equal(next.store.accounting.taskUsage(1).direct.active_runs, 0);
  assert.deepEqual(get(linked.id).judgments, [judgment]);
  assert.deepEqual(get(linked.id).reviews, []);
  assert.equal(get(standalone.id).elicitationId, null);
  assert.equal(get(standalone.id).phase, "awaiting_decision");
  assert.equal(get(advice.id).phase, "cancelled");
  assert.ok(matchRecordLeaf(next.store, { consultation: { id: advice.id } }));
  assert.equal(get(reviewing.id).phase, "complete");
  assert.equal(get(reviewing.id).decision, "Proceed");
  assert.deepEqual(get(reviewing.id).feedback, { rationale: "Accepted" });
  assert.equal(get(pending.id).followups?.[0]?.status, "cancelled");
  assert.deepEqual(get(pending.id).reviews, [judgment]);
  assert.equal(get(prelinked.id).elicitationId, form.id);
  assert.deepEqual(get(prelinked.id).contributions, prelinked.contributions);
  assert.equal(next.store.elicitations.pending().length, 3);
  await assert.rejects(next.call("Mira", "consultation_decide", { id: standalone.id, decision: "Agent answer" }));
  await assert.rejects(next.call("Mira", "consultation_cancel", { id: standalone.id }));
  await next.call(null, "consultation_decide", { id: standalone.id, decision: "Proceed" });
  await assert.rejects(next.call(null, "consultation_decide", { id: standalone.id, decision: "Overwrite" }));
  assert.equal(get(standalone.id).decision, "Proceed");
  const id = get(linked.id).elicitationId!;
  await next.call(null, "elicitation_answer", { id, answer: { plan: "b" } });
  await until(() => get(linked.id).phase === "complete", "linked answer saved");
  assert.deepEqual(get(linked.id).decision, { plan: "b" });
  assert.deepEqual(get(linked.id).decisionReviews, []);
  assert.deepEqual(provider.requests, {});
  assert.deepEqual(rows(state, "SELECT count(*) FROM consultation_attempts"), [[1]]);
  await next.stop();
  const again = await startHost(state, work, provider.faux);
  assert.deepEqual(again.store.consultations.get(linked.id).judgments, [judgment]);
  assert.equal(again.store.elicitations.list().length, 3);
  assert.equal(again.store.elicitations.pending().length, 2);
});

test("restart recovers a question with its original retired requester and does not deliver to an archived trajectory", async () => {
  const { host, state, work, mira, provider } = await setup();
  seedConsultation(host, "Mira", { ...base, phase: "independent", elicitation: spec });
  await host.stop();
  const db = new DatabaseSync(join(state, "workspace.db"));
  try {
    db.prepare("UPDATE trajectories SET retired_at=? WHERE id=?").run(new Date().toISOString(), mira);
  } finally {
    db.close();
  }
  const next = await startHost(state, work, provider.faux);
  await until(() => next.store.consultations.get(1).phase === "awaiting_decision", "retired requester preserved");
  assert.equal(next.store.elicitations.owner(1), mira);
  const before = rows(state, "SELECT count(*) FROM messages");
  await next.call(null, "elicitation_answer", { id: 1, answer: { plan: "b" } });
  await until(() => next.store.consultations.get(1).phase === "complete", "linked answer saved");
  assert.deepEqual(rows(state, "SELECT count(*) FROM messages"), before);
  assert.deepEqual(provider.requests, {});
});

test("existing consultation wait resumes once with the linked answer, including after restart", async () => {
  const { host, state, work } = await setup();
  const { faux } = scriptedProvider({
    Mira: [call("select", { any: [{ consultation: { id: 1 } }] }), say("Decision recorded.")],
  });
  seedConsultation(host, "Mira", { ...base, elicitation: spec, reviewDecision: true });
  await host.stop();
  const next = await startHost(state, work, faux);
  await send(next, "Mira", "Wait for the old consultation.");
  await until(() => next.state().trajectories.find((t) => t.name === "Mira")?.select_wait, "select armed");
  await next.call(null, "elicitation_answer", { id: 1, answer: { plan: "b" } });
  await until(() => next.store.consultations.get(1).phase === "complete", "linked answer saved");
  await settled(next);
  const event = rows(state, "SELECT body FROM messages WHERE body LIKE 'Select resumed:%'");
  assert.equal(event.length, 1);
  assert.match(String(event[0]![0]), /"consultation".*"phase":"complete"/);
});

for (const silently of [false, true])
  test(`${silently ? "dismissing" : "cancelling"} a linked legacy question preserves evidence and settles both records`, async () => {
    const { host, state, mira } = await setup();
    const before = seedConsultation(host, "Mira", {
      ...base,
      elicitation: spec,
      reviews: [{ participantId: mira, recommendation: "A", rationale: "Low risk" }],
    });
    const prior = rows(state, "SELECT count(*) FROM messages");
    if (silently) host.dismissNeed("elicitation", before.elicitationId!);
    else await host.call(null, "elicitation_cancel", { id: before.elicitationId });
    await until(() => host.store.consultations.get(1).phase === "cancelled", "linked cancellation");
    const cancelled = host.store.consultations.get(1);
    assert.deepEqual(cancelled.reviews, before.reviews);
    const form = host.store.elicitations.get(before.elicitationId!);
    assert.equal(form.status, "cancelled");
    assert.equal(form.answer, null);
    assert.equal(cancelled.decision, null);
    assert.equal(Boolean(matchRecordLeaf(host.store, { consultation: { id: 1 } })), !silently);
    assert.equal(Boolean(matchRecordLeaf(host.store, { elicitation: { id: form.id } })), !silently);
    if (silently) {
      assert.equal(cancelled.dismissed, true);
      assert.equal(form.dismissed, true);
      assert.deepEqual(rows(state, "SELECT count(*) FROM messages"), prior);
    }
  });

test("task closure cancels a pending legacy question but never replaces a committed answer", async () => {
  const { host } = await setup();
  const pending = seedConsultation(host, null, { ...base, elicitation: spec });
  const committed = seedConsultation(host, null, { ...base, elicitation: spec });
  host.store.elicitations.answer(committed.elicitationId!, { plan: "a" });
  await host.call(null, "task_status", { task: 1, status: "closed", completion: "success" });
  await until(() => host.store.consultations.get(pending.id).phase === "cancelled", "task closed");
  assert.equal(host.store.elicitations.get(pending.elicitationId!).status, "cancelled");
  assert.deepEqual(host.store.consultations.get(committed.id).decision, { plan: "a" });
  assert.equal(host.store.consultations.get(committed.id).phase, "complete");
});
