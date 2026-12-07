import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Host } from "../src/host.ts";
import { serve } from "../src/server.ts";
import { call, humanToken, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf, until } from "./harness.ts";

const slow = { tokensPerSecond: 5, tokenSize: { min: 1, max: 1 } };
const long = say("a reply that streams for a while ".repeat(20));
const streaming = (host: Host, name: string) => until(() => host.partials().some((partial) => partial.type === "partial" && partial.trajectory === name), `${name} to stream`);
const facts = (host: Host, name: string) => host.entries(name).flatMap(({ entry }) => (entry.type === "custom_message" && entry.customType === "note" ? [entry.content] : []));
const errors = (host: Host, name: string) => host.entries(name).filter(({ entry }) => entry.type === "message" && "errorMessage" in entry.message && entry.message.errorMessage);

test("a human Stop mid-inference is recorded as who stopped what, not as a provider error, and the model reads it next", async () => {
  const { faux, requests } = scriptedProvider({ Mira: [long, say("ok")] }, slow);
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Go.");
    await streaming(host, "Mira");
    await host.stopTrajectory("Mira");
    await settled(host);
    await host.stopTrajectory("Mira");
    assert.deepEqual(host.store.inferences("Mira").map((i) => [i.stop_reason, i.error]), [["aborted", null]]);

    await send(host, "Mira", "Go on.");
    await settled(host);
    assert.deepEqual(facts(host, "Mira"), ["Host: The human stopped Mira."], "one fact, only for the stop of a running trajectory");
    assert.deepEqual(errors(host, "Mira"), []);
    assert.match(requests.Mira[1].map(textOf).join("\n"), /Host: The human stopped Mira\./);
  } finally {
    await host.stop();
  }
});

test("a Stop names the background commands it ended, in one fact; a background command that ends by itself wakes its owner", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [call("bash", { command: "sleep 30", background: true }), say("Running."), say("ok"), call("bash", { command: "sleep 30", background: true, timeout: 1 }), say("Running."), say("Seen.")],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Start a job.");
    await settled(host);
    await host.stopTrajectory("Mira");
    assert.deepEqual(rows(stateDir, "SELECT state FROM commands"), [["cancelled"]]);
    await send(host, "Mira", "Go on.");
    await settled(host);
    assert.deepEqual(facts(host, "Mira"), ["Host: The human stopped Mira and ended command 1."], "the command's own end fact does not repeat it");

    await send(host, "Mira", "Start a short job.");
    await until(() => requests.Mira.length === 6, "the timeout to wake Mira");
    assert.equal(textOf(requests.Mira[5].at(-1)), "Host: Command 2 timed out after 1 seconds and was killed.");
    await settled(host);
  } finally {
    await host.stop();
  }
});

test("a Stop does not wake the agent it stopped: the cut-off line of its steer_lines command waits quietly, and two Stops at once record one fact", async () => {
  const { faux, requests } = scriptedProvider({ Mira: [call("bash", { command: "printf partial; sleep 30", background: true, steer_lines: true }), say("Running."), say("ok")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Start a job.");
    await settled(host);
    await Promise.all([host.stopTrajectory("Mira"), host.stopTrajectory("Mira")]);
    await settled(host);
    assert.equal(requests.Mira.length, 2);
    await send(host, "Mira", "Go on.");
    await settled(host);
    assert.deepEqual(requests.Mira[2].slice(-3).map(textOf), ["Host: Command 1 stdout: partial", "Host: The human stopped Mira and ended command 1.", "Go on."]);
  } finally {
    await host.stop();
  }
});

test("a Stop names the foreground command it ended, and that command's result gives the stop as its reason", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({ Mira: [call("bash", { command: "sleep 30" }), say("ok")] });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Go.");
    await until(() => rows(stateDir, "SELECT 1 FROM commands WHERE state = 'running'").length, "the command to run");
    await host.stopTrajectory("Mira");
    await send(host, "Mira", "Go on.");
    await settled(host);
    const request = requests.Mira[1].map(textOf);
    assert.ok(request.includes("Command 1 was cancelled because its trajectory was stopped."));
    assert.deepEqual(request.slice(-2), ["Host: The human stopped Mira and ended command 1.", "Go on."]);
  } finally {
    await host.stop();
  }
});

test("Stop all tells each working trajectory it was a stop of all work; an idle one is told nothing", async () => {
  const { faux } = scriptedProvider({ Sol: [long, say("ok")], Rex: [long, say("ok")] }, slow);
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  try {
    await host.call(null, "start", { name: "Sol", message: "Go." });
    await host.call(null, "start", { name: "Rex", message: "Go." });
    await Promise.all([streaming(host, "Sol"), streaming(host, "Rex")]);
    const response = await fetch(`${server.url}api/stop`, { method: "POST", headers: { authorization: `Bearer ${await humanToken(server)}` } });
    assert.equal(response.status, 200);
    await settled(host);
    for (const name of ["Sol", "Rex"]) await send(host, name, "Go on.");
    await settled(host);
    for (const name of ["Sol", "Rex"]) {
      assert.deepEqual(facts(host, name), ["Host: The human stopped all work."], name);
      assert.deepEqual(errors(host, name), [], name);
    }
    assert.deepEqual(facts(host, "Mira"), []);
  } finally {
    await server.close();
    await host.stop();
  }
});

test("a signed-in view reads the models this host can use, as models.tsv lists them", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  try {
    const response = await fetch(`${server.url}api/models`, { headers: { authorization: `Bearer ${await humanToken(server)}` } });
    const models = (await response.json()) as { model: string; context_window: number; input_price: number | null; output_price: number | null }[];
    const tsv = readFileSync(join(stateDir, "models.tsv"), "utf8").trim().split("\n").slice(1);
    assert.ok(models.length > 0);
    assert.deepEqual(models.map((m) => [m.model, m.context_window, m.input_price ?? "", m.output_price ?? ""].join("\t")), tsv);
  } finally {
    await server.close();
    await host.stop();
  }
});

test("a host stop mid-inference records the inference as aborted by the stop, not an error", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux } = scriptedProvider({ Mira: [long] }, slow);
  let host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  await send(host, "Mira", "Go.");
  await streaming(host, "Mira");
  await host.stop();
  host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    assert.equal(host.state().trajectories[0].interrupted, true);
    assert.match(rows(stateDir, "SELECT body FROM messages WHERE kind = 'interruption'")[0][0], /stopped by a deliberate shutdown\.\nInterrupted or unknown prior work: inference 1 dispatched \S+ \(aborted by the stop\)\.$/);
    assert.deepEqual(errors(host, "Mira"), []);
  } finally {
    await host.stop();
  }
});
