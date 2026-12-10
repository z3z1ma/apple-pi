import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, until } from "./harness.ts";

test("context checkpoint trims older context but keeps transcript, batch and durable commitments", async () => {
  const state = tempDir("checkpoint-context-state-");
  const work = tempDir("checkpoint-context-work-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", { command: "echo old-result-7ad" }),
      call("context_checkpoint", { memory: "Milestone A complete", commitments: ["answer request 123"] }),
      say("Checkpoint continued"),
      say("Peer update read"),
    ],
    Sol: [call("send", { to: ["Mira"], message: "next milestone", wake: true }), say("Done")],
  });
  const host = await startHost(state, work, faux);
  await send(host, "Mira", "Initial prompt-7ad");
  await settled(host);
  assert.equal(requests.Mira!.length, 3);
  const next = JSON.stringify(requests.Mira![2]);
  assert.doesNotMatch(next, /old-result-7ad|Initial prompt-7ad/);
  assert.match(next, /Milestone A complete/);
  assert.match(next, /answer request 123/);
  assert.match(next, /Checkpoint saved as stack version/);
  const agent = host.store.trajectory("Mira")!;
  const transcript = readFileSync(join(state, "trajectories", agent.id, "transcript.jsonl"), "utf8");
  assert.match(transcript, /old-result-7ad/);
  assert.match(transcript, /Initial prompt-7ad/);
  const notes = rows(state, "SELECT note FROM stack_versions WHERE note LIKE 'context_checkpoint %'");
  assert.equal(notes.length, 1);
  assert.match(notes[0]![0], /answer request 123/);
  await host.call(null, "spawn", { name: "Sol", message: "Notify Mira" });
  await until(() => requests.Mira!.length === 4, "Mira wakes for peer update");
  await settled(host);
  const report = await host.call(null, "diagnostics", { trajectory: "Mira" });
  const data = JSON.parse(report.text);
  assert.equal(data.trajectories[0].recorded_runs, 2);
  assert.equal(data.trajectories[0].peer_wake_runs, 1);
  assert.equal(data.trajectories[0].peer_or_watcher_no_tool_runs, 1);
});

test("provider refusal of a checkpoint restores known-good context and subsequent events", async () => {
  const state = tempDir("checkpoint-context-rollback-");
  const work = tempDir("checkpoint-context-work-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("context_checkpoint", { memory: "refuse-me-checkpoint" }),
      () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid_request_error: refused" }),
      say("Recovered"),
    ],
  });
  const host = await startHost(state, work, faux);
  await send(host, "Mira", "Keep original-7ad");
  await until(() => (requests.Mira?.length ?? 0) >= 3, "checkpoint rollback retry");
  await settled(host);
  const recovered = JSON.stringify(requests.Mira![2]);
  assert.match(recovered, /Keep original-7ad/);
  assert.match(recovered, /rolled back to known-good/);
  assert.equal(rows(state, "SELECT count(*) FROM stack_versions WHERE origin = 'rollback'")[0]![0], 1);
});

test("record-only checkpoint preserves context and reset retains the whole tool batch", async () => {
  const state = tempDir("checkpoint-context-batch-");
  const work = tempDir("checkpoint-context-work-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("context_checkpoint", { memory: "record-only", reset: false }),
      () =>
        fauxAssistantMessage(
          [
            fauxToolCall("context_checkpoint", { memory: "trim-now" }),
            fauxToolCall("bash", { command: "echo same-batch-tail-7ad" }),
          ],
          { stopReason: "toolUse" },
        ),
      say("Complete"),
    ],
  });
  const host = await startHost(state, work, faux);
  await send(host, "Mira", "Original memo-7ad");
  await settled(host);
  assert.match(JSON.stringify(requests.Mira![1]), /Original memo-7ad/);
  const trimmed = JSON.stringify(requests.Mira![2]);
  assert.doesNotMatch(trimmed, /Original memo-7ad|record-only/);
  assert.match(trimmed, /same-batch-tail-7ad/);
  const calls = rows(state, "SELECT name, result_seq FROM tool_calls ORDER BY call_seq, name");
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => Number.isInteger(c[1])));
});
