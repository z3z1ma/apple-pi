import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import {
  call,
  humanToken,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

function messageEntry(host: Awaited<ReturnType<typeof startHost>>, text: string) {
  return host.entries("Mira").find(({ entry }) => JSON.stringify(entry).includes(text))!;
}

test("rewind keeps trajectory, task, immutable record and effects while replacing the inference prefix", async () => {
  const state = tempDir("rewind-state-");
  const work = tempDir("rewind-work-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      say("First answer"),
      call("bash", { command: "echo retained > effect.txt" }),
      say("Discarded answer"),
      say("New answer"),
      say("After restart"),
    ],
  });
  let host = await startHost(state, work, faux);
  await host.call(null, "task_create", { title: "Rewind task" });
  await host.call("Mira", "task_join", { task: 1 });
  await send(host, "Mira", "Original question");
  await settled(host);
  const cut = messageEntry(host, "Original question");
  assert.ok(cut);
  await send(host, "Mira", "Discarded question");
  await settled(host);
  const id = host.store.trajectory("Mira")!.id;
  const before = host.entries(id);
  await host.rewindTrajectory(id, cut.entry.id);
  await settled(host);
  assert.equal(requests.Mira!.length, 4);
  const rewound = JSON.stringify(requests.Mira![3]);
  assert.match(rewound, /Original question/);
  assert.doesNotMatch(rewound, /First answer|Discarded question|Discarded answer|echo retained/);
  assert.deepEqual(host.entries(id).slice(0, before.length), before);
  assert.equal(host.store.trajectory("Mira")!.id, id);
  assert.equal(host.store.focusedTask(id)?.id, 1);
  assert.equal(readFileSync(join(work, "effect.txt"), "utf8"), "retained\n");
  const version = host.store.latestStackVersion(id);
  assert.equal(version.base_seq, before.at(-1)!.seq);
  assert.match(version.note!, /^context_rewind /);
  assert.ok(rows(state, "SELECT count(*) FROM dropped_entries")[0]![0] > 0);
  const inference = host.store.inferences("Mira").at(-1)!;
  assert.equal(host.dispatched(inference.id)?.sha256, host.dispatched(inference.id)?.recorded);
  await host.stop();
  host = await startHost(state, work, faux);
  await send(host, "Mira", "After restart question");
  await settled(host);
  const after = JSON.stringify(requests.Mira![4]);
  assert.match(after, /Original question|New answer/);
  assert.doesNotMatch(after, /Discarded question|Discarded answer|First answer/);
});

test("rewind during a tool run cancels only the active run and resumes at the selected message", async () => {
  const state = tempDir("rewind-running-");
  const work = tempDir("rewind-work-");
  const { faux, requests } = scriptedProvider({
    Mira: [say("First answer"), call("bash", { command: "sleep 60" }), say("New answer")],
  });
  const host = await startHost(state, work, faux);
  await send(host, "Mira", "Start question");
  await settled(host);
  const id = host.store.trajectory("Mira")!.id;
  const cut = messageEntry(host, "Start question");
  await send(host, "Mira", "Old running question");
  await until(() => host.state().commands.some((command) => command.state === "running"), "old command running");
  await host.rewindTrajectory(id, cut.entry.id);
  await settled(host);
  assert.equal(requests.Mira!.length, 3);
  assert.doesNotMatch(JSON.stringify(requests.Mira![2]), /Old running question|sleep 60|First answer/);
  assert.equal(host.state().commands.length, 0);
  assert.equal(rows(state, "SELECT count(*) FROM coordination_runs WHERE trajectory_id = '" + id + "'")[0]![0], 3);
  assert.equal(rows(state, "SELECT count(*) FROM commands WHERE state = 'cancelled'")[0]![0], 1);
});

test("rewind respects paused task admission and resumes durable work after restart", async () => {
  const state = tempDir("rewind-paused-");
  const work = tempDir("rewind-work-");
  const { faux, requests } = scriptedProvider({
    Mira: [say("Keep answer"), say("Discard answer"), say("Resumed answer")],
  });
  let host = await startHost(state, work, faux);
  await host.call(null, "task_create", { title: "Pause rewind" });
  await host.call("Mira", "task_join", { task: 1 });
  await send(host, "Mira", "Keep question");
  await settled(host);
  const cut = messageEntry(host, "Keep answer");
  await send(host, "Mira", "Discard question");
  await settled(host);
  await host.call(null, "task_control", { task: 1, action: "pause" });
  const id = host.store.trajectory("Mira")!.id;
  await host.rewindTrajectory(id, cut.entry.id);
  assert.equal(requests.Mira!.length, 2);
  await host.stop();
  host = await startHost(state, work, faux);
  assert.equal(requests.Mira!.length, 2);
  await host.call(null, "task_control", { task: 1, action: "resume" });
  await until(() => requests.Mira!.length === 3, "rewind resumes after task admission");
  await settled(host);
  const context = JSON.stringify(requests.Mira![2]);
  assert.match(context, /Keep answer/);
  assert.doesNotMatch(context, /Discard answer|Discard question/);
});

test("rewind is human-only and rejects unsupported entry boundaries before changing the record", async () => {
  const state = tempDir("rewind-access-");
  const work = tempDir("rewind-work-");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: 'printf %s "$APPLE_PI_TOKEN" > token' }), say("Ready"), say("Rewound")],
  });
  const host = await startHost(state, work, faux);
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "Prepare token");
  await settled(host);
  const id = host.store.trajectory("Mira")!.id;
  const cut = messageEntry(host, "Prepare token");
  const tool = host.entries(id).find(({ entry }) => entry.type === "message" && entry.message.role === "toolResult")!;
  const token = await humanToken(server);
  const post = (actor: string, entry: string) =>
    fetch(`${server.url}api/rewind`, {
      method: "POST",
      headers: { authorization: `Bearer ${actor}`, "content-type": "application/json" },
      body: JSON.stringify({ trajectory: id, entry }),
    });
  const version = host.store.latestStackVersion(id).id;
  assert.equal((await post(readFileSync(join(work, "token"), "utf8"), cut.entry.id)).status, 403);
  assert.equal((await post(token, "missing")).status, 400);
  assert.equal((await post(token, tool.entry.id)).status, 400);
  assert.equal(host.store.latestStackVersion(id).id, version);
  await host.stopTrajectory("Mira");
  assert.equal(host.store.trajectory("Mira")!.held, 1);
  assert.equal((await post(token, cut.entry.id)).status, 200);
  await settled(host);
  assert.equal(host.store.trajectory("Mira")!.held, 0);
});

test("a provider refusal after a human rewind cannot restore the discarded tail", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [
      say("Keep reply"),
      say("Discard reply"),
      () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid_request_error: refused" }),
      say("Recovered"),
    ],
  });
  const host = await startHost(tempDir("rewind-refusal-"), tempDir("rewind-work-"), faux);
  await send(host, "Mira", "Keep question");
  await settled(host);
  const cut = messageEntry(host, "Keep reply");
  await send(host, "Mira", "Discard question");
  await settled(host);
  const id = host.store.trajectory("Mira")!.id;
  await host.rewindTrajectory(id, cut.entry.id);
  await settled(host);
  assert.equal(requests.Mira!.length, 3);
  assert.match(host.store.latestStackVersion(id).note!, /^context_rewind /);
  await send(host, "Mira", "Try again");
  await settled(host);
  assert.equal(requests.Mira!.length, 4);
  assert.match(JSON.stringify(requests.Mira![3]), /Keep reply/);
  assert.doesNotMatch(JSON.stringify(requests.Mira![3]), /Discard reply|Discard question/);
});
