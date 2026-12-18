import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { DEFAULT_MAX_BYTES } from "@earendil-works/pi-coding-agent";
import { runCommand } from "../src/shell.ts";
import { queryReadOnly } from "../src/store.ts";
import {
  alive,
  call,
  contextPath,
  rows,
  say,
  scriptedProvider,
  send,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
} from "./harness.ts";

const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");

test("monitors, host-wide admission, expectation fork points and readings at every inference", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const db = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows as unknown as any[][];
  writeFileSync(
    join(work, "trim.cjs"),
    `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8")); fs.writeFileSync(f, JSON.stringify(s.slice(0, 2)));`,
  );
  const watcher = `echo diag-line >&2 < /dev/null; until [ -f ${work}/err-go ]; do sleep 0.05; done; echo late-diag >&2; until [ -f ${work}/marker ]; do sleep 0.05; done; echo marker-ready; sleep 30`;

  const { faux, requests, readings } = scriptedProvider({
    Mira: [
      call("monitor", { command: watcher, wake: "lines" }),
      say("watching"),
      call("introspect", { query: "SELECT id, state, pgid, load FROM commands WHERE steer_lines = 1" }),
      say("seen"),
      say("noted"),
      call("monitor", { command: `until [ -f ${work}/release ]; do sleep 0.05; done`, load: 1 }),
      call("bash", { command: "echo second-ran", load: 1 }),
      say("both done"),
      call("bash", { command: "echo out-line; echo err-line >&2; exit 3", expect: "success" }),
      call("bash", { command: "true", expect: "failure" }),
      call("bash", { command: "true", expect: "success" }),
      say("checked"),
      call("bash", (messages) => ({ command: `node ${work}/trim.cjs ${contextPath(messages)}` })),
      say("trimmed"),
      call("monitor", { command: `echo $$ > ${work}/last-watcher.pid; sleep 30` }),
      call("monitor", { command: `echo ran > ${work}/never` }),
    ],
    Probe: [say("probed")],
  });
  const host = await startHost(stateDir, work, faux);
  const mira = () => requests.Mira ?? [];
  const command = (id: number) =>
    db(`SELECT state, exit_code, mismatch, fork_entry_id, pgid FROM commands WHERE id = ${id}`)[0];

  // A monitor keeps running while Mira is idle; stderr does not wake her, a stdout line does.
  await send(host, "Mira", "Watch for the marker.");
  await settled(host);
  assert.equal(mira().length, 2);
  const [watcherId, watcherPgid] = db("SELECT id, pgid FROM commands WHERE steer_lines = 1")[0]!;
  assert.match(
    textOf(mira()[1]!.at(-1)),
    new RegExp(
      `^Process ${watcherPgid} runs\\. Its stdout goes to \\S+/commands/${watcherId}/stdout and its stderr to \\S+/commands/${watcherId}/stderr\\.$`,
    ),
  );
  writeFileSync(join(work, "err-go"), "");
  const [watcherStderr] = db(`SELECT stderr_path FROM commands WHERE id = ${watcherId}`)[0]!;
  assert.equal(
    watcherStderr,
    join(stateDir, "trajectories", host.store.trajectory("Mira")!.id, "commands", String(watcherId), "stderr"),
    "a command's output is in its agent's directory",
  );
  await until(() => read(watcherStderr).includes("late-diag"), "the watcher's stderr");
  assert.deepEqual(db("SELECT count(*) FROM messages WHERE kind = 'watcher'"), [[0]], "stderr is never a wake line");
  assert.equal(mira().length, 2, "stderr does not wake Mira");

  writeFileSync(join(work, "marker"), "");
  await until(() => mira().length >= 3, "Mira to be woken by the stdout line");
  assert.equal(textOf(mira()[2]!.at(-1)), `Host: Process ${watcherPgid} stdout: marker-ready`);
  assert.equal(command(watcherId)![0], "running", "the line arrives before the watcher exits");
  assert.equal(host.entries("Mira").findLast(({ entry }) => entry.type === "custom_message")?.source, "watcher");
  await settled(host);
  assert.deepEqual(
    JSON.parse(textOf(mira()[3]!.at(-1))).rows,
    [[watcherId, "running", watcherPgid, 1]],
    "the handle is visible to the agent in SQL",
  );
  assert.deepEqual(host.state().bash, { reserved: 1, total: 50, queued: 0 });

  // Cancelling the handle from the host kills the group, releases the reservation and wakes Mira with the exit note.
  host.cancelCommand(watcherId);
  await until(
    () => host.state().bash.reserved === 0 && command(watcherId)![0] === "cancelled",
    "the watcher to be cancelled",
  );
  await until(() => !alive(-watcherPgid), "the watcher's process group to die", 3000);
  const exitNote: string = await until(
    () => db(`SELECT body FROM messages WHERE kind = 'note' AND command_id = ${watcherId}`)[0]?.[0],
    "the exit note",
  );
  assert.match(
    exitNote,
    new RegExp(`^Process ${watcherPgid} was cancelled by the human\\.\\n\\nstderr:\\ndiag-line\\nlate-diag\\n`),
  );
  assert.doesNotMatch(exitNote, /marker-ready/, "a steered watcher's stdout is not repeated in its exit note");
  await until(() => mira().length === 5, "the exit note to wake Mira");
  assert.equal(textOf(mira()[4]!.at(-1)), `Host: ${exitNote}`);
  await settled(host);

  // With a budget of 1, a second launch waits without inference; lowering the budget kills nothing.
  host.setBashBudget(1);
  await send(host, "Mira", "Run both.");
  await until(() => host.state().bash.queued === 1, "the second launch to queue");
  const [held, queued] = db("SELECT id, pgid FROM commands ORDER BY id DESC LIMIT 2").reverse();
  assert.ok(held && queued);
  const [holdId, holdPgid] = held,
    [queuedId] = queued;
  assert.equal(command(queuedId)![0], "queued");
  assert.deepEqual(db("SELECT bash_reserved, bash_total, bash_queued FROM hosts WHERE stopped_at IS NULL"), [
    [1, 1, 1],
  ]);
  assert.match(
    readings.Mira![6]!,
    /\| bash 1\/1, 0 queued$/,
    "the reading at the inference that launched the second command",
  );
  const facts = mira()[5]!
    .map(textOf)
    .filter((text) => text.startsWith("Host: "));
  assert.deepEqual(
    facts,
    [`Host: Process ${watcherPgid} stdout: marker-ready`, `Host: ${exitNote}`],
    "the exit note reaches Mira after the watcher's lines",
  );
  assert.equal(textOf(mira()[5]!.at(-1)), "Run both.");
  const inferencesWhileQueued = mira().length;
  host.setBashBudget(0.5);
  assert.equal(command(holdId)![0], "running");
  assert.ok(alive(-holdPgid), "admitted work keeps running after the budget falls");
  host.setBashBudget(1);
  assert.equal(command(queuedId)![0], "queued", "still queued while the first holds the budget");
  assert.equal(mira().length, inferencesWhileQueued, "queued work runs no inference");
  writeFileSync(join(work, "release"), "");
  await settled(host);
  assert.deepEqual(command(holdId)!.slice(0, 2), ["exited", 0]);
  assert.deepEqual(command(queuedId)!.slice(0, 2), ["exited", 0]);
  assert.equal(mira().length, inferencesWhileQueued + 1, "one inference for the admitted result, none while waiting");
  assert.match(
    textOf(
      mira()
        .at(-1)!
        .findLast((message) => message.role === "toolResult"),
    ),
    new RegExp(`^stdout:\\nsecond-ran\\n\\n\\nCommand ${queuedId} exited with code 0\\.$`),
  );
  assert.deepEqual(host.state().bash, { reserved: 0, total: 1, queued: 0 });

  // Expectations are compared in both directions; a mismatch records the result's entry as a fork point.
  await send(host, "Mira", "Check the expectations.");
  await settled(host);
  const expected = db(
    "SELECT id, call_id, expect, exit_code, mismatch, fork_entry_id FROM commands WHERE expect IS NOT NULL ORDER BY id",
  ) as any[][];
  assert.deepEqual(
    expected.map(([, , expect, exit, mismatch]) => [expect, exit, mismatch]),
    [
      ["success", 3, 1],
      ["failure", 0, 1],
      ["success", 0, 0],
    ],
  );
  const resultEntry = (callId: string) =>
    host
      .entries("Mira")
      .find(
        ({ entry }) =>
          entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolCallId === callId,
      )!;
  for (const [id, callId, , , mismatch, forkEntry] of expected) {
    const result = resultEntry(callId);
    assert.equal(forkEntry, mismatch ? result.entry.id : null);
    if (mismatch)
      assert.match(
        JSON.stringify(result.entry),
        new RegExp(`recorded as a fork point \\(commands.fork_entry_id of command ${id}\\)`),
      );
  }
  assert.match(
    JSON.stringify(resultEntry(expected[0]![1]).entry),
    /stdout:\\nout-line\\n\\n\\nstderr:\\nerr-line\\n\\n\\nCommand \d+ exited with code 3\./,
    "stdout and stderr stay distinct",
  );
  await host.call(null, "fork", { name: "Probe", from: "Mira", entry: expected[0]![5], message: "Why did it fail?" });
  await settled(host);
  const probe = requests.Probe![0]!;
  assert.match(
    textOf(probe.findLast((message) => message.role === "toolResult")),
    /Command \d+ exited with code 3\. It was expected to succeed/,
    "the fork's stack ends with the result",
  );
  assert.equal(
    probe.filter((message) => message.role === "assistant").length,
    mira()[8]!.filter((message) => message.role === "assistant").length + 1,
    "and nothing after it",
  );
  assert.equal(textOf(probe.at(-1)), "Why did it fail?");

  // Trimming context.json removes historical readings, but the fresh reading still arrives.
  await send(host, "Mira", "Trim your stack.");
  await settled(host);
  const trimmed = mira().at(-1)!;
  assert.equal(textOf(trimmed[1]), "Watch for the marker.");
  assert.ok(trimmed.length < mira().at(-2)!.length, "the edit was adopted");
  assert.ok(
    mira().every((stack) => !JSON.stringify(stack).includes("[host] inference")),
    "content-only request snapshots omit readings",
  );
  assert.equal(readings.Mira!.length, mira().length, "every request carries readings");
  assert.match(
    readings.Mira!.at(-1)!,
    /^\[host\] inference \d+ \| faux\/faux-1 \| context \d+ of 128000 tokens \| total in \d+ \(cached \d+, written \d+\) out \d+ \| \$0\.0000 \| UTC now \S+ \| \d+ min elapsed since \S+ \| current run \d+s elapsed \| bash 0\/1, 0 queued$/,
  );
  assert.deepEqual(
    db("SELECT name, responses > 0, cost FROM usage ORDER BY name"),
    [
      ["Mira", 1, 0],
      ["Probe", 1, 0],
    ],
    "peer costs are visible in SQL",
  );
  assert.deepEqual(
    host.state().trajectories.map((t) => [t.name, t.cost]),
    [
      ["Mira", 0],
      ["Probe", 0],
    ],
  );

  // Host stop kills the monitor and the queued one, whose call still waits for room, and wakes no agent.
  await send(host, "Mira", "Watch again.");
  await until(() => host.state().bash.queued === 1, "the second monitor to queue");
  const lastWatcher = await until(() => Number(read(join(work, "last-watcher.pid"))), "the monitor's pid");
  assert.ok(alive(lastWatcher));
  const inferences = Object.values(requests).flat().length;
  await host.stop();
  await until(() => !alive(lastWatcher), "the watcher to die", 3000);
  assert.equal(Object.values(requests).flat().length, inferences, "host stop wakes no agent");
  assert.deepEqual(db("SELECT state FROM commands ORDER BY id DESC LIMIT 2"), [["cancelled"], ["cancelled"]]);
  assert.equal(existsSync(join(work, "never")), false, "the queued launch never ran");
  const [queuedRow, watcherRow] = db("SELECT id FROM commands ORDER BY id DESC LIMIT 2");
  assert.ok(queuedRow && watcherRow);
  const [queuedLast] = queuedRow,
    [watcherLast] = watcherRow;
  assert.deepEqual(
    db(`SELECT count(*) FROM messages WHERE command_id IN (${watcherLast}, ${queuedLast})`),
    [[0]],
    "the stop reports them, not each command",
  );
  assert.match(
    db("SELECT body FROM messages WHERE kind = 'interruption'")[0]![0],
    new RegExp(
      `stopped by a deliberate shutdown\\.\\nInterrupted or unknown prior work: command ${watcherLast} .*was running; not restored; command ${queuedLast} .*was queued; never started\\.$`,
    ),
    "the monitors the host stop ended are recorded for their trajectory",
  );
});

test("spawn and fork name a model and effort; the human changes them for the next inference, which reads it as a fact; each inference records and reads what it used", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests, readings } = scriptedProvider(
    {
      Mira: [
        call("spawn", { name: "Ada", message: "hi", model: "faux/thinker", effort: "high" }),
        say("started"),
        say("again"),
        say("default"),
      ],
      Ada: [call("send", { to: ["Mira"], quiet: true, message: "hello" }), say("hello")],
      Bea: [say("here")],
    },
    { models: [{ id: "plain" }, { id: "thinker", reasoning: true }] },
  );
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  await send(host, "Mira", "Start Ada.");
  await settled(host);
  await assert.rejects(
    host.call(null, "spawn", { name: "Bad", message: "", model: "faux/none" }),
    /Unknown model faux\/none/,
  );
  await host.setModel("Mira", { model: "faux/thinker", effort: "low" });
  await send(host, "Mira", "Again.");
  await settled(host);
  // Choosing the host's default effort gives the next inference the effort a new session gets.
  await host.setModel("Mira", { model: "faux/thinker" });
  await send(host, "Mira", "Default.");
  await settled(host);
  // Pi 1.9.1 inserts a system patch naming the new model before the triggering prompt.
  const modelPatch = requests.Mira![2]!.at(-2);
  assert.ok(modelPatch?.role === "system");
  assert.match(modelPatch.sections?.model ?? "", /model thinker \(provider: faux\)/);
  assert.deepEqual(
    requests.Mira!.slice(2).map((request) =>
      request
        .filter((message) => message.role !== "system")
        .map(textOf)
        .slice(-2),
    ),
    [
      ["Host: The human set model faux/thinker, effort low from the next inference.", "Again."],
      ["Host: The human set model faux/thinker, effort medium from the next inference.", "Default."],
    ],
  );
  assert.deepEqual(
    readings.Mira!.map((reading) => /^\[host\] inference \d+ \| (\S+) \|/.exec(reading)![1]),
    ["faux/plain", "faux/plain", "faux/thinker", "faux/thinker"],
  );

  // A stored model that is no longer in the catalog fails the activation: the message stays recorded, the sender
  // learns why it reached no one, and a later delivery activates again.
  await host.call(null, "spawn", { name: "Bea", message: "" });
  host.store.setTrajectoryModel(host.store.trajectory("Bea")!.id, "gone/model", null);
  const refused = await send(host, "Bea", "Are you there?");
  assert.match(
    refused.text,
    /^Accepted message \d+ for Bea \(wakes\)\. Bea could not be activated: Unknown model gone\/model; nearest of \d+: [^;]+; \S+\/models\.tsv lists the models this host can use\.$/,
  );
  await host.setModel("Bea", { model: "faux/plain" });
  await send(host, "Bea", "Now?");
  await settled(host);
  assert.equal(requests.Bea!.length, 1);
  await host.stop();
  assert.deepEqual(queryReadOnly(join(stateDir, "workspace.db"), "SELECT stop FROM hosts").rows, [["deliberate"]]);
  assert.equal(requests.Ada!.length, 2);
  const used = queryReadOnly(
    join(stateDir, "workspace.db"),
    "SELECT t.name, i.model, i.effort FROM inferences i JOIN trajectories t ON t.id = i.trajectory_id ORDER BY t.name, i.id",
  ).rows;
  assert.deepEqual(used, [
    ["Ada", "faux/thinker", "high"],
    ["Ada", "faux/thinker", "high"],
    ["Bea", "faux/plain", "off"],
    ["Mira", "faux/plain", "off"],
    ["Mira", "faux/plain", "off"],
    ["Mira", "faux/thinker", "low"],
    ["Mira", "faux/thinker", "medium"],
  ]);
  assert.deepEqual(
    queryReadOnly(join(stateDir, "workspace.db"), "SELECT effort FROM trajectories WHERE name = 'Mira'").rows,
    [[null]],
  );
});

test("an agent changes its own model and effort through model.json from the next inference; an invalid edit is rejected and the file shows the current choice again", async () => {
  const stateDir = tempDir("apple-pi-state-");
  let host: Awaited<ReturnType<typeof startHost>>;
  const write = (value: object) =>
    call("bash", () => ({
      command: `echo '${JSON.stringify(value)}' > ${join(stateDir, "trajectories", host.store.trajectory("Mira")!.id, "model.json")}`,
    }));
  const { faux, requests } = scriptedProvider(
    {
      Mira: [
        write({ model: "faux/thinker", effort: "high" }),
        write({ model: "faux/none", effort: "low" }),
        write({ model: "faux/thinker", effort: null }),
        say("done"),
      ],
    },
    { models: [{ id: "plain" }, { id: "thinker", reasoning: true }] },
  );
  host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const modelFile = join(stateDir, "trajectories", host.store.trajectory("Mira")!.id, "model.json");
  assert.deepEqual(JSON.parse(readFileSync(modelFile, "utf8")), { model: "faux/plain", effort: null });
  await send(host, "Mira", "Switch models.");
  await settled(host);
  await host.stop();
  const used = queryReadOnly(join(stateDir, "workspace.db"), "SELECT model, effort FROM inferences ORDER BY id").rows;
  assert.deepEqual(used, [
    ["faux/plain", "off"],
    ["faux/thinker", "high"],
    ["faux/thinker", "high"],
    ["faux/thinker", "medium"],
  ]);
  assert.equal(
    textOf(requests.Mira![1]!.at(-1)),
    "Host: Adopted the model.json edit: model faux/thinker, effort high from the next inference.",
  );
  assert.match(
    textOf(requests.Mira![2]!.at(-1)),
    /^Host: Rejected the model\.json edit: .*faux\/none.*\. Nothing changed; model\.json shows the current model and effort again\.$/,
  );
  assert.equal(
    textOf(requests.Mira![3]!.at(-1)),
    "Host: Adopted the model.json edit: model faux/thinker, effort medium from the next inference.",
  );
  assert.deepEqual(JSON.parse(readFileSync(modelFile, "utf8")), { model: "faux/thinker", effort: null });
});

test("a long command's whole output is in its file while its result shows the end; a job it leaves keeps writing to that file and its call returns at once; a monitor that cannot start ends its call as failed", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const db = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows as unknown as any[][];
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", { command: "seq 1 300000" }),
      say("counted"),
      call("bash", {
        command: `(until [ -f ${work}/go ]; do sleep 0.05; done; echo late; echo survived > ${work}/after) & echo early`,
      }),
      say("left"),
      call("monitor", () => {
        // Lose the base after inference admission, before the command can start.
        rmSync(work, { recursive: true });
        return { command: "echo never" };
      }),
      say("removed"),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  const result = () => textOf(requests.Mira!.at(-1)!.findLast((message) => message.role === "toolResult"));

  await send(host, "Mira", "Count.");
  await settled(host);
  const counted = result();
  const [stdoutPath] = db("SELECT stdout_path FROM commands WHERE id = 1")[0]!;
  assert.equal(readFileSync(stdoutPath, "utf8"), Array.from({ length: 300000 }, (_, i) => `${i + 1}\n`).join(""));
  assert.match(
    counted,
    new RegExp(`\\n299999\\n300000\\n\\[showing the last 2000 of 300001 lines; the full stdout is in ${stdoutPath}\\]`),
  );
  assert.doesNotMatch(counted, /\n1\n/);

  await send(host, "Mira", "Leave a job.");
  await settled(host);
  assert.equal(result(), "stdout:\nearly\n\n\nCommand 2 exited with code 0.");
  writeFileSync(join(work, "go"), "");
  await until(() => existsSync(join(work, "after")), "the job to write after its command's result");
  const [jobStdout] = db("SELECT stdout_path FROM commands WHERE id = 2")[0]!;
  await until(() => read(jobStdout) === "early\nlate\n", "the job's late line in its command's stdout file");

  await send(host, "Mira", "Monitor a command.");
  await until(
    () => host.state().trajectories.some((t) => t.state === "idle" && t.directoryError && t.pending),
    "the run to pause after losing its base",
  );
  mkdirSync(work);
  await host.call(null, "retry_directory", { agent: "Mira" });
  await settled(host);
  assert.match(result(), /Command 3 could not start: Base directory unavailable/);
  assert.deepEqual(db("SELECT state, pgid, exit_code FROM commands WHERE id = 3"), [["failed", null, null]]);
  assert.deepEqual(
    db("SELECT count(*) FROM messages WHERE command_id = 3"),
    [[0]],
    "a monitor that never ran has no end fact",
  );
  await host.stop();
});

test("a command's output reaches its result whole when many large outputs end at once", async () => {
  const dir = tempDir("apple-pi-output-");
  const printed = Array.from({ length: 300000 }, (_, i) => `${i + 1}\n`).join("").length;
  const received = await Promise.all(
    Array.from({ length: 100 }, async (_, i) => {
      let length = 0;
      const end = await runCommand("seq 1 300000", {
        cwd: dir,
        env: process.env,
        stdoutPath: join(dir, `${i}.out`),
        stderrPath: join(dir, `${i}.err`),
        signal: new AbortController().signal,
        onStart: () => {},
        onStdout: (text) => (length += text.length),
        onStderr: () => {},
      });
      assert.deepEqual(end, { state: "exited", exitCode: 0 });
      assert.equal(statSync(join(dir, `${i}.out`)).size, printed, "the file is complete at return");
      return length;
    }),
  );
  assert.deepEqual(
    received,
    received.map(() => printed),
  );
});

test("kill <pid> from bash ends a monitor and everything in its process group, then its end fact wakes its agent; redirected output wakes no one; a monitor that waits for room returns its pid once it runs", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const db = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows as unknown as any[][];
  const pidOf = (messages: any[]) => /Process (\d+) runs\./.exec(messages.map(textOf).join("\n"))![1];
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("monitor", {
        wake: "lines",
        command: `(sleep 300; true) & echo $! > ${work}/subshell.pid; sleep 301 | cat`,
      }),
      call("bash", (messages) => ({ command: `kill ${pidOf(messages)}` })),
      say("killed"),
      say("ended"),
    ],
    Sol: [
      call("monitor", { wake: "lines", command: "echo quiet > /dev/null; echo also-quiet > /dev/null" }),
      say("started"),
      say("ended"),
    ],
    Ada: [
      call("monitor", { command: `until [ -f ${work}/release ]; do sleep 0.05; done` }),
      call("monitor", { command: "echo admitted", wake: "lines" }),
      ...Array.from({ length: 4 }, () => say("seen")),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  const results = (name: string) =>
    host
      .entries(name)
      .filter(({ entry }) => entry.type === "message" && entry.message.role === "toolResult")
      .map(({ entry }) => textOf((entry as any).message));
  const facts = (name: string) =>
    db(
      `SELECT m.kind, m.command_id, m.body FROM messages m JOIN commands c ON c.id = m.command_id JOIN trajectories t ON t.id = c.trajectory_id WHERE t.name = '${name}' ORDER BY m.id`,
    );
  const reached = (name: string, text: string) => requests[name]?.flat().some((message) => textOf(message) === text);
  try {
    await host.call(null, "spawn", { name: "Sol", message: "Start it." });
    const [quietPid] = (
      await until(() => facts("Sol").length > 0 && db("SELECT pgid FROM commands"), "the quiet monitor's end fact")
    )[0]!;
    await settled(host);
    assert.deepEqual(
      facts("Sol").map(([kind, , body]) => [kind, body]),
      [["note", `Process ${quietPid} exited with code 0.`]],
      "redirected output gives no line facts and one end fact",
    );

    await send(host, "Mira", "Start it, then kill it.");
    const [sleeper, pid] = (
      await until(
        () =>
          facts("Mira").length > 0 &&
          db(
            `SELECT id, pgid FROM commands WHERE background = 1 AND trajectory_id = '${host.store.trajectory("Mira")!.id}'`,
          ),
        "the killed monitor's end fact",
      )
    )[0]!;
    await settled(host);
    const subshell = Number(read(join(work, "subshell.pid")));
    assert.ok(subshell > 0);
    assert.deepEqual(facts("Mira"), [["note", sleeper, `Process ${pid} exited with code 143.`]]);
    assert.ok(reached("Mira", `Host: Process ${pid} exited with code 143.`), "the end fact reaches Mira");
    assert.equal(alive(-pid), false, "nothing of its process group is left");
    assert.equal(alive(subshell), false);

    host.setBashBudget(1);
    await host.call(null, "spawn", { name: "Ada", message: "Hold the budget." });
    await until(() => host.state().bash.queued === 1, "the second monitor to wait for room");
    const [waiting, state, waitingPid] = db("SELECT id, state, pgid FROM commands ORDER BY id DESC LIMIT 1")[0]!;
    assert.deepEqual([state, waitingPid], ["queued", null]);
    assert.equal(results("Ada").length, 1, "its call has not returned");
    writeFileSync(join(work, "release"), "");
    await until(
      () => facts("Ada").some(([kind, id, body]) => kind === "watcher" && id === waiting && body === "admitted"),
      "the admitted monitor's line",
    );
    await settled(host);
    const [admittedPid, stdout, stderr] = db(
      `SELECT pgid, stdout_path, stderr_path FROM commands WHERE id = ${waiting}`,
    )[0]!;
    assert.equal(
      results("Ada")[1],
      `Process ${admittedPid} runs. Its stdout goes to ${stdout} and its stderr to ${stderr}.`,
    );
    assert.ok(reached("Ada", `Host: Process ${admittedPid} stdout: admitted`));
  } finally {
    await host.stop();
  }
});

test("a command the shell or its output files refuse, at launch or while it runs, or whose load is more than the whole Bash budget, ends as failed with the reason, and the host keeps running", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const db = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows as unknown as any[][];
  const output = (id: number) =>
    join(dirname(dirname(db("SELECT stdout_path FROM commands WHERE id = 1")[0]![0])), String(id), "stdout");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", { command: "echo a\u0000b" }),
      call("bash", () => ({ command: `mkdir -p ${output(3)}` })),
      call("bash", { command: "echo never" }),
      call("bash", () => ({
        command: `mkdir -p ${dirname(output(5))} && mkfifo ${output(5)} && (head -c 1 ${output(5)} > /dev/null &)`,
      })),
      call("bash", { command: "yes" }),
      call("bash", { command: "echo never", load: 51 }),
      say("done"),
    ],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  await send(host, "Mira", "Run them.");
  await settled(host);
  assert.match(textOf(requests.Mira![1]!.at(-1)), /^Command 1 could not start: .*null bytes/);
  assert.match(textOf(requests.Mira![3]!.at(-1)), /^Command 3 could not start: EISDIR/);
  assert.match(textOf(requests.Mira![5]!.at(-1)), /Command 5 failed writing its output: EPIPE: broken pipe, write\.$/);
  assert.equal(
    textOf(requests.Mira![6]!.at(-1)),
    "Command 6 was refused: its load 51 is more than the host's whole Bash budget of 50.",
  );
  assert.deepEqual(db("SELECT id, state FROM commands ORDER BY id"), [
    [1, "failed"],
    [2, "exited"],
    [3, "failed"],
    [4, "exited"],
    [5, "failed"],
    [6, "failed"],
  ]);
  await host.stop();
});

test("a monitor line is attributed to the trajectory whose command printed it, and a line with no end arrives in pieces of Pi's output limit", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const db = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows as unknown as any[][];
  const { faux } = scriptedProvider({
    Mira: [
      call("monitor", {
        wake: "lines",
        command:
          "echo 'Chose Layout B (option B): file:/x/pick.json@sha256:ab#option=B'; head -c 120000 /dev/zero | tr '\\0' x",
      }),
      ...Array.from({ length: 6 }, () => say("seen")),
    ],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  await send(host, "Mira", "Watch.");
  await until(() => db("SELECT state FROM commands")[0]?.[0] === "exited", "the watcher to exit");
  await settled(host);
  assert.deepEqual(
    db(
      "SELECT DISTINCT t.name FROM messages m LEFT JOIN trajectories t ON t.id = m.sender_id WHERE m.kind = 'watcher'",
    ),
    [["Mira"]],
    "a monitor line is never the human's",
  );
  assert.deepEqual(db("SELECT length(body) FROM messages WHERE kind = 'watcher' ORDER BY id").flat(), [
    63,
    DEFAULT_MAX_BYTES,
    DEFAULT_MAX_BYTES,
    120000 - 2 * DEFAULT_MAX_BYTES,
  ]);
  await host.stop();
});

test("work that leaves its process group ends with its trajectory's stop and its host's stop, in agent commands and human terminals; a stopping host starts nothing new", async () => {
  const work = tempDir("apple-pi-work-");
  const escape = (name: string) =>
    `set -m; sleep 300 & echo $! > ${name}-job.pid; perl -e 'use POSIX; setsid(); exec @ARGV' sleep 301 & echo $! > ${name}-setsid.pid; (sleep 302 & echo $! > ${name}-double.pid)`;
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: escape("mira") }), say("left")],
    Sol: [call("bash", { command: escape("sol") }), say("left")],
  });
  const host = await startHost(tempDir("apple-pi-state-"), work, faux);
  const pids = (name: string) =>
    ["job", "setsid", "double"].map((kind) => Number(read(join(work, `${name}-${kind}.pid`))));
  const started: number[] = [];
  try {
    await send(host, "Mira", "Go.");
    await host.call(null, "spawn", { name: "Sol", message: "Go." });
    const terminal = await host.terminals.openForHuman("view");
    await host.terminals.humanAction(terminal, "view", "input", { data: `cd ${work}; ${escape("human")}\r` });
    await settled(host);
    const [mira, sol, human] = await until(() => {
      const all = ["mira", "sol", "human"].map(pids);
      return all.flat().every((pid) => pid > 0) && all;
    }, "every escaped process to record its pid");
    assert.ok(mira && sol && human);
    started.push(...mira, ...sol, ...human);
    assert.ok(started.every(alive), "the processes outlived the commands that started them");

    await host.stopTrajectory("Mira");
    assert.deepEqual(mira.map(alive), [false, false, false], "stopping Mira ended her escaped processes");
    assert.ok([...sol, ...human].every(alive), "and only hers");

    // A stopping host refuses new work instead of starting what its stop would have to end.
    const stopping = host.stop();
    await assert.rejects(
      host.call(null, "send", { to: ["Sol"], message: "late" }),
      /^Error: The host is stopping; nothing was done\.$/,
    );
    await assert.rejects(
      host.terminals.openForHuman("view"),
      /^Error: The host is stopping; no terminal was opened\.$/,
    );
    await stopping;
    assert.deepEqual(
      [...sol, ...human].map(alive),
      [false, false, false, false, false, false],
      "stopping the host ended the rest",
    );
  } finally {
    for (const pid of started.filter(alive)) process.kill(pid, "SIGKILL");
  }
});

test("a burst of monitor output reaches its agent line by line without stalling the host", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const db = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows as unknown as any[][];
  const { faux, requests } = scriptedProvider({
    Mira: [call("monitor", { command: "seq 1 20000", wake: "lines" }), ...Array.from({ length: 50 }, () => say("ok"))],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Count.");
    await until(() => db("SELECT state FROM commands")[0]?.[0] === "exited", "the command to end");
    await settled(host);
    const [pid] = db("SELECT pgid FROM commands")[0]!;
    const delivered = requests
      .Mira!.at(-1)!
      .map(textOf)
      .filter((text) => text.startsWith(`Host: Process ${pid} stdout: `));
    assert.equal(delivered.length, 20000);
    assert.equal(delivered.at(-1), `Host: Process ${pid} stdout: 20000`);
  } finally {
    await host.stop();
  }
});

test("spawn and fork take a working directory relative to the caller's; a fork in another directory is told so", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  mkdirSync(join(work, "sub"));
  const { faux, requests } = scriptedProvider({
    Mira: [call("spawn", { name: "Kit", message: "Where are you?", cwd: "sub" }), say("started")],
    Kit: [call("bash", { command: "pwd" }), say("here")],
    Probe: [say("shared")],
    Apart: [say("apart")],
  });
  const host = await startHost(stateDir, work, faux);
  try {
    await send(host, "Mira", "Start Kit in sub.");
    await settled(host);
    assert.match(textOf(requests.Kit![1]!.at(-1)), /\/sub\n/);
    await assert.rejects(
      host.call(null, "spawn", { message: "", cwd: "missing" }),
      new RegExp(`^Error: ${join(work, "missing")} is not a directory; nothing was started\\.$`),
    );
    const entry = host.entries("Kit").at(-1)!.entry.id;
    await host.call(null, "fork", { name: "Probe", from: "Kit", entry, message: "Go." });
    await host.call(null, "fork", { name: "Apart", from: "Kit", entry, message: "Go.", cwd: "." });
    await settled(host);
    assert.deepEqual(rows(stateDir, "SELECT name, cwd FROM trajectories ORDER BY created_at"), [
      ["workspace", work],
      ["Mira", work],
      ["Kit", join(work, "sub")],
      ["Probe", join(work, "sub")],
      ["Apart", work],
    ]);
    const forkFact = (name: string) =>
      requests[name]![0]!.map(textOf).find((text) => text.startsWith(`Host: You are ${name}, forked`));
    assert.match(
      forkFact("Probe")!,
      /Your working directory and its files are shared with Kit, as they are now, not as of that entry\.$/,
    );
    assert.match(
      forkFact("Apart")!,
      new RegExp(`Your working directory is ${work}; Kit's is ${join(work, "sub")}\\.$`),
    );
  } finally {
    await host.stop();
  }
});

test("monitor exit is the default: raw output stays in files and only completion wakes the owner", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const command = `seq 1 10000; echo '{"event":"ignored"}'; echo diagnostic >&2; until [ -f ${work}/go ]; do sleep 0.05; done; exit 3`;
  const { faux, requests } = scriptedProvider({ Mira: [call("monitor", { command }), say("waiting"), say("done")] });
  const host = await startHost(stateDir, work, faux);
  try {
    await send(host, "Mira", "Run it.");
    await settled(host);
    const [id, stdout, stderr] = rows(stateDir, "SELECT id, stdout_path, stderr_path FROM commands")[0]!;
    await until(
      () => read(String(stderr)) === "diagnostic\n" && read(String(stdout)).endsWith('{"event":"ignored"}\n'),
      "both streams to reach their files",
    );
    assert.equal(requests.Mira!.length, 2);
    assert.deepEqual(rows(stateDir, `SELECT kind FROM messages WHERE command_id = ${id}`), []);
    assert.equal(
      read(String(stdout)),
      Array.from({ length: 10000 }, (_, i) => `${i + 1}\n`).join("") + '{"event":"ignored"}\n',
    );
    writeFileSync(join(work, "go"), "");
    await until(() => requests.Mira!.length === 3, "the completion wake");
    await settled(host);
    const notes = rows(stateDir, `SELECT kind, body FROM messages WHERE command_id = ${id}`);
    assert.equal(notes.length, 1);
    const [kind, body] = notes[0]!;
    assert.equal(kind, "note");
    assert.match(String(body), /^Process \d+ exited with code 3\./);
    assert.ok(String(body).includes(String(stdout)) && String(body).includes(String(stderr)));
    assert.doesNotMatch(String(body), /diagnostic|ignored/);
  } finally {
    await host.stop();
  }
});

test("monitor event mode accepts only complete bounded stdout JSON events while preserving raw streams", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const command = [
    `printf '%s\\n' 'noise' '{not-json}' '{"event":""}' '{"event":42}' '{"other":"log"}'`,
    `printf '%s\\n' '{"event":"stderr"}' >&2`,
    `head -c ${DEFAULT_MAX_BYTES + 1} /dev/zero | tr '\\0' x; printf '%s\\n' '{"event":"oversized-suffix"}'`,
    `printf '%s' '{ "event":'; sleep 0.1; printf '%s\\n' ' "ready", "count": 3 }'`,
    `until [ -f ${work}/go ]; do sleep 0.05; done`,
    `printf '%s' '{"event":"unterminated"}'`,
  ].join("; ");
  const { faux, requests } = scriptedProvider({
    Mira: [call("monitor", { command, wake: "event" }), say("waiting"), say("ready"), say("done")],
  });
  const host = await startHost(stateDir, work, faux);
  try {
    await send(host, "Mira", "Watch events.");
    const [id, stdout, stderr, pgid] = await until(
      () => rows(stateDir, "SELECT id, stdout_path, stderr_path, pgid FROM commands WHERE pgid IS NOT NULL")[0],
      "the monitor to start",
    )!;
    await until(() => requests.Mira!.length === 3, "the structured event wake");
    await settled(host);
    assert.deepEqual(rows(stateDir, `SELECT kind,body FROM messages WHERE command_id=${id}`), [
      ["watcher", '{"event":"ready","count":3}'],
    ]);
    assert.equal(textOf(requests.Mira![2]!.at(-1)), `Host: Process ${pgid} stdout: {"event":"ready","count":3}`);
    assert.match(read(String(stdout)), /noise[\s\S]*oversized-suffix[\s\S]*\{ "event": "ready", "count": 3 \}/);
    assert.equal(read(String(stderr)), '{"event":"stderr"}\n');
    writeFileSync(join(work, "go"), "");
    await until(() => requests.Mira!.length === 4, "the completion wake");
    await settled(host);
    assert.match(read(String(stdout)), /\{"event":"unterminated"\}$/);
    assert.deepEqual(rows(stateDir, `SELECT kind FROM messages WHERE command_id=${id} ORDER BY id`), [
      ["watcher"],
      ["note"],
    ]);
  } finally {
    await host.stop();
  }
});

for (const wake of ["lines", "event"] as const) {
  test(`monitor ${wake} batches separately written stdout notifications and flushes on completion`, async () => {
    const stateDir = tempDir("apple-pi-state-");
    const work = tempDir("apple-pi-work-");
    const body = (n: number) => (wake === "event" ? JSON.stringify({ event: "progress", n }) : `line ${n}`);
    const print = (n: number) => `printf '%s\\n' '${body(n)}'`;
    const gate = (name: string) => `until [ -f ${work}/${name} ]; do sleep 0.02; done`;
    const command = [
      gate("start"),
      print(1),
      "sleep 0.4",
      print(2),
      "sleep 0.4",
      print(3),
      gate("finish"),
      print(4),
    ].join("; ");
    const { faux, requests } = scriptedProvider({
      Mira: [call("monitor", { command, wake }), say("waiting"), say("batch"), say("complete")],
    });
    const host = await startHost(stateDir, work, faux);
    try {
      await send(host, "Mira", "Watch.");
      await settled(host);
      assert.equal(requests.Mira!.length, 2);
      const [pid] = rows(stateDir, "SELECT pgid FROM commands")[0]!;
      const lines = (index: number) =>
        requests.Mira![index]!.map(textOf).filter((text) => text.startsWith(`Host: Process ${pid} stdout: `));
      writeFileSync(join(work, "start"), "");
      await until(() => requests.Mira!.length >= 3, "the notification batch");
      await settled(host);
      assert.equal(requests.Mira!.length, 3);
      assert.deepEqual(
        lines(2),
        [1, 2, 3].map((n) => `Host: Process ${pid} stdout: ${body(n)}`),
      );
      assert.deepEqual(rows(stateDir, "SELECT state FROM commands"), [["running"]]);
      writeFileSync(join(work, "finish"), "");
      await until(() => requests.Mira!.length >= 4, "the completion batch");
      await settled(host);
      assert.equal(requests.Mira!.length, 4);
      assert.deepEqual(
        lines(3),
        [1, 2, 3, 4].map((n) => `Host: Process ${pid} stdout: ${body(n)}`),
      );
      assert.match(textOf(requests.Mira![3]!.at(-1)), new RegExp(`^Host: Process ${pid} exited`));
      assert.deepEqual(rows(stateDir, "SELECT kind FROM messages WHERE command_id IS NOT NULL ORDER BY id"), [
        ["watcher"],
        ["watcher"],
        ["watcher"],
        ["watcher"],
        ["note"],
      ]);
    } finally {
      await host.stop();
    }
  });
}
