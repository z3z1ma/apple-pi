import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Message } from "@earendil-works/pi-ai";
import {
  alive,
  call,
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

const lines = (file: string) => readFileSync(file, "utf8").trim().split("\n");
const pid = (file: string) => Number(readFileSync(file, "utf8"));

test("after an unclean host stop the next host kills its running job, answers the interrupted call and reruns nothing, even after a host that died while recovering; a deliberate stop wakes no one", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const child = spawn(process.execPath, [join(import.meta.dirname, "fixtures", "crash-host.ts"), stateDir, work], {
    stdio: "inherit",
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  await until(() => existsSync(join(work, "ready")), "the child host to run its job and queue a message").finally(() =>
    child.kill("SIGKILL"),
  );
  await exited;
  const orphan = pid(join(work, "job.pid"));
  const escaped = pid(join(work, "escaped.pid"));
  const terminalJob = pid(join(work, "terminal-job.pid"));
  const crashWatcher = pid(join(work, "bg-watcher.pid"));
  // A host that cannot run ps fails while it ends the crashed host's processes, as a host that died there would.
  const doomed = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { scriptedProvider, startHost } from ${JSON.stringify(join(import.meta.dirname, "harness.ts"))}; await startHost(process.argv[1], process.argv[2], scriptedProvider({}).faux);`,
      stateDir,
      work,
    ],
    {
      env: { PATH: "/nonexistent" },
      encoding: "utf8",
    },
  );
  assert.match(doomed.stderr, /spawn ps ENOENT/);
  assert.ok(alive(orphan), "the doomed host ended nothing");

  try {
    const { faux, requests } = scriptedProvider({
      Mira: [
        say("Noted the interruption."),
        call("bash", { command: `sleep 30 & echo $! > ${work}/watcher.pid; echo started` }),
        say("Watching."),
        call("bash", { command: `echo $$ > ${work}/fg.pid; sleep 30` }),
        say("Back after a deliberate stop."),
      ],
    });
    let host = await startHost(stateDir, work, faux);
    await until(() => !alive(orphan), "the crashed host's running job to be killed", 3000);
    assert.ok(!alive(escaped), "and the job's process that left its process group");
    assert.ok(!alive(terminalJob), "and the job left in its terminal");
    assert.ok(!alive(crashWatcher), "and its monitor");
    assert.deepEqual(
      host.state().trajectories.map((t) => [t.name, t.state, t.pending]),
      [["Mira", "idle", 1]],
      "the accepted message stays pending",
    );
    assert.equal(requests.Mira?.length ?? 0, 0, "starting the host runs no inference");
    assert.equal(
      host.state().trajectories[0]!.interrupted,
      true,
      "host state shows the interruption until it is reported",
    );

    await send(host, "Mira", "wake");
    await settled(host);
    assert.equal(host.state().trajectories[0]!.interrupted, false, "the activation reported the interruption");
    const woken = requests.Mira![0] as Message[];
    assert.equal(
      textOf(woken.findLast((m) => m.role === "toolResult")),
      "Interrupted: this call did not finish on the host that ran it. Its outcome is unknown; it was not run again.",
    );
    const fact = textOf(woken.find((m) => textOf(m).startsWith("Host: Interruption:")));
    assert.match(
      fact,
      /^Host: Interruption: host .* \(host id \S+, pid \d+, state directory .*\) stopped without a deliberate shutdown\.\nInterrupted or unknown prior work: command 1 ".*bg-watcher\.pid.*" \(monitor\) was running; not restored\.$/,
    );
    assert.deepEqual(woken.slice(-3).map(textOf), ["queued while busy", fact, "wake"]);
    assert.deepEqual(lines(join(work, "runs.txt")), ["run"]);
    assert.equal(
      host.entries("Mira").filter(({ entry }) => JSON.stringify(entry).includes("queued while busy")).length,
      1,
    );
    const hosts = rows(stateDir, "SELECT stop FROM hosts ORDER BY started_at");
    assert.deepEqual(hosts, [["crash"], ["crash"], [null]]);

    // A deliberate stop kills the watcher and the running call and wakes no agent; the call's own result says the stop ended it.
    await send(host, "Mira", "start a watcher");
    await settled(host);
    await send(host, "Mira", "run in the foreground");
    await until(() => existsSync(join(work, "fg.pid")), "the foreground call");
    const watcher = pid(join(work, "watcher.pid"));
    const fg = pid(join(work, "fg.pid"));
    const before = requests.Mira!.length;
    await host.stop();
    await until(() => !alive(watcher) && !alive(fg), "owned processes to stop", 3000);
    assert.equal(requests.Mira!.length, before);

    host = await startHost(stateDir, work, faux);
    assert.equal(requests.Mira!.length, before);
    await send(host, "Mira", "hello again");
    await settled(host);
    const next = requests.Mira!.at(-1)!.map(textOf);
    assert.ok(next.some((text) => /^Command \d+ was cancelled because the host stopped\.$/.test(text)));
    assert.ok(
      !next.some((text) => text.includes("stopped by a deliberate shutdown")),
      "no interruption fact claims otherwise",
    );
    assert.deepEqual(rows(stateDir, "SELECT stop FROM hosts ORDER BY started_at"), [
      ["crash"],
      ["crash"],
      ["deliberate"],
      [null],
    ]);
    await host.stop();
  } finally {
    if (alive(orphan)) process.kill(orphan, "SIGKILL");
  }
});

test("an agent cut off in a call shows as interrupted after a crash and after a deliberate stop, without a fact to it, until it runs again; one the human stopped does not", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const inCall = (name: string) => `echo $$ > ${work}/${name}.pid; sleep 30`;
  const harness = JSON.stringify(join(import.meta.dirname, "harness.ts"));
  const crashing = `import { call, scriptedProvider, send, startHost } from ${harness}; const [stateDir, work, command] = process.argv.slice(1); await send(await startHost(stateDir, work, scriptedProvider({ Mira: [call("bash", { command })] }).faux), "Mira", "Go.");`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", crashing, stateDir, work, inCall("crashed")], {
    stdio: "inherit",
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  await until(() => existsSync(join(work, "crashed.pid")), "the crashing host's call").finally(() =>
    child.kill("SIGKILL"),
  );
  await exited;

  const { faux } = scriptedProvider({
    Mira: [
      say("Back."),
      call("bash", { command: inCall("stopped") }),
      say("Back again."),
      call("bash", { command: inCall("human") }),
      say("Stopped by you."),
    ],
  });
  let host = await startHost(stateDir, work, faux);
  const interrupted = () => host.state().trajectories[0]!.interrupted;
  try {
    assert.equal(interrupted(), true, "after a crash");
    assert.deepEqual(rows(stateDir, "SELECT count(*) FROM messages WHERE kind = 'interruption'"), [[0]]);
    await send(host, "Mira", "wake");
    await settled(host);
    assert.equal(interrupted(), false);

    await send(host, "Mira", "run");
    await until(() => existsSync(join(work, "stopped.pid")), "the call");
    await host.stop();
    host = await startHost(stateDir, work, faux);
    assert.equal(interrupted(), true, "after a deliberate stop");
    assert.deepEqual(rows(stateDir, "SELECT count(*) FROM messages WHERE kind = 'interruption'"), [[0]]);
    await send(host, "Mira", "go on");
    await settled(host);
    assert.equal(interrupted(), false);

    await send(host, "Mira", "run again");
    await until(() => existsSync(join(work, "human.pid")), "the call the human stops");
    await host.stopTrajectory("Mira");
    await settled(host);
    await host.stop();
    host = await startHost(stateDir, work, faux);
    assert.equal(interrupted(), false, "the human's Stop ended the run, not the host");
  } finally {
    await host.stop();
  }
});

test("a human Stop's hold survives a host restart", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({ Mira: [say("ok")] });
  const work = tempDir("apple-pi-work-");
  const held = () => host.state().trajectories.map((t) => [t.name, t.held]);
  let host = await startHost(stateDir, work, faux);
  try {
    await host.stopTrajectory("Mira");
    await host.stop();
    host = await startHost(stateDir, work, faux);
    assert.deepEqual(held(), [["Mira", true]], "after a restart");
    await send(host, "Mira", "Go on.");
    await settled(host);
    assert.deepEqual(held(), [["Mira", false]]);
    assert.equal(requests.Mira!.length, 1);
  } finally {
    await host.stop();
  }
});
