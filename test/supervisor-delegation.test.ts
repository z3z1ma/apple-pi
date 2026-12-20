import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { Supervision } from "../src/browser-contract.ts";
import type { Host } from "../src/host.ts";
import { call, say, scriptedProvider, send, startHost, tempDir, textOf, until } from "./harness.ts";

async function reviews(host: Host, agent: string | null = null) {
  const data = await host.report("supervision", undefined, agent, null, null);
  return (JSON.parse(data.toString()) as Supervision).reviews;
}

function reported(host: Host, count: number) {
  return until(async () => {
    const history = await reviews(host);
    return history.filter((r) => r.status === "reported").length === count && history;
  }, `${count} Supervisor reports`);
}

test("a manual review queues behind a delegated investigation without breaking its wait or changing scope", async () => {
  const release = Promise.withResolvers<void>();
  const finding = "Drafts are saved locally before upload.";
  const { faux, requests } = scriptedProvider({
    Mira: [say("Done.")],
    Supervisor: [
      call("spawn", { name: "Reader", message: "Check the offline save path." }),
      call("select", { any: [{ message: { from: "Reader" } }] }),
      say(finding),
      say("Workspace review."),
    ],
    Reader: [
      async (messages) => {
        await release.promise;
        // Enough output to trigger another automatic review if counted as worker progress.
        return call("bash", { command: "true #" + "x".repeat(64000) })(messages);
      },
      call("exit", { to: ["Supervisor"], message: finding }),
    ],
  });
  const host = await startHost(tempDir("state-"), tempDir("project-"), faux, undefined, true);
  const waiting = () => host.store.selectWait(host.store.supervisorId() ?? "");
  const progress = host.store.supervisorProgress;
  try {
    await send(host, "Mira", "Keep drafts available offline.");
    await until(() => waiting() && requests.Reader?.length, "Supervisor waiting for Reader");
    host.review();
    assert.deepEqual(
      (await reviews(host)).map((r) => [r.trigger, r.status, r.body]),
      [
        ["manual", "queued", undefined],
        ["settled", "running", undefined],
      ],
    );
    assert.ok(waiting());
    assert.equal(requests.Supervisor!.length, 2);
  } finally {
    release.resolve();
  }
  const history = await reported(host, 2);
  const resumed = requests.Supervisor![2]!.map(textOf).join("\n");
  assert.ok(resumed.includes(finding));
  assert.match(resumed, /Select resumed:/);
  assert.deepEqual(
    history.map((r) => [r.agent, r.body, r.inferences, r.steering]),
    [
      [undefined, "Workspace review.", 1, []],
      [host.store.requireTrajectory("Mira").id, finding, 3, []],
    ],
  );
  assert.deepEqual({ ...progress() }, { output: 0, settled: 0 });
  assert.equal(requests.Supervisor!.length, 4);
  // The same persistent Supervisor gets a fresh brief with each assignment, not on select resume.
  const wake = (i: number) => textOf(requests.Supervisor![i]!.at(-1)!);
  assert.match(wake(0), /trajectory:.*settled.*\nBefore adopting the worker's framing/);
  assert.doesNotMatch(wake(2), /Supervisor review:/);
  assert.match(wake(3), /workspace · manual.*\nBefore drilling down, survey recent activity/);
});

test("Stop all persists across restart and resuming uses the same Supervisor and history", async () => {
  const state = tempDir("state-");
  const project = tempDir("project-");
  const { faux, requests } = scriptedProvider({
    Mira: [say("Done.")],
    Supervisor: [say("One"), say("Two")],
  });
  const host = await startHost(state, project, faux, undefined, true);
  await send(host, "Mira", "Start");
  const before = await reported(host, 1);
  const id = host.store.supervisorId();
  await host.stopAll();
  await host.stop();
  const next = await startHost(state, project, faux, undefined, true);
  assert.equal(next.state().supervisorPaused, true);
  assert.equal(next.store.supervisorId(), id);
  assert.deepEqual(await reviews(next), before);
  assert.equal(requests.Supervisor!.length, 1);
  next.review();
  const history = await reported(next, 2);
  assert.equal(next.state().supervisorPaused, false);
  assert.deepEqual(
    history.map((r) => [r.supervisor, r.trigger, r.body]),
    [
      [id, "manual", "Two"],
      [id, "settled", "One"],
    ],
  );
});

test("settlements keep the triggering replies through a busy Supervisor, a second reply and host interruption", async () => {
  const state = tempDir("state-");
  const project = tempDir("project-");
  const { faux, requests } = scriptedProvider({
    Mira: [say("First"), say("Second")],
    Kit: [say("Other")],
    Supervisor: [call("bash", { command: "exec sleep 120" }), say("A"), say("B"), say("C")],
  });
  const host = await startHost(state, project, faux, undefined, true);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  host.review();
  await until(() => host.state().commands.some((c) => c.pgid), "Supervisor in Bash");
  const expected = [];
  for (const [name, body] of [
    ["Mira", "A"],
    ["Kit", "B"],
    ["Mira", "C"],
  ] as const) {
    await send(host, name, `Work ${body}`);
    await until(() => host.store.supervisorProgress().settled === expected.length + 1, `${name} settled`);
    const subject = host.state().trajectories.find((t) => t.name === name)!;
    assert.ok(subject.last_text_id);
    expected.push([subject.id, subject.last_text_id, body]);
  }
  assert.equal(requests.Supervisor!.length, 1);
  await host.stop();
  const next = await startHost(state, project, faux, undefined, true);
  const history = await reported(next, 3);
  const [interrupted, ...scoped] = history.reverse();
  assert.equal(interrupted!.status, "interrupted");
  assert.equal(interrupted!.body, undefined);
  assert.equal(interrupted!.commands, 1);
  assert.deepEqual(
    scoped.map((r) => [r.agent, r.reply, r.body]),
    expected,
  );
  assert.equal(new Set(scoped.map((r) => r.entry)).size, 3);
  for (const [i, review] of scoped.entries()) {
    assert.equal(review.trigger, "settled");
    const assignment = textOf(requests.Supervisor![i + 1]!.at(-1));
    assert.ok(assignment.includes(`entry:${review.agent}/${review.reply}`), assignment);
    assert.ok(next.entries("Supervisor").some(({ entry }) => entry.id === review.entry));
  }
  assert.deepEqual(await reviews(next, scoped[0]!.agent!), [scoped[2], scoped[0]]);
  assert.equal(next.store.supervisorProgress().settled, 0);
});

test("steering is attributed to the review that sent it, independently of the report's prose", async () => {
  const tip = "Check the migration on an empty database.";
  const report =
    '## Migration\n\n```view\n{"root":"r","elements":{"r":{"type":"Markdown","props":{"text":"Ready"}}}}\n```';
  const { faux, requests } = scriptedProvider({
    Mira: [say("Verified.")],
    Supervisor: [call("send", { to: ["Mira"], message: tip, wake: true }), say(report), say(tip)],
  });
  const host = await startHost(tempDir("state-"), tempDir("project-"), faux, undefined, true);
  const mira = host.store.requireTrajectory("Mira").id;
  host.review(mira);
  await until(() => requests.Mira?.length, "Mira receives steering");
  assert.ok(textOf(requests.Mira![0]!.at(-1)).includes(tip));
  host.review();
  const history = await reported(host, 2);
  assert.deepEqual(
    history.map((r) => [r.agent, r.trigger, r.body]),
    [
      [undefined, "manual", tip],
      [mira, "manual", report],
    ],
  );
  assert.deepEqual(history[0]!.steering, []);
  assert.deepEqual(
    history[1]!.steering.map((s) => [
      s.recipients.map((r) => r.id),
      s.body,
      s.recipients.filter((r) => r.entry).length,
    ]),
    [[[mira], tip, 1]],
  );
});

test("reading quiet steering updates the original review without causing another one", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [say("Noted.")],
    Supervisor: [call("send", { to: ["Mira"], message: "Check revisions.", quiet: true }), say("Sent advice.")],
  });
  const host = await startHost(tempDir("state-"), tempDir("project-"), faux, undefined, true);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  host.review();
  const [before] = await reported(host, 1);
  assert.equal(before!.steering[0]!.recipients[0]!.entry, undefined);
  assert.equal(requests.Mira, undefined);
  const revision = host.state().supervisorRevision;
  await host.call("Kit", "send", { to: ["Mira"], message: "Check in", wake: true });
  await until(() => requests.Mira?.length && !host.store.workerRunning(), "Mira reads both messages");
  assert.notEqual(host.state().supervisorRevision, revision);
  const history = await reviews(host);
  assert.deepEqual(
    history.map((r) => r.id),
    [before!.id],
  );
  const delivered = history[0]!.steering[0]!.recipients[0]!.entry;
  assert.ok(host.entries("Mira").some(({ entry }) => entry.id === delivered));
});

test("a large final answer earns both a scoped investigation and a workspace review", async () => {
  const { faux } = scriptedProvider({
    Mira: [say("x".repeat(70000))],
    Supervisor: [say("About Mira"), say("Across the workspace")],
  });
  const host = await startHost(tempDir("state-"), tempDir("project-"), faux, undefined, true);
  await send(host, "Mira", "Start");
  const history = await reported(host, 2);
  assert.deepEqual(
    history.map((r) => [r.agent, r.trigger, r.body]),
    [
      [undefined, "output", "Across the workspace"],
      [host.store.requireTrajectory("Mira").id, "settled", "About Mira"],
    ],
  );
  assert.equal(host.store.supervisorProgress().output, 0);
});

test("tool-only endings and failures cannot masquerade as final reports", async () => {
  const { faux } = scriptedProvider({
    Supervisor: [
      call("yield", { message: "Not a report" }),
      call("exit", { message: "Not a report either" }),
      () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid_request_error: unsupported" }),
      say("Recovered"),
    ],
  });
  const host = await startHost(tempDir("state-"), tempDir("project-"), faux);
  for (let i = 0; i < 4; i++) host.review();
  assert.deepEqual(
    (await reported(host, 1)).map((r) => [r.status, r.body]),
    [
      ["reported", "Recovered"],
      ["failed", undefined],
      ["finished", undefined],
      ["finished", undefined],
    ],
  );
});

test("the active-work clock can unblock silent Bash and stops when workers wait", async (t) => {
  const release = Promise.withResolvers<void>();
  const period = 10 * 60_000;
  const { faux, requests } = scriptedProvider({
    Mira: [call("bash", { command: "exec sleep 120", expect: "failure" }), call("yield", {})],
    Supervisor: [
      async (messages) => {
        await release.promise;
        return say("Still investigating.")(messages);
      },
      call("introspect", {
        query: `SELECT pgid FROM commands WHERE state='running' AND command='exec sleep 120'`,
      }),
      call("bash", (messages) => {
        const output = textOf(messages.at(-1));
        const pid = JSON.parse(output.slice(output.indexOf("{"))).rows[0][0];
        assert.ok(Number.isInteger(pid) && pid > 1);
        return { command: `kill -TERM ${pid}` };
      }),
      say("Unblocked."),
    ],
  });
  const host = await startHost(tempDir("state-"), tempDir("project-"), faux, undefined, true);
  t.mock.timers.enable({ apis: ["setInterval"] });
  t.mock.timers.tick(period);
  assert.equal(host.store.supervisorId(), undefined);
  await send(host, "Mira", "Wait");
  await until(() => host.state().commands.some((c) => c.pgid), "foreground process");
  t.mock.timers.tick(period - 1);
  assert.equal(host.store.supervisorId(), undefined);
  t.mock.timers.tick(1);
  const idle = () => host.store.requireTrajectory("Supervisor").state === "idle";
  try {
    await until(() => requests.Supervisor?.length, "first active work check");
    assert.match(requests.Supervisor![0]!.map(textOf).join("\n"), /active work check/);
    // Multiple missed checks coalesce. No new tick is needed after the current report.
    t.mock.timers.tick(period * 3);
    assert.equal(requests.Supervisor!.length, 1);
  } finally {
    release.resolve();
  }
  await until(() => requests.Mira?.length === 2 && !host.store.workerRunning() && idle(), "Mira resumed and yielded");
  assert.match(requests.Mira![1]!.map(textOf).join("\n"), /143/);
  assert.equal(requests.Supervisor!.length, 4);
  assert.deepEqual(
    (await reported(host, 2)).map((r) => [r.agent, r.trigger, r.commands, r.body]),
    [
      [undefined, "periodic", 1, "Unblocked."],
      [undefined, "periodic", 0, "Still investigating."],
    ],
  );
  t.mock.timers.tick(period * 3);
  assert.equal(host.store.hasPendingWake(host.store.supervisorId()!), false);
});
