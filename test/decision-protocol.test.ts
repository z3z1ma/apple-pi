import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { matchRecordLeaf } from "../src/select-records.ts";
import { call, rows, say, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

const rollout = join(import.meta.dirname, "../examples/decisions/rollout/decision.json");

test("a scripted agent can discover the authoring reference, ask from an artifact and wait separately for advice and authority", async () => {
  const state = tempDir("decision-state-");
  const cwd = tempDir("decision-work-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("elicit", (messages) => {
        const system = messages[0] as unknown as { sections: { preamble: string } };
        const guide = /See (\S+decisions\.md) for/.exec(system.sections.preamble)?.[1];
        assert.ok(guide);
        assert.match(readFileSync(guide, "utf8"), /window\.decision\.propose/);
        return { path: rollout };
      }),
      call("select", { any: [{ elicitation: { id: 1, after: 0 } }] }),
      call("elicitation_get", { id: 1 }),
      call("select", { any: [{ elicitation: { id: 1, after: 1 } }] }),
      say("Done"),
    ],
    Kit: [],
  });
  const host = await startHost(state, cwd, faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await send(host, "Mira", "Prepare the search pilot.");
  const armed = (after: number) => rows(state, `SELECT events FROM select_waits`)[0]?.[0]?.includes(`"after":${after}`);
  await until(() => armed(0), "first contribution wait");
  assert.equal(host.store.consultations.active().length, 0);
  const input = { to: ["decision:1"], revision: 1, message: "Wait for support coverage", answer: { percent: 5 } };
  await assert.rejects(host.call("Kit", "send", { ...input, answer: { percent: 101 } }), /finite number ≥ 0 ≤ 100/);
  assert.equal(armed(0), true);
  await host.call("Kit", "send", input);
  await until(() => armed(1), "next contribution or terminal wait");
  assert.equal(host.store.elicitations.get(1).answer, null);
  assert.match(JSON.stringify(requests.Mira?.[2]), /contributionId/);
  assert.match(JSON.stringify(requests.Mira?.[3]), /Wait for support coverage/);
  const answer = { percent: 10, hours: 24 };
  await host.call(null, "elicitation_answer", { id: 1, answer });
  await until(() => requests.Mira?.length === 5, "agent sees human answer");
  const events = rows(state, "SELECT body FROM messages WHERE body LIKE 'Select resumed:%' ORDER BY id");
  assert.equal(events.length, 2);
  assert.match(events[1]![0], /"answer":\{"percent":10,"hours":24\}/);
  assert.doesNotMatch(events[1]![0], /<script>/);
});

test("short questions and replacements share one identity; revised actions require an exact version", async () => {
  const host = await startHost(
    tempDir("decision-state-"),
    tempDir("decision-work-"),
    scriptedProvider({ Mira: [say("OK")] }).faux,
  );
  await host.call(null, "spawn", { name: "Kit", message: "" });
  const first = await host.call("Mira", "elicit", { title: "Where?", options: ["US", "EU"] });
  assert.equal(first.ref, "decision:1");
  assert.equal(host.store.elicitations.get(1).spec.fields[0]?.id, "choice");
  const revised = { revise: 1, revision: 1, reason: "Allow other regions", title: "Where else?" };
  await assert.rejects(host.call("Kit", "elicit", revised), /requester/);
  await assert.rejects(host.call("Mira", "elicit", { ...revised, to: "human" }), /reassign/);
  await assert.rejects(host.call("Mira", "elicit", { ...revised, path: rollout }), /instead of/);
  await host.call("Kit", "send", { to: ["decision:1"], revision: 1, message: "US", answer: { choice: "US" } });
  await host.call("Mira", "elicit", revised);
  assert.deepEqual(matchRecordLeaf(host.store, { elicitation: { id: 1, after: 0 } }), {
    elicitation: { id: 1, status: "pending", revision: 2, contributionId: 1, contributionRevision: 1 },
  });
  await assert.rejects(host.call("Mira", "elicit", revised), /Stale/);
  await assert.rejects(host.call("Mira", "elicitation_cancel", { id: 1 }), /Stale/);
  assert.throws(() => host.dismissNeed("elicitation", 1, 1), /Stale/);
  const answer = { answer: "Both" };
  await assert.rejects(host.call(null, "elicitation_answer", { id: 1, answer }), /Stale/);
  await host.call(null, "elicitation_answer", { id: 1, revision: 2, answer });
  const report = {
    decision: "decision:1",
    kind: "revisited",
    successor: "elicitation:1",
    body: "More evidence",
    refs: ["decision:1@1"],
  };
  await assert.rejects(host.call("Kit", "decision_update", report), /different/);
  await host.call("Kit", "elicit", { title: "Check back?" });
  await host.call("Kit", "decision_update", { ...report, successor: "decision:2" });
  assert.equal(host.store.selectObservation({ subject: "decision:1" })?.subject, "elicitation:1");
  assert.equal(host.store.selectLink({ from: "observation:1", to: "elicitation:1@1" })?.to_ref, "decision:1@1");
  assert.equal(host.store.selectLink({ from: "observation:1", to: "decision:1@2" }), undefined);
  assert.equal(host.store.decisions.updates("elicitation:1")[0]?.successor, "elicitation:2");
});
