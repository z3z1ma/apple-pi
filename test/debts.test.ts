import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf, until } from "./harness.ts";

const waitFor = (work: string) => call("bash", { command: `until [ -f ${work}/go ]; do sleep 0.05; done` });
const facts = (stateDir: string) =>
  rows(
    stateDir,
    "SELECT t.name, m.body FROM messages m JOIN deliveries d ON d.message_id = m.id JOIN trajectories t ON t.id = d.trajectory_id WHERE m.kind = 'note' AND m.body LIKE '% ended its run and sent you nothing%' ORDER BY m.id",
  );
const reported = (name: string, reply: string) =>
  new RegExp(
    `^Host: ${name} ended its run and sent you nothing since you woke it\\. Its final reply, entry:${name}/\\S+:\\n\\n${reply}$`,
  );

async function scene(scripts: (work: string) => Parameters<typeof scriptedProvider>[0]) {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux, requests } = scriptedProvider(scripts(work));
  const host = await startHost(stateDir, work, faux);
  const idle = (name: string) => host.state().trajectories.find((t) => t.name === name)?.state === "idle";
  return { stateDir, work, requests, host, idle, go: () => writeFileSync(join(work, "go"), "") };
}

test("an agent that ends its run without a word to the agent that started it is reported to that agent once, with its final reply", async () => {
  const { stateDir, requests, host, idle, go } = await scene((work) => ({
    Mira: [call("start", { name: "Kit", message: "Find X." }), say("Started."), say("Read Kit's reply.")],
    Kit: [waitFor(work), say("X is 42.")],
  }));
  await send(host, "Mira", "Get X.");
  await until(() => idle("Mira") && requests.Kit?.length === 1, "Mira to end its run while Kit works");
  go();
  await until(() => requests.Mira!.length === 3, "the fact to wake Mira");
  await settled(host);
  assert.match(textOf(requests.Mira![2]!.at(-1)), reported("Kit", "X is 42\\."));
  assert.deepEqual([requests.Mira!.length, requests.Kit!.length], [3, 2]);
  assert.equal(facts(stateDir).length, 1);
  assert.deepEqual(rows(stateDir, "SELECT count(*) FROM debts"), [[0]]);
});

test("an agent that sends to the agent that woke it is not reported, and the reply opens no debt back", async () => {
  const { stateDir, requests, host, idle, go } = await scene((work) => ({
    Mira: [call("start", { name: "Kit", message: "Find X." }), say("Started."), say("Got it.")],
    Kit: [waitFor(work), call("send", { to: ["Mira"], wake: true, message: "X is 42." }), say("Sent.")],
  }));
  await send(host, "Mira", "Get X.");
  await until(() => idle("Mira") && requests.Kit?.length === 1, "Mira to end its run while Kit works");
  go();
  await until(() => requests.Mira!.length === 3 && requests.Kit!.length === 3, "Kit's message to wake Mira");
  await settled(host);
  assert.match(textOf(requests.Mira![2]!.at(-1)), /^From: Kit · message \d+\n\nX is 42\.$/);
  assert.deepEqual([requests.Mira!.length, requests.Kit!.length], [3, 3]);
  assert.deepEqual(facts(stateDir), []);
  assert.deepEqual(rows(stateDir, "SELECT count(*) FROM debts"), [[0]]);
});

test("an agent that waits on an agent it started is reported only once that agent and then it end silent", async () => {
  const { stateDir, requests, host, idle, go } = await scene((work) => ({
    Mira: [call("start", { name: "Kit", message: "Find X." }), say("Started."), say("Read Kit's reply.")],
    Kit: [
      call("start", { name: "Sol", message: "Compute X." }),
      say("Waiting for Sol."),
      say("Sol finished; X is 42."),
    ],
    Sol: [waitFor(work), say("X is 42.")],
  }));
  await send(host, "Mira", "Get X.");
  await until(
    () => idle("Mira") && idle("Kit") && requests.Kit!.length === 2 && requests.Sol?.length === 1,
    "Mira and Kit to wait on Sol",
  );
  assert.deepEqual(facts(stateDir), []);
  go();
  await until(() => requests.Mira!.length === 3, "the fact about Kit to wake Mira");
  await settled(host);
  assert.match(textOf(requests.Kit![2]!.at(-1)), reported("Sol", "X is 42\\."));
  assert.match(textOf(requests.Mira![2]!.at(-1)), reported("Kit", "Sol finished; X is 42\\."));
  assert.deepEqual([requests.Mira!.length, requests.Kit!.length, requests.Sol!.length], [3, 3, 2]);
  assert.deepEqual(
    facts(stateDir).map(([name]) => name),
    ["Kit", "Mira"],
  );
});

test("an agent woken by the fact about the agent it waited on that then sends to its starter is not reported", async () => {
  const { stateDir, requests, host, idle, go } = await scene((work) => ({
    Mira: [call("start", { name: "Kit", message: "Find X." }), say("Started."), say("Got it.")],
    Kit: [
      call("start", { name: "Sol", message: "Compute X." }),
      say("Waiting for Sol."),
      call("send", { to: ["Mira"], wake: true, message: "X is 42." }),
      say("Sent."),
    ],
    Sol: [waitFor(work), say("X is 42.")],
  }));
  await send(host, "Mira", "Get X.");
  await until(() => idle("Mira") && idle("Kit") && requests.Sol?.length === 1, "Mira and Kit to wait on Sol");
  go();
  await until(() => requests.Mira!.length === 3 && requests.Kit!.length === 4, "Kit's message to wake Mira");
  await settled(host);
  assert.match(textOf(requests.Mira![2]!.at(-1)), /^From: Kit · message \d+\n\nX is 42\.$/);
  assert.deepEqual([requests.Mira!.length, requests.Kit!.length, requests.Sol!.length], [3, 4, 2]);
  assert.deepEqual(
    facts(stateDir).map(([name]) => name),
    ["Kit"],
  );
});

test("an agent with a running monitor is reported only after the monitor ends and its run after that ends", async () => {
  const { stateDir, requests, host, idle, go } = await scene((work) => ({
    Mira: [call("start", { name: "Kit", message: "Watch for go." }), say("Started."), say("Read Kit's reply.")],
    Kit: [
      call("monitor", { command: `until [ -f ${work}/go ]; do sleep 0.05; done` }),
      say("Watching."),
      say("go appeared."),
    ],
  }));
  await send(host, "Mira", "Watch.");
  await until(() => idle("Mira") && idle("Kit") && requests.Kit?.length === 2, "Kit to wait on its monitor");
  assert.deepEqual(facts(stateDir), []);
  go();
  await until(() => requests.Mira!.length === 3, "the fact to wake Mira");
  await settled(host);
  assert.match(textOf(requests.Mira![2]!.at(-1)), reported("Kit", "go appeared\\."));
  assert.deepEqual([requests.Mira!.length, requests.Kit!.length], [3, 3]);
});

test("a run the human woke, a quiet message and an answer to the agent's own request open no debt", async () => {
  const { stateDir, requests, host, idle, go } = await scene((work) => ({
    Mira: [
      call("send", { to: ["Kit"], quiet: true, message: "For later." }),
      say("Noted."),
      waitFor(work),
      call("send", (messages) => ({
        answers: Number(/message (\d+) · response needed from Mira/.exec(messages.map(textOf).join("\n"))![1]),
        message: "42",
      })),
      say("Answered."),
    ],
    Kit: [say("Hello."), call("send", { request: "Mira", message: "What is X?" }), say("Asked."), say("Thanks.")],
  }));
  await host.call(null, "start", { name: "Kit", message: "" });
  await send(host, "Kit", "Say hello.");
  await settled(host);
  await send(host, "Mira", "Leave Kit a note.");
  await settled(host);
  await send(host, "Kit", "Ask Mira what X is.");
  await until(
    () => idle("Kit") && requests.Kit!.length === 3 && requests.Mira!.length === 3,
    "Kit to wait on its request",
  );
  go();
  await until(() => requests.Kit!.length === 4, "Mira's answer to wake Kit");
  await settled(host);
  assert.match(textOf(requests.Kit![3]!.at(-1)), /^From: Mira · message \d+ · answers request \d+\n\n42$/);
  assert.deepEqual([requests.Mira!.length, requests.Kit!.length], [5, 4]);
  assert.deepEqual(facts(stateDir), []);
  assert.deepEqual(rows(stateDir, "SELECT count(*) FROM debts"), [[0]]);
});

test("two waking messages before the agent ends its run give one fact", async () => {
  const { stateDir, requests, host, idle, go } = await scene((work) => ({
    Mira: [
      call("start", { name: "Kit", message: "Find X." }),
      call("send", { to: ["Kit"], wake: true, message: "Find Y too." }),
      say("Started."),
      say("Read Kit's reply."),
    ],
    Kit: [waitFor(work), say("X is 42, Y is 7.")],
  }));
  await send(host, "Mira", "Get X and Y.");
  await until(() => idle("Mira") && requests.Kit?.length === 1, "Mira to end its run while Kit works");
  go();
  await until(() => requests.Mira!.length === 4, "the fact to wake Mira");
  await settled(host);
  assert.match(textOf(requests.Mira![3]!.at(-1)), reported("Kit", "X is 42, Y is 7\\."));
  assert.deepEqual([requests.Mira!.length, requests.Kit!.length], [4, 2]);
  assert.equal(facts(stateDir).length, 1);
});

test("an agent the human stopped gets the fact only when the human writes to it again; a retired one gets none", async () => {
  const { stateDir, requests, host, idle, go } = await scene((work) => ({
    Mira: [call("send", { to: ["Kit"], wake: true, message: "Find X." }), say("Asked Kit."), say("Resumed.")],
    Kit: [waitFor(work), say("X is 42.")],
  }));
  await host.call(null, "start", { name: "Kit", message: "" });
  await send(host, "Mira", "Ask Kit for X.");
  await until(() => idle("Mira") && requests.Kit?.length === 1, "Mira to end its run while Kit works");
  await host.stopTrajectory("Mira");
  go();
  await until(() => facts(stateDir).length === 1 && idle("Kit"), "the fact about Kit");
  assert.equal(requests.Mira!.length, 2, "a held agent is not woken");
  assert.equal(host.state().trajectories.find((t) => t.name === "Mira")!.pending, 1);
  await send(host, "Mira", "Go on.");
  await settled(host);
  assert.match(textOf(requests.Mira![2]!.at(-2)), reported("Kit", "X is 42\\."));
  assert.equal(requests.Mira!.length, 3);

  const retired = await scene((work) => ({
    Mira: [call("send", { to: ["Kit"], wake: true, message: "Find X." }), say("Asked Kit.")],
    Kit: [waitFor(work), say("X is 42.")],
  }));
  await retired.host.call(null, "start", { name: "Kit", message: "" });
  await send(retired.host, "Mira", "Ask Kit for X.");
  await until(() => retired.idle("Mira") && retired.requests.Kit?.length === 1, "Mira to end its run while Kit works");
  await retired.host.call(null, "retire", { names: ["Mira"] });
  retired.go();
  await until(() => retired.requests.Kit!.length === 2 && retired.idle("Kit"), "Kit to end its run");
  await settled(retired.host);
  assert.deepEqual(facts(retired.stateDir), []);
  assert.deepEqual(rows(retired.stateDir, "SELECT count(*) FROM debts"), [[0]]);
});

test("a debt survives a host restart; an agent whose run the restart cut is not reported until it ends a run itself", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const first = scriptedProvider({
    Mira: [call("start", { name: "Kit", message: "Find X." }), say("Started.")],
    Kit: [waitFor(work)],
  });
  let host = await startHost(stateDir, work, first.faux);
  await send(host, "Mira", "Get X.");
  await until(
    () =>
      host.state().trajectories.find((t) => t.name === "Mira")!.state === "idle" && first.requests.Kit?.length === 1,
    "Mira to end its run while Kit works",
  );
  await host.stop();

  const { faux, requests } = scriptedProvider({ Mira: [say("Read Kit's reply.")], Kit: [say("X is 42.")] });
  host = await startHost(stateDir, work, faux);
  assert.deepEqual(
    rows(
      stateDir,
      "SELECT d.name, c.name FROM debts JOIN trajectories d ON d.id = debtor_id JOIN trajectories c ON c.id = creditor_id",
    ),
    [["Kit", "Mira"]],
  );
  const burst = new Promise<void>((resolve) => {
    const off = host.onChanges(() => (off(), resolve()));
  });
  await host.call(null, "send", { to: ["Kit"], quiet: true, message: "The host restarted." });
  await burst;
  assert.deepEqual(facts(stateDir), [], "the cut run is not reported");
  await send(host, "Kit", "Continue.");
  await until(() => requests.Mira?.length === 1, "the fact to wake Mira");
  await settled(host);
  assert.match(textOf(requests.Mira![0]!.at(-1)), reported("Kit", "X is 42\\."));
  assert.deepEqual([requests.Mira!.length, requests.Kit!.length], [1, 1]);
});
