import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type AssistantMessage,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import type { Consultation } from "../src/core/consultation.ts";
import type { ElicitationSpec } from "../src/core/elicitation.ts";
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
