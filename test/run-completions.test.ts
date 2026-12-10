import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { Host } from "../src/host.ts";
import type { RunCompletion } from "../src/diagnostics.ts";
import { call, rows, say, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

async function history(host: Host, agent = "Mira") {
  return JSON.parse((await host.call(null, "completions", { agent })).text) as {
    cursor: string;
    completions: RunCompletion[];
  };
}

async function count(host: Host, n: number, agent = "Mira") {
  await until(
    () =>
      host.state().trajectories.find((t) => t.name === agent)?.state === "idle" &&
      rows(
        host.stateDir,
        `SELECT count(*) FROM run_completions c JOIN coordination_runs r ON r.id = c.run_id JOIN trajectories t ON t.id = r.trajectory_id WHERE t.name = '${agent}'`,
      )[0]?.[0] === n,
    `${agent} completes run ${n}`,
  );
}

test("structured finish, legacy prose, yield, explicit failure and provider failure are distinguished durably", async () => {
  const state = tempDir("completion-state-");
  const work = tempDir("completion-work-");
  const result = { answer: [1, null, false], nested: { ok: true } };
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("finish", { outcome: "success", message: "Done", status: "reviewed", result, refs: ["task:1"] }),
      say("I will wait here."),
      call("yield", { message: "Waiting" }),
      call("finish", { status: "failure", result: false }),
      () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid_request_error: unsupported" }),
    ],
  });
  const host = await startHost(state, work, faux);
  assert.deepEqual(await history(host), { cursor: "0", completions: [] });
  for (let i = 1; i <= 5; i++) {
    await send(host, "Mira", `Run ${i}`);
    await count(host, i);
  }
  assert.equal(requests.Mira!.length, 5, "finish and yield do not infer again");
  const recorded = await history(host);
  assert.deepEqual(
    recorded.completions.map((r) => r.outcome),
    ["failure", "failure", "suspended", "suspended", "success"],
  );
  assert.deepEqual(
    recorded.completions.map((r) => r.id),
    ["5", "4", "3", "2", "1"],
  );
  assert.equal(recorded.cursor, "5");
  assert.equal(recorded.completions[1]!.result, false);
  assert.equal(recorded.completions[2]!.message, "Waiting");
  assert.equal(recorded.completions[3]!.message, "I will wait here.");
  assert.deepEqual(recorded.completions[4]!.result, result);
  assert.equal(recorded.completions[4]!.status, "reviewed");
  assert.deepEqual(recorded.completions[4]!.refs, ["task:1"]);
  const last = host.state().trajectories.find((t) => t.name === "Mira")!.last_completion;
  assert.deepEqual(last, { runId: "5", outcome: "failure", completedAt: recorded.completions[0]!.endedAt });
  await host.stop();
  const second = await startHost(state, work, scriptedProvider({ Mira: [] }).faux);
  assert.deepEqual(await history(second), recorded);
});

test("a human Stop cancels an active run and a host shutdown interrupts another", async () => {
  const state = tempDir("completion-state-");
  const work = tempDir("completion-work-");
  const slow = say("a reply that streams for a while ".repeat(30));
  const { faux } = scriptedProvider({ Mira: [slow, slow] }, { tokensPerSecond: 10, tokenSize: { min: 1, max: 1 } });
  const host = await startHost(state, work, faux);
  const streaming = () =>
    until(() => host.partials().some((p) => p.type === "partial" && p.trajectory === "Mira"), "streaming");
  await send(host, "Mira", "Begin");
  await streaming();
  assert.deepEqual(await history(host), { cursor: "1", completions: [] }, "active run has cursor but is not complete");
  await host.stopTrajectory("Mira");
  await count(host, 1);
  assert.equal((await history(host)).completions[0]!.outcome, "cancelled");
  await send(host, "Mira", "Restart");
  await streaming();
  await host.stop();
  const second = await startHost(state, work, scriptedProvider({ Mira: [] }).faux);
  const recorded = await history(second);
  assert.equal(recorded.cursor, "2");
  assert.deepEqual(
    recorded.completions.map((r) => r.outcome),
    ["interrupted", "cancelled"],
  );
});

test("startup seals a run left open by a crashed host once without fabricating past outcomes", async () => {
  const state = tempDir("completion-state-");
  const work = tempDir("completion-work-");
  const host = await startHost(state, work, scriptedProvider({ Mira: [] }).faux);
  await host.stop();
  const db = new DatabaseSync(join(state, "workspace.db"));
  db.exec(`INSERT INTO coordination_runs (trajectory_id, host_id, start_seq, wake_ids, started_at)
    SELECT t.id, h.id, -1, '[]', h.started_at FROM trajectories t CROSS JOIN hosts h WHERE t.name = 'Mira';
    UPDATE hosts SET stopped_at = NULL, stop = NULL;`);
  db.close();
  const second = await startHost(state, work, scriptedProvider({ Mira: [] }).faux);
  const recorded = await history(second);
  assert.equal(recorded.cursor, "1");
  assert.equal(recorded.completions[0]?.outcome, "interrupted");
  await second.stop();
  const third = await startHost(state, work, scriptedProvider({ Mira: [] }).faux);
  assert.deepEqual(await history(third), recorded);
});
