import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type AssistantMessage,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import { snapshotContext } from "../src/consultation-branch.ts";
import type { Consultation } from "../src/core/consultation.ts";
import type { ElicitationSpec } from "../src/core/elicitation.ts";
import { matchRecordLeaf } from "../src/select-records.ts";
import { rows, send, startHost, tempDir, until } from "./harness.ts";

const spec: ElicitationSpec = {
  title: "Which plan?",
  fields: [
    {
      id: "plan",
      label: "Plan",
      kind: "choice",
      options: [
        { value: "a", label: "A" },
        { value: "b", label: "B" },
      ],
    },
  ],
};
const judgment = (recommendation: string, value: string, dissent?: string) =>
  JSON.stringify({
    recommendation,
    rationale: `Reason for ${recommendation}`,
    answer: { plan: value },
    ...(dissent ? { dissent } : {}),
  });
const get = (host: Awaited<ReturnType<typeof startHost>>, id = 1): Consultation => host.store.consultations.get(id);
const phase = (host: Awaited<ReturnType<typeof startHost>>, p: Consultation["phase"], id = 1) =>
  until(() => get(host, id).phase === p && get(host, id), `${p} phase`);

function provider(route: (wire: string) => string | AssistantMessage | Promise<string | AssistantMessage>) {
  const faux = fauxProvider();
  const requests: string[] = [];
  const respond: FauxResponseFactory = async (context) => {
    faux.appendResponses([respond]);
    const wire = JSON.stringify(context);
    requests.push(wire);
    const reply = await route(wire);
    return typeof reply === "string" ? fauxAssistantMessage(reply) : reply;
  };
  faux.setResponses([respond, respond, respond, respond]);
  return { faux, requests };
}
async function setup(host: Awaited<ReturnType<typeof startHost>>) {
  await host.call(null, "task_create", { title: "Choice to make" });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call("Kit", "task_join", { task: 1 });
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function combinedRoute(gate: Promise<void>) {
  return async (wire: string) => {
    if (!wire.includes("ephemeral deliberation branch")) return "Parent work recorded.";
    const mira = wire.includes("branch of participant Mira");
    if (wire.includes("Form your independent recommendation")) {
      if (mira) {
        await gate;
        return judgment("PRIVATE-VOTE-MIRA", "a");
      }
      return judgment("PRIVATE-VOTE-KIT", "b");
    }
    if (wire.includes("Critique the independent judgments"))
      return mira ? judgment("Keep A", "a") : judgment("Keep B", "b", "B avoids rework.");
    return mira ? judgment("Still A", "a", "A remains safer.") : judgment("Human chose B correctly", "b");
  };
}
function assertCombinedVotes(awaiting: Consultation) {
  assert.equal(awaiting.judgments.length, 2);
  assert.deepEqual(awaiting.votes?.judgments?.[0]?.choices, [
    { value: "a", count: 1 },
    { value: "b", count: 1 },
  ]);
  assert.equal(awaiting.reviews[1]?.dissent, "B avoids rework.");
}
function assertIndependentIsolation(requests: string[]) {
  const initial = requests.filter((wire) => wire.includes("Form your independent recommendation"));
  assert.equal(initial.length, 2);
  const mira = initial.find((wire) => wire.includes("branch of participant Mira"))!;
  const kit = initial.find((wire) => wire.includes("branch of participant Kit"))!;
  assert.match(mira, /MIRA-PRIVATE-EVIDENCE/);
  assert.doesNotMatch(mira, /KIT-PRIVATE-EVIDENCE|PRIVATE-VOTE-KIT|toolsAdded/);
  assert.match(kit, /KIT-PRIVATE-EVIDENCE/);
  assert.doesNotMatch(kit, /MIRA-PRIVATE-EVIDENCE|PRIVATE-VOTE-MIRA|toolsAdded/);
}
function assertReviewsSeeOnlyPriorRound(requests: string[]) {
  const reviews = requests.filter((wire) => wire.includes("Critique the independent judgments"));
  assert.equal(reviews.length, 2);
  for (const wire of reviews) {
    assert.match(wire, /PRIVATE-VOTE-MIRA/);
    assert.match(wire, /PRIVATE-VOTE-KIT/);
    assert.doesNotMatch(wire, /B avoids rework/);
  }
}

test("combined consultation isolates independent branches, publishes rounds atomically, preserves dissent and reviews human answer", async () => {
  const state = tempDir("consultation-state-");
  const gate = deferred();
  const { faux, requests } = provider(combinedRoute(gate.promise));
  const host = await startHost(state, tempDir("consultation-work-"), faux);
  await setup(host);
  await send(host, "Mira", "MIRA-PRIVATE-EVIDENCE");
  await send(host, "Kit", "KIT-PRIVATE-EVIDENCE");
  await until(() => host.state().trajectories.every((t) => t.state === "idle"), "parent work complete");
  const parentEntries = host.state().trajectories.map((t) => [t.id, host.entries(t.id).length]);
  await host.call(null, "consult", { task: 1, title: "Plan", elicitation: spec, reviewDecision: true });
  await until(
    () => rows(state, "SELECT count(*) FROM consultation_attempts WHERE ended_at IS NOT NULL")[0]?.[0] === 1,
    "first branch complete",
  );
  assert.equal(get(host).phase, "independent");
  assert.deepEqual(get(host).judgments, []);
  assert.deepEqual(get(host).progress, { total: 2, completed: 1, running: 1 });
  assertIndependentIsolation(requests);
  gate.resolve();
  const awaiting = await phase(host, "awaiting_decision");
  assert.ok(awaiting.elicitationId);
  assertCombinedVotes(awaiting);
  assertReviewsSeeOnlyPriorRound(requests);
  assert.equal(host.state().elicitations?.[0]?.status, "pending");
  assert.deepEqual(
    host
      .state()
      .attention.filter((event) => event.kind === "need")
      .map((event) => event.agent),
    ["human"],
  );
  await host.call(null, "elicitation_answer", { id: awaiting.elicitationId, answer: { plan: "b" } });
  const complete = await phase(host, "complete");
  assert.deepEqual(complete.decision, { plan: "b" });
  assert.equal(complete.decisionReviews[0]?.dissent, "A remains safer.");
  assert.equal(host.store.elicitations.get(awaiting.elicitationId).status, "answered");
  assert.deepEqual(host.state().elicitations, []);
  assert.deepEqual(host.state().consultations, []);
  assert.equal(host.state().attention.filter((event) => event.kind === "need").length, 1);
  assert.deepEqual(
    host.state().trajectories.map((t) => [t.id, host.entries(t.id).length]),
    parentEntries,
  );
  assert.equal(rows(state, "SELECT count(*) FROM consultation_attempts WHERE outcome='success'")[0]?.[0], 6);
  assert.deepEqual(
    rows(
      state,
      `SELECT d.wake FROM messages m JOIN deliveries d ON d.message_id=m.id WHERE m.body LIKE 'The human recorded a decision in consultation 1.%'`,
    ),
    [[0], [0]],
  );
  assert.equal(host.store.accounting.taskUsage(1).direct.inferences, 8);
  assert.deepEqual(rows(state, "SELECT snapshots FROM consultations"), [["[]"]]);
  await assert.rejects(host.call(null, "consultation_cancel", { id: 1 }), /already complete/);
});

test("standalone consultation survives interrupted round, obeys task capacity and supports a human decision", async () => {
  const state = tempDir("consultation-state-");
  const work = tempDir("consultation-work-");
  const gate = deferred();
  const first = provider(async () => {
    await gate.promise;
    return judgment("Uncommitted", "a");
  });
  const host = await startHost(state, work, first.faux);
  await setup(host);
  await host.call(null, "budget", { task: 1, budget: { max_concurrent_runs: 1 } });
  await host.call(null, "consult", { task: 1, title: "Standalone", reviewDecision: true });
  await until(() => first.requests.length === 1, "one branch admitted");
  assert.equal(host.store.accounting.taskUsage(1).direct.active_runs, 1);
  assert.equal(host.store.taskExecution.status(1).idle, false);
  await host.stop();
  gate.resolve();
  const second = provider((wire) =>
    judgment(wire.includes("Review the human") ? "Human decision considered" : "After restart", "a"),
  );
  const restarted = await startHost(state, work, second.faux);
  const awaiting = await phase(restarted, "awaiting_decision");
  assert.equal(awaiting.elicitationId, null);
  assert.equal(restarted.state().attention.filter((event) => event.kind === "need").length, 1);
  assert.equal(awaiting.judgments.length, 2);
  assert.equal(awaiting.judgments[0]?.recommendation, "After restart");
  assert.equal(second.requests.length, 4);
  await assert.rejects(restarted.call("Mira", "consultation_decide", { id: 1, decision: "A" }), /human/);
  await restarted.call(null, "consultation_decide", { id: 1, decision: "Proceed with A" });
  const complete = await phase(restarted, "complete");
  assert.equal(complete.decision, "Proceed with A");
  assert.equal(complete.decisionReviews.length, 2);
  assert.deepEqual(
    rows(state, "SELECT outcome,count(*) FROM consultation_attempts GROUP BY outcome ORDER BY outcome"),
    [
      ["interrupted", 1],
      ["success", 6],
    ],
  );
  assert.equal(
    rows(
      state,
      `SELECT count(*) FROM consultation_attempts a JOIN consultation_attempts b ON a.id<b.id AND a.ended_at>b.started_at`,
    )[0]?.[0],
    0,
  );
});

test("task cancel aborts active branches, prevents later round writes, and closes linked pending decisions", async () => {
  const state = tempDir("consultation-state-");
  const gate = deferred();
  const { faux, requests } = provider(async (wire) => {
    if (wire.includes("Abort these")) await gate.promise;
    return judgment("A", "a");
  });
  const host = await startHost(state, tempDir("consultation-work-"), faux);
  await setup(host);
  await host.call(null, "consult", { task: 1, title: "Abort these" });
  await until(() => requests.length === 2, "branches dispatched");
  const result = await host.call(null, "task_control", { task: 1, action: "cancel" });
  assert.equal(result.idle, true);
  assert.equal(get(host).phase, "cancelled");
  gate.resolve();
  await host.call(null, "task_control", { task: 1, action: "resume" });
  await host.call(null, "consult", { task: 1, title: "Combined", elicitation: spec });
  const awaiting = await phase(host, "awaiting_decision", 2);
  await host.call(null, "task_status", { task: 1, status: "closed", completion: "success" });
  await phase(host, "cancelled", 2);
  assert.equal(host.store.elicitations.get(awaiting.elicitationId!).status, "cancelled");
  assert.equal(get(host).judgments.length, 0);
});

test("standalone typed votes count abstentions and errors without turning them into recommendations", async () => {
  const { faux } = provider((wire) =>
    wire.includes("branch of participant Mira")
      ? JSON.stringify({
          recommendation: "No choice",
          rationale: "Insufficient evidence",
          abstain: true,
          abstentionReason: "Need more data.",
        })
      : judgment("Invalid", "not-an-option"),
  );
  const host = await startHost(tempDir("consultation-state-"), tempDir("consultation-work-"), faux);
  await setup(host);
  await host.call(null, "consult", { task: 1, title: "Typed standalone", elicitation: spec, askHuman: false });
  const result = await phase(host, "complete");
  assert.equal(result.elicitationId, null);
  assert.deepEqual(host.state().elicitations, []);
  assert.equal(result.judgments[0]?.abstentionReason, "Need more data.");
  assert.match(result.judgments[1]?.error ?? "", /Invalid answer/);
  assert.deepEqual(result.votes?.judgments, [
    { fieldId: "plan", participants: 2, abstentions: 1, errors: 1, missing: 0, choices: [] },
  ]);
});

test("requester awaits terminal review without a human-answer interruption and receives durable result", async () => {
  const state = tempDir("consultation-select-");
  const gate = deferred();
  let parentTurns = 0;
  const { faux } = provider(async (wire) => {
    if (wire.includes("ephemeral deliberation branch")) {
      if (wire.includes("Review the human")) await gate.promise;
      return judgment("A", "a");
    }
    parentTurns++;
    if (parentTurns === 1)
      return fauxAssistantMessage(
        fauxToolCall("consult", { task: 1, title: "Plan", elicitation: spec, reviewDecision: true }),
        { stopReason: "toolUse" },
      );
    if (parentTurns === 2)
      return fauxAssistantMessage(fauxToolCall("select", { any: [{ consultation: { id: 1 } }] }), {
        stopReason: "toolUse",
      });
    return "Done waiting.";
  });
  const host = await startHost(state, tempDir("consultation-work-"), faux);
  await setup(host);
  await send(host, "Mira", "Start consultation and wait.");
  const awaiting = await until(
    () => host.state().consultations?.find((c) => c.phase === "awaiting_decision"),
    "human decision",
  );
  await until(() => host.state().trajectories.find((t) => t.name === "Mira")?.select_wait, "requester select armed");
  await host.call(null, "elicitation_answer", { id: awaiting.elicitationId, answer: { plan: "b" } });
  await phase(host, "decision_review");
  assert.equal(parentTurns, 2);
  gate.resolve();
  await phase(host, "complete");
  await until(
    () => parentTurns === 3 && host.state().trajectories.find((t) => t.name === "Mira")?.state === "idle",
    "requester resumed",
  );
  const event = rows(state, "SELECT body FROM messages WHERE body LIKE 'Select resumed:%'");
  assert.equal(event.length, 1);
  assert.match(String(event[0]![0]), /"consultation".*"phase":"complete"/);
});

const detailed = (value: string, changeReason?: string) =>
  JSON.stringify({
    recommendation: `Choose ${value}`,
    rationale: "Review relevant evidence",
    answer: { plan: value },
    fieldAdvice: {
      plan: {
        rationale: "Field-specific reason",
        confidence: "medium",
        dissent: "Concern remains",
        evidence: ["Observed result"],
        assumptions: ["Assume baseline"],
        objections: ["Cost risk"],
        changeReason,
        optionCritiques: [
          { value: "a", critique: "Fast" },
          { value: "b", critique: "Robust" },
        ],
      },
      risk: { abstain: true, abstentionReason: "Not enough measurements" },
    },
  });
const followupSpec: ElicitationSpec = {
  ...spec,
  fields: [...spec.fields, { id: "risk", kind: "number", label: "Risk" }, { id: "memo", kind: "text", label: "Memo" }],
};
const reconsidered = (name: string) =>
  JSON.stringify({
    recommendation: `Reconsidered ${name}`,
    rationale: "New evidence",
    answer: { plan: "b" },
    fieldAdvice: {
      plan: { rationale: "Now prefer B", changeReason: "Revised after clarification", confidence: "high" },
    },
  });

function followupRoute(gate: Promise<void>) {
  return async (wire: string) => {
    if (!wire.includes("ephemeral deliberation branch")) return "Feedback noted.";
    const mira = wire.includes("branch of participant Mira");
    if (wire.includes("Answer the human's focused follow-up")) {
      if (!wire.includes("RECONSIDER-PLAN") && wire.includes("CLARIFY-EVIDENCE"))
        return JSON.stringify({
          recommendation: "Clarified evidence",
          rationale: "Explanation only",
          fieldAdvice: { plan: { rationale: "Clarified source" } },
        });
      if (mira) await gate;
      return reconsidered(mira ? "Mira" : "Kit");
    }
    if (wire.includes("Critique the independent judgments"))
      return detailed("b", mira ? "Peer identified additional risk" : "Unchanged after review");
    return detailed(mira ? "a" : "b");
  };
}

function verifyFieldAdvice(c: Consultation) {
  assert.equal(c.judgments[0]!.fieldAdvice!.plan!.rationale, "Field-specific reason");
  assert.equal(c.judgments[0]!.fieldAdvice!.plan!.confidence, "medium");
  assert.deepEqual(c.judgments[0]!.fieldAdvice!.plan!.evidence, ["Observed result"]);
  assert.equal(c.judgments[0]!.fieldAdvice!.plan!.optionCritiques![1]!.critique, "Robust");
  assert.equal(c.reviews[0]!.fieldAdvice!.plan!.changeReason, "Peer identified additional risk");
  assert.deepEqual(
    c.votes!.judgments!.map(({ fieldId, abstentions, missing, errors }) => ({ fieldId, abstentions, missing, errors })),
    [
      { fieldId: "plan", abstentions: 0, missing: 0, errors: 0 },
      { fieldId: "risk", abstentions: 2, missing: 0, errors: 0 },
      { fieldId: "memo", abstentions: 0, missing: 2, errors: 0 },
    ],
  );
}

function assertUnsealed(c: Consultation) {
  assert.equal(c.phase, "followup");
  assert.equal(c.progress?.total, 2);
  assert.equal(c.progress?.completed, 1);
  assert.equal(c.followups?.[1]?.status, "pending");
  assert.deepEqual(c.followups?.[1]?.responses, []);
  assert.doesNotMatch(JSON.stringify(c), /Reconsidered Kit|Reconsidered Mira/);
}

test("field advice, targeted clarification and reconsideration retain sealed history across restart; human feedback is durable", async () => {
  const state = tempDir("consultation-followup-");
  const work = tempDir("consultation-work-");
  const gate = deferred();
  const first = provider(followupRoute(gate.promise));
  const host = await startHost(state, work, first.faux);
  await setup(host);
  await host.call(null, "consult", { task: 1, title: "Plan", elicitation: followupSpec });
  const awaiting = await phase(host, "awaiting_decision");
  verifyFieldAdvice(awaiting);
  const [mira, kit] = awaiting.participants;
  const request = {
    id: 1,
    fieldId: "plan",
    question: "CLARIFY-EVIDENCE",
    kind: "clarification",
    participantIds: [kit!.id],
  };
  await assert.rejects(host.call("Mira", "consultation_followup", request), /human/);
  await assert.rejects(host.call(null, "consultation_followup", { ...request, fieldId: "unknown" }), /Unknown/);
  await assert.rejects(
    host.call(null, "consultation_followup", { ...request, participantIds: ["outsider"] }),
    /participants/,
  );
  await host.call(null, "consultation_followup", request);
  const clarified = await until(
    () => get(host).followups?.[0]?.status === "complete" && get(host),
    "clarification sealed",
  );
  assert.equal(clarified.phase, "awaiting_decision");
  assert.deepEqual(
    clarified.followups![0]!.responses.map((r) => r.participantId),
    [kit!.id],
  );
  assert.deepEqual(clarified.followups![0]!.responses[0]!.answer, {});
  assert.equal(clarified.followups![0]!.responses[0]!.fieldAdvice!.plan!.rationale, "Clarified source");
  assert.deepEqual(clarified.judgments, awaiting.judgments);
  assert.deepEqual(clarified.reviews, awaiting.reviews);
  const clarificationRequests = first.requests.filter(
    (wire) => wire.includes("Answer the human's focused follow-up") && wire.includes("CLARIFY-EVIDENCE"),
  );
  assert.equal(clarificationRequests.length, 1);
  assert.match(clarificationRequests[0]!, /branch of participant Kit/);
  assert.match(clarificationRequests[0]!, /Peer identified additional risk/);
  const reconsider = { id: 1, fieldId: "plan", question: "RECONSIDER-PLAN", kind: "reconsideration" };
  await host.call(null, "consultation_followup", reconsider);
  await until(() => get(host).progress?.completed === 1, "one reconsideration complete");
  assertUnsealed(get(host));
  const formId = awaiting.elicitationId!;
  const answer = { plan: "a", risk: 0, memo: "Human choice" };
  await assert.rejects(host.call(null, "elicitation_answer", { id: formId, answer }), /follow-up/);
  await assert.rejects(host.call(null, "consultation_followup", reconsider), /not awaiting/);
  assert.equal(host.store.elicitations.get(formId).consultationId, 1);
  await host.stop();
  gate.resolve();

  const again = deferred();
  const second = provider(followupRoute(again.promise));
  const restarted = await startHost(state, work, second.faux);
  await until(() => get(restarted).progress?.completed === 1, "one retried reconsideration complete");
  assertUnsealed(get(restarted));
  assert.equal(get(restarted).progress?.restarted, true);
  assert.deepEqual(get(restarted).followups![0], clarified.followups![0]);
  const reconsiderationRequests = second.requests.filter((wire) =>
    wire.includes("Answer the human's focused follow-up"),
  );
  assert.equal(reconsiderationRequests.length, 2);
  for (const wire of reconsiderationRequests) {
    assert.match(wire, /Clarified source/);
    assert.doesNotMatch(wire, /Reconsidered Kit|Reconsidered Mira/);
  }
  again.resolve();
  const sealed = await phase(restarted, "awaiting_decision");
  assert.equal(sealed.followups![1]!.status, "complete");
  assert.deepEqual(
    sealed.followups![1]!.responses.map((r) => r.participantId),
    [mira!.id, kit!.id],
  );
  assert.equal(sealed.followups![1]!.responses[0]!.fieldAdvice!.plan!.changeReason, "Revised after clarification");
  assert.deepEqual(sealed.reviews, awaiting.reviews);
  await assert.rejects(
    restarted.call(null, "elicitation_answer", { id: formId, answer, feedback: { fields: { bad: "no" } } }),
    /Unknown feedback field/,
  );
  const feedback = { rationale: "Still choose A despite advice", fields: { plan: "Human accepts timing risk" } };
  await restarted.call(null, "elicitation_answer", { id: formId, answer, feedback });
  const complete = await phase(restarted, "complete");
  assert.deepEqual(complete.decision, answer);
  assert.deepEqual(complete.feedback, feedback);
  assert.deepEqual(restarted.store.elicitations.get(formId).feedback, feedback);
  assert.deepEqual(
    rows(
      state,
      "SELECT followup_id, outcome, count(*) FROM consultation_attempts WHERE followup_id IS NOT NULL GROUP BY followup_id,outcome ORDER BY 1,2",
    ),
    [
      [1, "success", 1],
      [2, "interrupted", 1],
      [2, "success", 3],
    ],
  );
  assert.equal(
    rows(
      state,
      "SELECT count(*) FROM messages WHERE body LIKE 'The human recorded a decision and feedback in consultation 1.%'",
    )[0]?.[0],
    2,
  );
  assert.deepEqual(complete.followups, sealed.followups);
});

for (const silently of [false, true])
  test(`${silently ? "dismissing" : "cancelling"} a linked human question during follow-up preserves prior advice and seals cancellation`, async () => {
    const state = tempDir("consultation-followup-cancel-");
    const gate = deferred();
    const { faux, requests } = provider(async (wire) => {
      if (wire.includes("Answer the human's focused follow-up")) await gate.promise;
      return judgment("Advice", "a");
    });
    const host = await startHost(state, tempDir("consultation-work-"), faux);
    await setup(host);
    await host.call("Mira", "consult", { task: 1, title: "Plan", elicitation: spec });
    const before = await phase(host, "awaiting_decision");
    await host.call(null, "consultation_followup", {
      id: 1,
      fieldId: "plan",
      question: "Clarify",
      kind: "clarification",
    });
    await until(() => get(host).progress?.running === 2, "follow-up running");
    const prior = rows(state, "SELECT count(*) FROM messages");
    const calls = requests.length;
    if (silently) host.dismissNeed("elicitation", before.elicitationId!);
    else await host.call(null, "elicitation_cancel", { id: before.elicitationId });
    const cancelled = await phase(host, "cancelled");
    assert.deepEqual(cancelled.judgments, before.judgments);
    assert.equal(cancelled.followups?.[0]?.status, "cancelled");
    assert.deepEqual(cancelled.followups?.[0]?.responses, []);
    gate.resolve();
    assert.deepEqual(get(host), cancelled);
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
      assert.equal(requests.length, calls);
    }
  });

test("silent dismissal retains forms and standalone advice across restart without notifying or reviewing", async () => {
  const state = tempDir("decision-dismiss-");
  const work = tempDir("consultation-work-");
  const { faux, requests } = provider(() => judgment("Advice", "a"));
  const host = await startHost(state, work, faux);
  await setup(host);
  await host.call("Mira", "elicit", { ...spec, task: 1 });
  await host.call("Mira", "consult", { task: 1, title: "Which option?", reviewDecision: true });
  const before = await phase(host, "awaiting_decision");
  const prior = rows(state, "SELECT count(*) FROM messages");
  host.dismissNeed("elicitation", 1);
  host.dismissNeed("consultation", 1);
  assert.throws(() => host.dismissNeed("consultation", 1));
  assert.throws(() => host.dismissNeed("elicitation", 1));
  assert.deepEqual(host.state().elicitations, []);
  assert.deepEqual(host.state().consultations, []);
  await host.stop();
  const restarted = await startHost(state, work, faux);
  const c = get(restarted);
  assert.equal(c.dismissed, true);
  assert.equal(c.decision, null);
  assert.deepEqual(c.reviews, before.reviews);
  const form = restarted.store.elicitations.get(1);
  assert.equal(form.dismissed, true);
  assert.equal(form.answer, null);
  assert.equal(restarted.store.decisions.page({ task: 1, status: "cancelled" }).total, 2);
  assert.equal(matchRecordLeaf(restarted.store, { elicitation: { id: 1 } }), undefined);
  assert.equal(matchRecordLeaf(restarted.store, { consultation: { id: 1 } }), undefined);
  assert.deepEqual(rows(state, "SELECT count(*) FROM messages"), prior);
  assert.equal(requests.length, 4);
});

test("human input goes to the next whole round, never to later branches of a running round", async () => {
  const state = tempDir("consultation-input-");
  const work = tempDir("consultation-work-");
  const independent = deferred();
  const peer = deferred();
  const first = provider(async (wire) => {
    if (wire.includes("Form your independent recommendation")) await independent.promise;
    else await peer.promise;
    return judgment("Initial", "a");
  });
  const host = await startHost(state, work, first.faux);
  await setup(host);
  await host.call(null, "budget", { task: 1, budget: { max_concurrent_runs: 1 } });
  await host.call(null, "consult", { task: 1, title: "Plan", elicitation: spec, reviewDecision: true });
  await until(() => first.requests.length === 1, "one independent branch");
  const input = { id: 1, kind: "proposal", text: "  EARLY-IDEA  ", fieldId: "plan" };
  const contribute = "consultation_contribute";
  await assert.rejects(host.call("Mira", contribute, input), /human/);
  await assert.rejects(host.call(null, contribute, { ...input, fieldId: "bad" }), /Unknown/);
  await assert.rejects(host.call(null, contribute, { ...input, text: "  " }), /blank/);
  await host.call(null, contribute, input);
  independent.resolve();
  await until(() => first.requests.length === 3, "one peer reviewer");
  assert.doesNotMatch(first.requests.slice(0, 2).join(""), /EARLY-IDEA/);
  assert.match(first.requests[2]!, /EARLY-IDEA/);
  await host.call(null, contribute, { id: 1, kind: "constraint", text: "LATE-LIMIT" });
  await host.call(null, contribute, { id: 1, kind: "challenge", text: "LATE-QUESTION" });
  const queued = get(host).contributions!;
  assert.deepEqual(
    queued.map(({ id, round, text }) => [id, round, text]),
    [
      [1, "peer_review", "EARLY-IDEA"],
      [2, "contribution_review", "LATE-LIMIT"],
      [3, "contribution_review", "LATE-QUESTION"],
    ],
  );
  await host.stop();
  peer.resolve();
  const review = deferred();
  const second = provider(async (wire) => {
    if (wire.includes("Critique the independent judgments")) return judgment("SEALED-PEER", "a");
    if (wire.includes("branch of participant Kit")) await review.promise;
    return judgment("NEW-ADVICE", "b");
  });
  const restarted = await startHost(state, work, second.faux);
  await until(() => second.requests.length === 4, "second contribution reviewer");
  const current = get(restarted);
  assert.equal(current.phase, "contribution_review");
  assert.equal(current.contributionReviews, undefined);
  assert.equal(current.elicitationId, null);
  assert.deepEqual(current.contributions, queued);
  await assert.rejects(restarted.call(null, contribute, input), /close/);
  for (const wire of second.requests.slice(0, 2)) {
    assert.match(wire, /EARLY-IDEA/);
    assert.doesNotMatch(wire, /LATE-LIMIT|LATE-QUESTION/);
  }
  for (const wire of second.requests.slice(2)) {
    assert.match(wire, /SEALED-PEER/);
    assert.match(wire, /EARLY-IDEA.*LATE-LIMIT.*LATE-QUESTION/);
    assert.doesNotMatch(wire, /NEW-ADVICE/);
  }
  review.resolve();
  const awaiting = await phase(restarted, "awaiting_decision");
  assert.deepEqual(awaiting.reviews, current.reviews);
  assert.deepEqual(awaiting.votes?.contributionReviews?.[0]?.choices, [{ value: "b", count: 2 }]);
  assert.equal(awaiting.decision, null);
  await restarted.call(null, "elicitation_answer", { id: awaiting.elicitationId, answer: { plan: "a" } });
  const done = await phase(restarted, "complete");
  assert.deepEqual(done.decision, { plan: "a" });
  assert.equal(second.requests.length, 6);
  for (const wire of second.requests.slice(4)) assert.match(wire, /NEW-ADVICE.*LATE-LIMIT/);
});

test("standalone consultation bounds early contributions and needs no extra round for pre-review input", async () => {
  const { faux, requests } = provider(() => judgment("Advice", "a"));
  const host = await startHost(tempDir("consultation-input-"), tempDir("consultation-work-"), faux);
  await setup(host);
  await host.call(null, "task_control", { task: 1, action: "pause" });
  await host.call(null, "consult", { task: 1, title: "Standalone" });
  const contribute = () =>
    host.call(null, "consultation_contribute", { id: 1, kind: "challenge", text: "TEAM-CHALLENGE" });
  for (let i = 0; i < 8; i++) await contribute();
  await assert.rejects(contribute(), /at most 8/);
  await host.call(null, "task_control", { task: 1, action: "resume" });
  const done = await phase(host, "complete");
  assert.equal(done.contributions?.length, 8);
  assert.equal(requests.length, 4);
  for (const wire of requests.slice(2)) assert.match(wire, /TEAM-CHALLENGE/);
  await assert.rejects(contribute(), /close/);
});

test("branch questions preserve linked context and preview labels but not sandbox code", async () => {
  const { faux, requests } = provider(() => judgment("Advice", "a"));
  const host = await startHost(tempDir("consultation-input-"), tempDir("consultation-work-"), faux);
  await setup(host);
  const visual = { title: "PREVIEW-CONTEXT", html: "<p>RAW-PREVIEW-CODE</p>" };
  const elicitation = {
    title: "Linked title",
    description: "Linked details",
    refs: ["task:1"],
    visual,
    fields: [
      {
        id: "plan",
        label: "Plan",
        kind: "choice",
        options: [{ value: "a", label: "A", visual: { ...visual, title: "OPTION-CONTEXT" } }],
      },
    ],
  };
  const snapshot = snapshotContext([
    fauxAssistantMessage(fauxToolCall("elicit", elicitation)),
    fauxAssistantMessage(fauxToolCall("consult", { elicitation })),
  ]);
  assert.match(snapshot, /OPTION-CONTEXT/);
  assert.doesNotMatch(snapshot, /RAW-PREVIEW-CODE/);
  await host.call(null, "consult", { task: 1, title: "Parent title", description: "Parent details", elicitation });
  await phase(host, "awaiting_decision");
  for (const wire of requests) {
    assert.match(
      wire,
      /Parent title.*Parent details.*Linked title.*Linked details.*task:1.*PREVIEW-CONTEXT.*OPTION-CONTEXT/,
    );
    assert.doesNotMatch(wire, /RAW-PREVIEW-CODE/);
  }
});

test("pre-linked elicitation cancellation stops contribution review without opening another decision", async () => {
  const gate = deferred();
  const { faux, requests } = provider(async (wire) => {
    if (wire.includes("Critique the independent judgments")) await gate.promise;
    if (wire.includes("Reconsider the sealed peer reviews")) await end.promise;
    return judgment("Advice", "a");
  });
  const end = deferred();
  const host = await startHost(tempDir("consultation-input-"), tempDir("consultation-work-"), faux);
  await setup(host);
  await host.call("Mira", "elicit", { task: 1, ...spec, deliberate: true });
  await until(() => requests.length === 4, "peer review started");
  const input = { id: 1, kind: "proposal", text: "Draft alternative" };
  await host.call(null, "consultation_contribute", input);
  gate.resolve();
  await until(() => requests.length === 6, "contribution review started");
  await assert.rejects(host.call(null, "elicitation_answer", { id: 1, answer: { plan: "a" } }), /finish/);
  await host.call("Mira", "elicitation_cancel", { id: 1 });
  const cancelled = await phase(host, "cancelled");
  end.resolve();
  assert.equal(cancelled.elicitationId, 1);
  assert.equal(cancelled.contributions?.length, 1);
  assert.equal(cancelled.contributionReviews, undefined);
  assert.equal(cancelled.reviews.length, 2);
  assert.equal(host.store.elicitations.list().length, 1);
});
