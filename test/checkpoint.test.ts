import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import type { Message } from "@earendil-works/pi-ai";
import { restoreCheckpoint } from "../src/checkpoint.ts";
import { installationId } from "../src/installation.ts";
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

const json = (value: unknown) => JSON.parse(JSON.stringify(value));
const lines = (file: string) => readFileSync(file, "utf8").trim().split("\n");
const pid = (file: string) => Number(readFileSync(file, "utf8"));

function gitRepo(commits: number) {
  const dir = tempDir("apple-pi-repo-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], {
      encoding: "utf8",
    }).trim();
  git("init", "-q");
  for (let i = 0; i < commits; i++) git("commit", "-q", "--allow-empty", "-m", `commit ${i}`);
  return { dir, head: git("rev-parse", "HEAD") };
}

const WATCHER = `import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("heartbeat.db");
db.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS beats (n INTEGER PRIMARY KEY, at TEXT)");
setInterval(() => db.prepare("INSERT INTO beats (at) VALUES (?)").run(new Date().toISOString()), 5);`;

test("a checkpoint carries whole task directories and records to an empty second host, which continues without the source", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const repo = gitRepo(1);
  const witness = tempDir("apple-pi-witness-");
  const taskDir = join(tempDir("apple-pi-outside-"), "marker");
  const external = tempDir("apple-pi-external-");
  writeFileSync(join(external, "big.txt"), "EXTERNAL-CANARY-91");
  let host: Awaited<ReturnType<typeof startHost>>;
  let linkEntry = "";

  const { faux, requests } = scriptedProvider({
    Mira: [
      call("task_create", { title: "Find the marker bug", path: taskDir }),
      call("bash", {
        command: [
          `cd ${taskDir} && mkdir -p sub && echo repro-bytes > repro.txt && echo notes > sub/notes.md`,
          `ln -s repro.txt latest && ln -s ${external} external && ln -s ${taskDir}/gone dangling`,
          `cat > watch.mjs <<'EOF'\n${WATCHER}\nEOF`,
          `(node watch.mjs > /dev/null 2>&1 & echo $! > watcher.pid)`,
        ].join("\n"),
      }),
      call("task_join", { task: 1 }),
      call("spawn", { name: "Sol", message: "Join task 1." }),
      call("send", { task: 1, message: "Can you confirm the repro?", request: "Sol" }),
      call("link", { from: "task:1", relation: "reproduces", to: `file:${taskDir}/repro.txt@sha256:abcd` }),
      call("monitor", { command: "sleep 60" }),
      call("bash", { command: `echo $$ > ${witness}/job.pid; echo run >> ${witness}/runs.txt; sleep 30` }),
      say("Restored and continuing."),
    ],
    Sol: [
      call("task_join", { task: 1 }),
      async (messages) => {
        // Keep Sol's run-ending note pending, not delivered in one of Mira's earlier inferences.
        await until(() => existsSync(join(witness, "job.pid")), "Mira to be busy before Sol finishes");
        return say("Joined.")(messages);
      },
      say("Looking at it."),
    ],
    Probe: [say("probe before")],
    Probe2: [say("probe after")],
  });
  host = await startHost(stateDir, repo.dir, faux);

  await send(host, "Mira", "Begin.");
  await until(() => existsSync(join(witness, "job.pid")), "Mira's long job");
  // Mira's request reaches Sol in whichever inference follows its arrival, so Sol settles after two or three.
  const solSawRequest = () => requests.Sol?.at(-1)?.some((m) => textOf(m).includes("Can you confirm the repro?"));
  await until(
    () => solSawRequest() && host.state().trajectories.find((t) => t.name === "Sol")?.state === "idle",
    "Sol to settle",
  );
  const solRequests = requests.Sol!.length;
  linkEntry = host
    .entries("Mira")
    .findLast(({ entry }) => entry.type === "message" && entry.message.role === "toolResult")!.entry.id;
  await host.call(null, "fork", { name: "Probe", from: "Mira", entry: linkEntry, message: "compare" });
  await until(
    () => requests.Probe?.length === 1 && host.state().trajectories.find((t) => t.name === "Probe")?.state === "idle",
    "Probe",
  );
  await send(host, "Mira", "queued while busy");
  assert.equal(
    host.state().trajectories.find((t) => t.name === "Mira")?.pending,
    2,
    "the message and the fact that Sol ended its run without answering",
  );
  const beats = (file: string) => {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      return (db.prepare("SELECT count(*) AS n FROM beats").get() as { n: number }).n;
    } finally {
      db.close();
    }
  };
  await until(
    () => existsSync(join(taskDir, "heartbeat.db")) && beats(join(taskDir, "heartbeat.db")) > 20,
    "the watcher to write",
  );

  const checkpointDir = join(tempDir("apple-pi-checkpoint-"), "cut");
  const result = await host.checkpoint(checkpointDir);
  assert.deepEqual(
    result.dependencies
      .map((d) => [d.task, d.path, d.target, d.reason])
      .sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)),
    [
      [1, "dangling", join(taskDir, "gone"), "missing"],
      [1, "external", external, "outside the checkpoint"],
    ],
  );
  assert.equal(
    spawnSync("grep", ["-r", "EXTERNAL-CANARY", checkpointDir]).status,
    1,
    "no byte of the external target is copied",
  );

  const watcherPid = pid(join(taskDir, "watcher.pid"));
  const jobPid = pid(join(witness, "job.pid"));
  const inferencesBeforeStop = Object.values(requests).flat().length;
  await host.stop();
  await until(() => !alive(watcherPid) && !alive(jobPid), "owned processes to stop", 3000);
  assert.equal(Object.values(requests).flat().length, inferencesBeforeStop, "shutdown wakes no agent");
  for (const dir of [stateDir, repo.dir, join(taskDir, ".."), external]) rmSync(dir, { recursive: true });

  const destState = join(tempDir("apple-pi-dest-"), "state");
  const destRepo = gitRepo(2);
  const restored = restoreCheckpoint(checkpointDir, destState, destRepo.dir);
  const destTask = join(destState, "tasks", "1");
  assert.deepEqual(restored.tasks, [{ id: 1, source: taskDir, dir: destTask }]);
  assert.deepEqual(
    restored.dependencies
      .map((d) => [d.path, d.resolves_here])
      .sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)),
    [
      ["dangling", false],
      ["external", false],
    ],
  );

  // Ordinary files arrive, links stay links, a live SQLite file is a consistent snapshot, and no watcher runs.
  assert.equal(readFileSync(join(destTask, "repro.txt"), "utf8"), "repro-bytes\n");
  assert.equal(readFileSync(join(destTask, "sub", "notes.md"), "utf8"), "notes\n");
  assert.equal(readlinkSync(join(destTask, "latest")), "repro.txt");
  assert.equal(readFileSync(join(destTask, "latest"), "utf8"), "repro-bytes\n");
  assert.ok(lstatSync(join(destTask, "external")).isSymbolicLink());
  assert.equal(readlinkSync(join(destTask, "external")), external);
  assert.ok(!existsSync(join(destTask, "heartbeat.db-wal")));
  const snapshot = new DatabaseSync(join(destTask, "heartbeat.db"), { readOnly: true });
  assert.deepEqual(json(snapshot.prepare("PRAGMA integrity_check").all()), [{ integrity_check: "ok" }]);
  snapshot.close();
  const snapshotBeats = beats(join(destTask, "heartbeat.db"));
  assert.ok(snapshotBeats > 20);

  host = await startHost(destState, destRepo.dir, faux);
  assert.deepEqual(
    host.state().trajectories.map((t) => [t.name, t.state, t.pending]),
    [
      ["Mira", "idle", 2],
      ["Sol", "idle", 0],
      ["Probe", "idle", 0],
    ],
  );
  for (const name of ["Mira", "Sol", "Probe"]) {
    const dir = join(destState, "trajectories", host.store.trajectory(name)!.id);
    assert.ok(existsSync(join(dir, "context.json")), name);
    assert.ok(!existsSync(join(dir, "transcript.jsonl")), name);
  }

  // Records travel: task directory, participation and focus, outstanding attention, links, the pending message.
  assert.deepEqual(rows(destState, "SELECT id, dir, status FROM tasks"), [[1, destTask, "draft"]]);
  assert.deepEqual(
    rows(
      destState,
      "SELECT t.name FROM participation p JOIN trajectories t ON t.id = p.trajectory_id WHERE p.left_at IS NULL ORDER BY t.name",
    ),
    [["Mira"], ["Sol"]],
  );
  assert.deepEqual(
    rows(
      destState,
      "SELECT t.name, f.task_id FROM focus f JOIN trajectories t ON t.id = f.trajectory_id WHERE f.ended_at IS NULL ORDER BY t.name",
    ),
    [
      ["Mira", 1],
      ["Sol", 1],
    ],
  );
  assert.deepEqual(
    rows(
      destState,
      "SELECT m.body, r.name FROM messages m JOIN trajectories r ON r.id = m.responder_id WHERE NOT EXISTS (SELECT 1 FROM messages d WHERE d.answers = m.id)",
    ),
    [["Can you confirm the repro?", "Sol"]],
  );
  assert.deepEqual(rows(destState, "SELECT from_ref, relation, to_ref FROM links"), [
    ["task:1", "reproduces", `file:${taskDir}/repro.txt@sha256:abcd`],
  ]);
  assert.deepEqual(
    rows(
      destState,
      "SELECT m.kind, m.body FROM deliveries d JOIN messages m ON m.id = d.message_id WHERE d.entry_id IS NULL AND d.wake = 1 ORDER BY m.id",
    ).map(([kind, body]) => [kind, body.split(".")[0]]),
    [
      ["note", "Sol ended its run and sent you nothing since you woke it"],
      ["message", "queued while busy"],
    ],
  );
  assert.deepEqual(
    rows(destState, "SELECT count(DISTINCT call_id) FROM tool_calls WHERE result LIKE '%Joined task 1%'"),
    [[2]],
    "restored history answers SQL",
  );
  assert.deepEqual(
    rows(
      destState,
      `SELECT DISTINCT t.name FROM entries e JOIN trajectories t ON t.id = e.trajectory_id
      WHERE e.entry LIKE '%Can you confirm the repro%' ORDER BY t.name`,
    ),
    [["Mira"], ["Sol"]],
    "only Mira and Sol own entries about the request",
  );
  assert.match(JSON.stringify(host.entries("Probe")), /Can you confirm the repro/, "Probe inherits the request");

  // The first destination inference sees the host change before the pending message; nothing reruns.
  await send(host, "Mira", "after restore");
  await settled(host);
  const first = requests.Mira!.at(-1)!;
  const tail = first.slice(first.findIndex((m) => m.role === "toolResult" && textOf(m).startsWith("Interrupted")));
  assert.equal(
    textOf(tail[0]),
    "Interrupted: this call did not finish on the host that ran it. Its outcome is unknown; it was not run again.",
  );
  const fact = textOf(tail.find((m) => textOf(m).startsWith("Host: Host change")));
  assert.ok(fact.includes(stateDir) && fact.includes(destState), "source and destination state directories");
  assert.match(
    fact,
    new RegExp(`Working directory: ${destRepo.dir} \\(verified to exist\\); at the checkpoint it was ${repo.dir}`),
  );
  assert.match(
    fact,
    new RegExp(`Repository revision: ${repo.head} at the checkpoint, ${destRepo.head} here \\(different\\)`),
  );
  assert.match(fact, new RegExp(`Task directories: task 1 at ${destTask} \\(\\d+ entries\\), was ${taskDir}\\.`));
  assert.ok(
    fact.includes(`task 1 external -> ${external} (outside the checkpoint at the checkpoint; does not resolve here)`),
  );
  assert.match(
    fact,
    /\nInterrupted or unknown prior work: command \d+ "sleep 60" \(monitor\) was running; not restored\.$/,
  );
  assert.deepEqual(
    tail
      .filter((m) => m.role === "user" || (m as any).role === "custom")
      .map(textOf)
      .slice(-3),
    ["queued while busy", fact, "after restore"],
  );
  assert.deepEqual(lines(join(witness, "runs.txt")), ["run"], "the interrupted command was not rerun");
  const miraIds = host.entries("Mira").map(({ entry }) => entry.id);
  assert.equal(new Set(miraIds).size, miraIds.length, "no head advanced twice");
  assert.equal(
    host.entries("Mira").filter(({ entry }) => JSON.stringify(entry).includes("queued while busy")).length,
    1,
    "the pending message is delivered once",
  );
  assert.equal(beats(join(destTask, "heartbeat.db")), snapshotBeats, "the watcher was not restored");
  assert.equal(requests.Sol!.length, solRequests, "Sol was not woken");

  // A historic fork cut on the destination has the same stack as the one cut on the source.
  await host.call(null, "fork", { name: "Probe2", from: "Mira", entry: linkEntry, message: "compare" });
  await settled(host);
  const cut = requests.Probe![0]!.findIndex((m) => (m as any).sections?.preamble?.startsWith("You are Probe,"));
  assert.ok(cut > 0);
  assert.deepEqual(json(requests.Probe2![0]!.slice(0, cut - 1)), json(requests.Probe![0]!.slice(0, cut - 1)));
  for (const name of ["Probe", "Probe2"]) {
    const fork = `Host: You are ${name}, forked from Mira at entry ${linkEntry}. The history before this note is Mira's through that entry; Mira continues independently. Your working directory and its files are shared with Mira, as they are now, not as of that entry.`;
    assert.equal(textOf(requests[name]![0]![cut - 1]), fork, "each fork's first request states what it is");
  }
  await host.stop();
});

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

test("a checkpoint waits for a task's SQLite writer to commit and snapshots the committed state", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux } = scriptedProvider({});
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  await host.call(null, "task_create", { title: "Keep a journal-mode database" });
  const [task] = host.state().tasks;
  assert.ok(task);
  // Only this event loop can release the lock. While the copier waits, commit a
  // new task on the host: neither its row nor a spurious directory may leak into the cut.
  const writer = new DatabaseSync(join(task.dir, "journal.db"));
  writer.exec("CREATE TABLE rows (n INTEGER); BEGIN EXCLUSIVE; INSERT INTO rows VALUES (1);");
  const checkpointDir = join(tempDir("apple-pi-checkpoint-"), "cut");
  try {
    const pending = host.checkpoint(checkpointDir);
    await until(() => existsSync(join(checkpointDir, "tasks", String(task.id))), "task capture after the database cut");
    assert.equal(existsSync(join(checkpointDir, "workspace.db")), false);
    await assert.rejects(host.checkpoint(checkpointDir), /already in progress/);
    await host.call(null, "task_create", { title: "After the cut" });
    writer.exec("COMMIT");
    const { id } = await pending;
    assert.deepEqual(rows(stateDir, "SELECT id FROM tasks ORDER BY id"), [[1], [2]]);
    assert.deepEqual(rows(checkpointDir, "SELECT id FROM tasks"), [[1]]);
    assert.equal(existsSync(join(checkpointDir, "tasks", "2")), false);
    assert.deepEqual(rows(checkpointDir, "SELECT id FROM checkpoints"), [[id]]);
    assert.deepEqual(rows(stateDir, "SELECT * FROM checkpoints"), rows(checkpointDir, "SELECT * FROM checkpoints"));
    const snapshot = new DatabaseSync(join(checkpointDir, "tasks", String(task.id), "journal.db"), { readOnly: true });
    try {
      assert.deepEqual(json(snapshot.prepare("SELECT n FROM rows").all()), [{ n: 1 }]);
    } finally {
      snapshot.close();
    }
  } finally {
    writer.close();
    await host.stop();
  }
});

test("a human Stop's hold survives a host restart and a checkpoint restore; the host-change fact says the working tree had uncommitted changes", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const repo = gitRepo(1);
  writeFileSync(join(repo.dir, "draft.txt"), "not committed");
  const { faux, requests } = scriptedProvider({ Mira: [say("ok")] });
  const held = () => host.state().trajectories.map((t) => [t.name, t.held]);
  let host = await startHost(stateDir, repo.dir, faux);
  try {
    await host.stopTrajectory("Mira");
    await host.stop();
    host = await startHost(stateDir, repo.dir, faux);
    assert.deepEqual(held(), [["Mira", true]], "after a restart");
    const checkpointDir = join(tempDir("apple-pi-checkpoint-"), "cut");
    await host.checkpoint(checkpointDir);
    await host.stop();
    const destState = join(tempDir("apple-pi-dest-"), "state");
    restoreCheckpoint(checkpointDir, destState, repo.dir);
    host = await startHost(destState, repo.dir, faux);
    assert.deepEqual(held(), [["Mira", true]], "after a restore");
    const [fact] = rows(destState, "SELECT body FROM messages WHERE kind = 'interruption'")[0]!;
    assert.ok(
      fact.includes(
        `Repository revision: ${repo.head} with uncommitted changes at the checkpoint, ${repo.head} with uncommitted changes here (same commit; uncommitted changes are not in the checkpoint, so working files can differ).`,
      ),
      fact,
    );
    await send(host, "Mira", "Go on.");
    await settled(host);
    assert.deepEqual(held(), [["Mira", false]]);
    assert.equal(requests.Mira!.length, 1);
  } finally {
    await host.stop();
  }
});

test("multi-base restore preserves absolute directories, reports missing locations and does not copy ownership", async () => {
  const state = tempDir("apple-pi-source-");
  const a = tempDir("apple-pi-base-a-");
  const b = tempDir("apple-pi-base-b-");
  const external = tempDir("apple-pi-external-");
  const launch = tempDir("apple-pi-unrelated-");
  const { faux, requests } = scriptedProvider({ Mira: [call("bash", { command: "touch here" }), say("Done")] });
  const original = await startHost(state, a, faux);
  const sourceId = installationId(state);
  await original.call(null, "spawn", { name: "Other", cwd: b, message: "" });
  await original.call(null, "task_create", { title: "External", workspace: external });
  await original.call(null, "spawn", { name: "External", task: 1, namespace: true, message: "" });
  const cut = tempDir("apple-pi-cut-");
  await original.checkpoint(cut);
  assert.equal(existsSync(join(cut, "installation.json")), false);
  const snapshot = readFileSync(join(cut, "workspace.db"));
  rmSync(b, { recursive: true });
  renameSync(external, join(launch, "prior"));
  mkdirSync(external);
  const dest = tempDir("apple-pi-dest-");
  const restoredId = installationId(dest);
  assert.notEqual(restoredId, sourceId);
  assert.throws(() => restoreCheckpoint(cut, dest, launch), /empty state directory/);
  const result = restoreCheckpoint(cut, dest, launch, { underProfileLock: true });
  assert.deepEqual(
    result.bases.map(({ name, source, target, mode, error }) => [name, source, target, mode, Boolean(error)]),
    [
      ["Mira", a, a, "preserved", false],
      ["Other", b, b, "preserved", true],
      ["External", external, external, "preserved", true],
    ],
  );
  assert.deepEqual(readFileSync(join(cut, "workspace.db")), snapshot);
  const restored = await startHost(dest, launch, faux);
  assert.equal(installationId(state), sourceId);
  assert.equal(installationId(dest), restoredId);
  assert.equal(requests.Mira, undefined);
  assert.match(restored.state().trajectories.find((t) => t.name === "Other")!.directoryError!, /unavailable/);
  assert.match(restored.state().trajectories.find((t) => t.name === "External")!.directoryError!, /replaced/);
  assert.equal(existsSync(b), false);
  await send(restored, "Mira", "Go");
  await settled(restored);
  assert.ok(existsSync(join(a, "here")));
  assert.equal(existsSync(join(launch, "here")), false);
  const fact = requests.Mira![0]!.map(textOf).find((text) => text.startsWith("Host: Host change"))!;
  assert.ok(fact.includes(`Working directory: ${a} (verified to exist); at the checkpoint it was ${a}.`), fact);
  assert.equal(fact.includes("Repository revision:"), false);
  assert.equal(original.entries("Mira").length, 0);
  await restored.stop();
  await original.stop();
});

test("a task cannot pull the profile into a portable checkpoint", async () => {
  const parent = tempDir("apple-pi-task-");
  const state = join(parent, "profile");
  const host = await startHost(state, parent, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Parent", path: parent });
  const cut = tempDir("apple-pi-cut-");
  await assert.rejects(host.checkpoint(cut), /includes the host state directory/);
  assert.equal(existsSync(join(cut, "tasks")), false);
  assert.equal(existsSync(join(cut, "workspace.db")), false);
  assert.deepEqual(rows(state, "SELECT * FROM checkpoints"), []);
  await host.stop();
});

test("shutdown aborts an in-flight checkpoint without publishing the incomplete cut", async () => {
  const state = tempDir("apple-pi-state-");
  const host = await startHost(state, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Blocked capture" });
  const task = host.state().tasks[0]!;
  const writer = new DatabaseSync(join(task.dir, "blocked.db"));
  const cut = tempDir("apple-pi-checkpoint-");
  try {
    writer.exec("CREATE TABLE t (n INTEGER); BEGIN EXCLUSIVE;");
    const aborted = assert.rejects(host.checkpoint(cut), /abort/i);
    await until(() => existsSync(join(cut, "tasks", String(task.id))), "copy to reach the locked task");
    await Promise.all([host.stop(), aborted]);
    assert.equal(existsSync(join(cut, "workspace.db")), false);
    assert.deepEqual(rows(state, "SELECT * FROM checkpoints"), []);
  } finally {
    writer.close();
    await host.stop();
  }
});
