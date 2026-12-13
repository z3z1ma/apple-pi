import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Host } from "../src/host.ts";
import {
  call,
  toolCall,
  humanToken,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
} from "./harness.ts";

const slow = { tokensPerSecond: 5, tokenSize: { min: 1, max: 1 } };
const long = say("a reply that streams for a while ".repeat(20));
const streaming = (host: Host, name: string) =>
  until(
    () => host.partials().some((partial) => partial.type === "partial" && partial.trajectory === name),
    `${name} to stream`,
  );
const facts = (host: Host, name: string) =>
  host
    .entries(name)
    .flatMap(({ entry }) => (entry.type === "custom_message" && entry.customType === "note" ? [entry.content] : []));
const errors = (host: Host, name: string) =>
  host
    .entries(name)
    .filter(({ entry }) => entry.type === "message" && "errorMessage" in entry.message && entry.message.errorMessage);

test("a human Stop mid-inference is recorded as who stopped what, not as a provider error, and the model reads it next", async () => {
  const { faux, requests } = scriptedProvider({ Mira: [long, say("ok")] }, slow);
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Go.");
    await streaming(host, "Mira");
    await host.stopTrajectory("Mira");
    await settled(host);
    await host.stopTrajectory("Mira");
    assert.deepEqual(
      host.store.inferences("Mira").map((i) => [i.stop_reason, i.error]),
      [["aborted", null]],
    );

    await send(host, "Mira", "Go on.");
    await settled(host);
    assert.deepEqual(
      facts(host, "Mira"),
      ["Host: The human stopped Mira."],
      "one fact, only for the stop of a running trajectory",
    );
    assert.deepEqual(errors(host, "Mira"), []);
    assert.match(requests.Mira![1]!.map(textOf).join("\n"), /Host: The human stopped Mira\./);
  } finally {
    await host.stop();
  }
});

test("a Stop names the monitors it ended, in one fact; a monitor that ends by itself wakes its owner", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("monitor", { command: "sleep 30" }),
      say("Running."),
      say("ok"),
      call("monitor", { command: "sleep 30", timeout: 1, wake: "lines" }),
      say("Running."),
      say("Seen."),
    ],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Start a job.");
    await settled(host);
    await host.stopTrajectory("Mira");
    assert.deepEqual(rows(stateDir, "SELECT state FROM commands"), [["cancelled"]]);
    await send(host, "Mira", "Go on.");
    await settled(host);
    assert.deepEqual(
      facts(host, "Mira"),
      ["Host: The human stopped Mira and ended command 1."],
      "the command's own end fact does not repeat it",
    );

    await send(host, "Mira", "Start a short job.");
    await until(() => requests.Mira!.length === 6, "the timeout to wake Mira");
    assert.equal(
      textOf(requests.Mira![5]!.at(-1)),
      `Host: Process ${rows(stateDir, "SELECT pgid FROM commands WHERE id = 2")[0]![0]} timed out after 1 seconds and was killed.`,
    );
    await settled(host);
  } finally {
    await host.stop();
  }
});

test("a Stop does not wake the agent it stopped: the cut-off line of its monitor waits quietly, and two Stops at once record one fact", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [call("monitor", { command: "printf partial; sleep 30", wake: "lines" }), say("Running."), say("ok")],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Start a job.");
    await settled(host);
    // The monitor may be admitted before the child has actually written its partial line.
    await until(() => {
      const path = rows(stateDir, "SELECT stdout_path FROM commands")[0]?.[0];
      return typeof path === "string" && existsSync(path) && readFileSync(path, "utf8") === "partial";
    }, "the monitor to produce its partial line");
    await Promise.all([host.stopTrajectory("Mira"), host.stopTrajectory("Mira")]);
    await settled(host);
    assert.equal(requests.Mira!.length, 2);
    await send(host, "Mira", "Go on.");
    await settled(host);
    assert.deepEqual(requests.Mira![2]!.slice(-3).map(textOf), [
      `Host: Process ${rows(stateDir, "SELECT pgid FROM commands")[0]![0]} stdout: partial`,
      "Host: The human stopped Mira and ended command 1.",
      "Go on.",
    ]);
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
    const request = requests.Mira![1]!.map(textOf);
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
    await host.call(null, "spawn", { name: "Sol", message: "Go." });
    await host.call(null, "spawn", { name: "Rex", message: "Go." });
    await Promise.all([streaming(host, "Sol"), streaming(host, "Rex")]);
    const response = await fetch(`${server.url}api/stop`, {
      method: "POST",
      headers: { authorization: `Bearer ${await humanToken(server)}` },
    });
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
    const response = await fetch(`${server.url}api/models`, {
      headers: { authorization: `Bearer ${await humanToken(server)}` },
    });
    const models = (await response.json()) as {
      model: string;
      context_window: number;
      input_price: number | null;
      output_price: number | null;
    }[];
    const tsv = readFileSync(join(stateDir, "models.tsv"), "utf8").trim().split("\n").slice(1);
    assert.ok(models.length > 0);
    assert.deepEqual(
      models.map((m) => [m.model, m.context_window, m.input_price ?? "", m.output_price ?? ""].join("\t")),
      tsv,
    );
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
    assert.equal(host.state().trajectories[0]!.interrupted, true);
    assert.match(
      rows(stateDir, "SELECT body FROM messages WHERE kind = 'interruption'")[0]![0],
      /stopped by a deliberate shutdown\.\nInterrupted or unknown prior work: inference 1 dispatched \S+ \(aborted by the stop\)\.$/,
    );
    assert.deepEqual(errors(host, "Mira"), []);
  } finally {
    await host.stop();
  }
});

const held = (host: Host) =>
  host
    .state()
    .trajectories.filter((t) => t.held)
    .map((t) => t.name);
const idle = (host: Host) =>
  until(() => host.state().trajectories.every((t) => t.state === "idle"), "every trajectory idle");
const noteBodies = (stateDir: string) =>
  rows(stateDir, "SELECT body FROM messages WHERE kind = 'note' ORDER BY id").flat();
const sleeping = call("bash", { command: "sleep 30" });
const running = (stateDir: string, count: number) =>
  until(
    () => rows(stateDir, "SELECT 1 FROM commands WHERE state = 'running'").length === count,
    `${count} commands to run`,
  );

test("a Stop on a lead stops and holds the workers it started with their commands; a worker's later send waits for the lead; writing to one releases only that one", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("spawn", { name: "Kit", message: "Work." }),
      call("spawn", { name: "Rex", message: "Work." }),
      sleeping,
      say("Seen."),
    ],
    Kit: [sleeping, call("send", { to: ["Mira"], wake: true, message: "Kit's result" }), say("Sent.")],
    Rex: [sleeping],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Lead.");
    await running(stateDir, 3);
    await host.stopTrajectory("Mira");
    await idle(host);
    assert.deepEqual(held(host), ["Mira", "Kit", "Rex"]);
    assert.deepEqual(noteBodies(stateDir), [
      "The human stopped Mira and the agents it started directly or indirectly (Kit and Rex) and ended commands 1, 2 and 3.",
    ]);
    assert.deepEqual(
      rows(stateDir, "SELECT count(*) FROM deliveries d JOIN messages m ON m.id = d.message_id WHERE m.kind = 'note'"),
      [[3]],
      "one fact, delivered to each",
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT c.id FROM commands c JOIN messages m ON m.id = c.stop_message WHERE m.kind = 'note' ORDER BY c.id",
      ),
      [[1], [2], [3]],
      "each ended command records the Stop's fact",
    );

    await send(host, "Kit", "Go on.");
    await until(() => requests.Kit!.length === 3, "Kit to send");
    await idle(host);
    assert.equal(requests.Mira!.length, 3, "Kit's message did not wake Mira");
    assert.deepEqual(held(host), ["Mira", "Rex"]);

    await send(host, "Mira", "Go on.");
    await until(() => requests.Mira!.length === 4, "Mira to run");
    await idle(host);
    const read = requests.Mira![3]!.map(textOf);
    assert.ok(
      read.some((text) => text.endsWith("Kit's result")),
      "the pending message arrives when she runs",
    );
    assert.ok(
      read.includes(
        "Host: The human stopped Mira and the agents it started directly or indirectly (Kit and Rex) and ended commands 1, 2 and 3.",
      ),
    );
    assert.deepEqual(held(host), ["Rex"]);
    assert.equal(requests.Rex!.length, 1);
  } finally {
    await host.stop();
  }
});

test("Stop all holds every agent and names the live terminals; a command in a terminal is refused as its agent and wakes nobody; an agent the human starts later is not held", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const late = `until [ -f ${work}/go ]; do sleep 0.05; done; ${toolCall("send")} '{"to":["Mira"],"message":"late"}' > ${work}/err; echo $? > ${work}/exit\n`;
  const { faux, requests } = scriptedProvider({
    Mira: [call("terminal", { input: late }), say("Waiting.")],
    Sol: [sleeping],
    Rex: [say("Here.")],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  try {
    await send(host, "Mira", "Open a terminal.");
    await until(() => requests.Mira?.length === 2 && host.state().trajectories[0]!.state === "idle", "Mira to settle");
    await host.call(null, "spawn", { name: "Sol", message: "Go." });
    await running(stateDir, 1);
    const terminal = host.state().terminals[0]!.id;
    await host.stopAll();
    await idle(host);
    assert.deepEqual(held(host), ["Mira", "Sol"]);
    assert.deepEqual(noteBodies(stateDir), [
      `The human stopped all work and ended command 1; terminal ${terminal} (opened by Mira) is still live.`,
    ]);

    writeFileSync(join(work, "go"), "");
    await until(() => existsSync(join(work, "exit")), "the terminal's command to end");
    assert.notEqual(readFileSync(join(work, "exit"), "utf8").trim(), "0");
    assert.equal(
      readFileSync(join(work, "err"), "utf8").trim(),
      "The human stopped Mira, and Mira stays stopped until the human writes to it; nothing was done.",
    );
    assert.deepEqual(rows(stateDir, "SELECT count(*) FROM messages WHERE body = 'late'"), [[0]]);
    assert.deepEqual([requests.Mira!.length, requests.Sol!.length], [2, 1], "nobody woke");

    await host.call(null, "spawn", { name: "Rex", message: "Go." });
    await until(() => requests.Rex?.length === 1, "Rex to run");
    await idle(host);
    assert.deepEqual(held(host), ["Mira", "Sol"]);
  } finally {
    await server.close();
    await host.stop();
  }
});

test("an agent started by an agent while Stop all runs is held from the start, so nothing escapes the stop", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const loop = `i=0; while ${toolCall("spawn")} "{\\"name\\":\\"W$i\\",\\"message\\":\\"go\\"}" > /dev/null; do i=$((i+1)); done`;
  const workers = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`W${i}`, [sleeping]]));
  const { faux } = scriptedProvider({ Mira: [call("monitor", { command: loop }), say("Looping.")], ...workers });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const inferences = () => rows(stateDir, "SELECT count(*) FROM inferences")[0]![0];
  try {
    await send(host, "Mira", "Start workers.");
    await until(() => host.state().trajectories.length > 4, "workers to start");
    await host.stopAll();
    await idle(host);
    const counted = [host.state().trajectories.length, inferences()];
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(
      [host.state().trajectories.length, inferences()],
      counted,
      "no agent started or inferred after the stop",
    );
    assert.deepEqual(
      host.state().trajectories.filter((t) => !t.held || t.state !== "idle"),
      [],
    );
  } finally {
    await server.close();
    await host.stop();
  }
});

test("a Stop's fact and a send's result name three agents and count the rest; the deliveries list every one", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const workers = Array.from({ length: 6 }, (_, i) => `W${i}`);
  const { faux } = scriptedProvider(Object.fromEntries(workers.map((name) => [name, [say("ok")]])));
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    const lead = host.store.trajectory("Mira")!;
    for (const name of workers)
      host.store.addTrajectory(
        { id: name, name, started_by: lead.id, cwd: host.cwd },
        { base_seq: -1, messages: [], origin: "start", note: null },
      );
    assert.equal(
      (await host.call(null, "send", { to: workers, message: "Go." })).text,
      "Accepted message 1 for W0 (wakes), W1 (wakes), W2 (wakes) and 3 more.",
    );
    await settled(host);
    await host.stopTrajectory("Mira");
    assert.deepEqual(noteBodies(stateDir), [
      "The human stopped Mira and the agents it started directly or indirectly (W0, W1, W2 and 3 more).",
    ]);
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT m.id, count(*) FROM deliveries d JOIN messages m ON m.id = d.message_id GROUP BY m.id ORDER BY m.id",
      ),
      [
        [1, 6],
        [2, 7],
      ],
    );
  } finally {
    await host.stop();
  }
});
