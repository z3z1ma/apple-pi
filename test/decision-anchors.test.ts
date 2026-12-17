import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import type { DecisionAnchor } from "../src/browser-contract.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const spec = (title: string) => ({
  title,
  description: "Historical body must not cross the anchor projection",
  fields: [{ kind: "text" as const, id: "reason", label: "Reason" }],
});

test("decision anchors retain model and script creation positions, legacy receipts, and canonical identity after retirement and restart", async () => {
  const stateDir = tempDir("decision-anchors-state-");
  const work = tempDir("decision-anchors-work-");
  const script = {
    Mira: [call("elicit", spec("Model question")), say("Waiting for your view."), say("Thanks."), say("Noted.")],
  };
  const host = await startHost(stateDir, work, scriptedProvider(script).faux);
  await send(host, "Mira", "Ask before proceeding.");
  await settled(host);
  const mira = host.store.requireTrajectory("Mira").id;
  const entries = host.entries("Mira");
  const callEntry = entries.find(
    (r) =>
      r.entry.type === "message" &&
      r.entry.message.role === "assistant" &&
      r.entry.message.content.some((b) => b.type === "toolCall" && b.name === "elicit"),
  )!;
  const result = entries.find(
    (r) => r.entry.type === "message" && r.entry.message.role === "toolResult" && r.entry.message.toolName === "elicit",
  )!;
  assert.ok(callEntry && result);
  const model = host.store.decisionAnchors(mira, -1, entries.at(-1)!.seq);
  assert.equal(model.length, 1);
  assert.equal(model[0]!.seq, callEntry.seq);
  assert.equal(model[0]!.title, "Model question");
  assert.deepEqual(host.store.decisionAnchors(mira, result.seq, result.seq), []);

  const tail = entries.at(-1)!.seq;
  await host.call("Mira", "elicit", spec("Script question"));
  assert.deepEqual(
    host.store.decisionAnchors(mira, tail, tail).map((r) => r.title),
    ["Script question"],
  );
  await host.call(null, "task_create", { title: "Release" });
  const child = host.store.elicitations.create(mira, 1, spec("Linked form"), { seq: tail, callId: null });
  host.store.elicitations.cancel(child.id);
  const consultation = host.store.consultations.create(
    {
      requester: "Mira",
      requesterId: mira,
      task: 1,
      title: "Review",
      phase: "complete",
      participants: [],
      judgments: [],
      reviews: [],
      decisionReviews: [],
      elicitationId: child.id,
      askHuman: true,
      reviewDecision: true,
      decision: { reason: "Settled answer private body" },
      createdAt: new Date().toISOString(),
      resolvedAt: new Date().toISOString(),
    },
    mira,
    [],
    { seq: tail, callId: null },
  );
  const server = await serve(host, 0, () => {});
  const headers = { authorization: `Bearer ${await humanToken(server)}` };
  const get = (name: string, from: number, through: number) =>
    fetch(`${server.url}api/trajectories/${name}/decision-anchors?from=${from}&through=${through}`, { headers });
  const rows = async (name: string, from: number, through: number): Promise<DecisionAnchor[]> => {
    const response = await get(name, from, through);
    assert.equal(response.status, 200);
    return response.json();
  };
  const update = { kind: "outcome", body: "Consultation result verified", refs: ["task:1"] };
  await assert.rejects(
    host.call("Mira", "decision_update", { ...update, decision: `elicitation:${child.id}` }),
    /Use consultation:/,
  );
  await host.call("Mira", "decision_update", { ...update, decision: `consultation:${consultation.id}` });
  const window = await rows("Mira", tail, tail);
  assert.deepEqual(
    window.map((r) => [r.type, r.title]).sort((a, b) => a.join(":").localeCompare(b.join(":"))),
    [
      ["consultation", "Review"],
      ["elicitation", "Script question"],
    ],
  );
  assert.equal(window.find((r) => r.type === "consultation")!.id, consultation.id);
  assert.equal(window.find((r) => r.type === "consultation")!.updateCount, 1);
  assert.doesNotMatch(
    JSON.stringify(window),
    /Historical body|Settled answer private body|spec|answer|Consultation result verified/,
  );
  assert.equal((await get("Mira", tail, -1)).status, 400);
  await host.call(null, "fork", { name: "Kit", from: "Mira", entry: result.entry.id, message: "" });
  assert.deepEqual(await rows("Kit", -1, tail), [], "shared ancestor entries do not own another copy of a decision");

  // Simulate records made before source positions existed. Model and script creation receipts remain durable.
  // Include a legacy consultation receipt with only text (old script calls had no structured result JSON).
  const legacy = host.store.addScriptCall(mira, "consult", { task: 1, title: "Review" }, tail);
  host.store.endScriptCall(legacy, `Started consultation ${consultation.id}.`, false);
  const retrieval = host.store.addScriptCall(mira, "consultation_get", { id: consultation.id }, tail + 1);
  host.store.endScriptCall(retrieval, JSON.stringify(consultation), false, { consultation });
  const db = new DatabaseSync(join(stateDir, "workspace.db"));
  try {
    db.exec("UPDATE elicitations SET source_seq=NULL WHERE id IN (1,2); UPDATE consultations SET source_seq=NULL");
  } finally {
    db.close();
  }
  assert.deepEqual(
    (await rows("Mira", result.seq, result.seq)).map((r) => r.title),
    ["Model question"],
  );
  assert.deepEqual((await rows("Mira", tail, tail)).map((r) => r.title).sort(), ["Review", "Script question"]);
  assert.deepEqual(await rows("Mira", tail + 1, tail + 1), [], "a later retrieval is not another creation");
  await host.call(null, "elicitation_answer", { id: 1, answer: { reason: "Recorded answer" } });
  await host.call("Mira", "send", { to: ["decision:2"], revision: 1, message: "Please reconsider." });
  await host.call("Mira", "elicit", { ...spec("Revised question"), revise: 2, revision: 1, reason: "New evidence" });
  const revision = host.store.addScriptCall(mira, "elicit", { revise: 2, revision: 1 }, tail + 20);
  host.store.endScriptCall(revision, JSON.stringify(host.store.elicitations.get(2)), false);
  assert.deepEqual(await rows("Mira", tail + 20, tail + 20), [], "a revision receipt is not another creation");
  await host.call(null, "elicitation_cancel", { id: 2, revision: 2 });
  await settled(host);
  assert.equal((await rows("Mira", result.seq, result.seq))[0]!.status, "answered");
  await host.call(null, "retire", { names: ["Mira"] });
  assert.equal((await rows(mira, result.seq, result.seq))[0]!.status, "answered");
  await host.stop();
  await server.close();
  const restarted = await startHost(stateDir, work, scriptedProvider({}).faux);
  const revised = restarted.store.decisionAnchors(mira, tail, tail).find((r) => r.type === "elicitation")!;
  assert.equal(revised.revision, 2);
  assert.equal(revised.contributionCount, 1);
  assert.equal(restarted.store.decisions.updates(`consultation:${consultation.id}`)[0]?.authorId, mira);
  assert.equal(restarted.store.decisionAnchors(mira, result.seq, result.seq)[0]!.status, "answered");
  assert.deepEqual(
    restarted.store
      .decisionAnchors(mira, tail, tail)
      .map((r) => r.status)
      .sort(),
    ["cancelled", "complete"],
  );
});
