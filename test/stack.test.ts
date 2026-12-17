import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fauxAssistantMessage, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { restoreCheckpoint } from "../src/checkpoint.ts";
import {
  call,
  contextPath,
  omitReadings,
  rows,
  say,
  scriptedProvider,
  send,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
  type Step,
} from "./harness.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const json = (value: unknown) => JSON.parse(JSON.stringify(value));
const bash = (command: (context: string) => string) =>
  call("bash", (messages) => ({ command: command(contextPath(messages)) }));
const sqlRows = (message: Message | undefined) => JSON.parse(textOf(message)).rows as unknown[][];
const lines = (file: string) => readFileSync(file, "utf8").trim().split("\n");

test("the working stack is edited through context.json, history stays, forks cut exact stacks, and a checkpoint continues on a fresh host", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const witness = tempDir("apple-pi-witness-");
  const editScript = (name: string, body: string) =>
    writeFileSync(
      join(work, name),
      `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8"));\n${body}\nfs.writeFileSync(f, JSON.stringify(out));`,
    );
  editScript(
    "trim.cjs",
    `const out = [s[0], { ...s[1], content: [{ type: "text", text: "Begin." }, { type: "image", data: "${PNG}", mimeType: "image/png" }] }];`,
  );
  editScript("poison.cjs", `const out = [...s, { role: "user", content: "POISON-" + "MARK", timestamp: 1 }];`);
  editScript("background.cjs", `const out = [...s, { role: "user", content: "BACKGROUND-NOTE", timestamp: 1 }];`);
  writeFileSync(
    join(work, "big.cjs"),
    `require("fs").writeFileSync(process.argv[2], JSON.stringify([{ role: "system", content: "x".repeat(600000), timestamp: 1 }]));`,
  );

  let host: Awaited<ReturnType<typeof startHost>>;
  const entryOf = (name: string, match: (entry: any) => boolean) =>
    host.entries(name).find(({ entry }) => match(entry))!;
  const scripts: Record<string, Step[]> = {
    Mira: [
      bash(() => "echo ORIGINAL-NOISE-7f3; seq 1 20"),
      bash(
        (ctx) =>
          `echo edit >> ${witness}/edit-runs.txt; touch ${work}/editing; until [ -f ${work}/mail-sent ]; do sleep 0.05; done; node ${work}/trim.cjs ${ctx}`,
      ),
      call("introspect", () => ({
        query: `SELECT (SELECT count(*) FROM tool_calls c WHERE c.trajectory_id = t.id AND c.result LIKE '%ORIGINAL-NOISE%') AS original,
                       (SELECT max(m.inference_id) FROM inference_messages m WHERE m.trajectory_id = t.id AND m.message LIKE '%ORIGINAL-NOISE%') AS dispatched
                FROM trajectories t WHERE t.name = 'Mira'`,
      })),
      call("introspect", () => ({
        query: "SELECT type, name FROM sqlite_schema WHERE type IN ('table', 'view') ORDER BY name",
      })),
      call("introspect", () => ({ query: "PRAGMA table_info(entries)" })),
      bash((ctx) => `echo '[{broken' > ${ctx}`),
      bash((ctx) => `node ${work}/big.cjs ${ctx}`),
      bash((ctx) => `node ${work}/poison.cjs ${ctx}`),
      (messages) =>
        JSON.stringify(messages).includes("POISON-MARK")
          ? fauxAssistantMessage("", {
              stopReason: "error",
              errorMessage: "invalid_request_error: unsupported message",
            })
          : fauxAssistantMessage("the provider accepted the poisoned stack"),
      bash(
        (ctx) =>
          `(until [ -f ${work}/go ]; do sleep 0.05; done; node ${work}/background.cjs ${ctx}; touch ${work}/background-done) > /dev/null 2>&1 & echo started`,
      ),
      say("waiting"),
      () => {
        const before = entryOf("Mira", (entry) =>
          entry.message?.content?.some?.((block: any) => block.arguments?.command?.includes("trim.cjs")),
        );
        const after = entryOf("Mira", (entry) => entry.type === "custom_message" && entry.customType === "peer");
        return fauxAssistantMessage([
          fauxToolCall("fork", { name: "Before", from: "Mira", entry: before.entry.id, message: "brief before" }),
          fauxToolCall("fork", { name: "After", from: "Mira", entry: after.entry.id, message: "brief after" }),
        ]);
      },
      say("forked"),
      bash(() => `echo run >> ${witness}/runs.txt; sleep 30`),
      say("restored"),
    ],
    Sol: [call("send", () => ({ to: ["Mira"], wake: true, message: "peer news" })), say("sent"), say("Mira read it.")],
    Before: [call("send", { to: ["Mira"], quiet: true, message: "before done" }), say("before done")],
    After: [call("send", { to: ["Mira"], quiet: true, message: "after done" }), say("after done"), say("woken")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  host = await startHost(stateDir, work, faux);
  const mira = () => requests.Mira ?? [];

  // An edit lands while a peer message arrives.
  await send(host, "Mira", "Begin.");
  await until(() => existsSync(join(work, "editing")), "Mira's edit to start");
  await host.call(null, "spawn", { name: "Sol", message: "Tell Mira the peer news." });
  await until(
    () => host.state().trajectories.find((t) => t.name === "Mira")?.pending === 1,
    "the peer message to wait for Mira",
  );
  writeFileSync(join(work, "mail-sent"), "");
  await until(() => mira().length === 11, "Mira's first phase");
  await settled(host);

  const req = mira();
  assert.match(JSON.stringify(req[1]!), /ORIGINAL-NOISE/);
  assert.doesNotMatch(
    JSON.stringify(req[2]!),
    /ORIGINAL-NOISE/,
    "the trimmed tool result is gone from the next request",
  );
  assert.deepEqual(req[2]![0], req[1]![0], "the system message is kept");
  assert.deepEqual(
    (req[2]![1]!.content as any[])[1],
    { type: "image", data: PNG, mimeType: "image/png" },
    "an image survives the edit",
  );
  assert.equal(req[2]!.length, 6, "edited stack, then the edit call, its result, the mail and the adoption fact");
  assert.equal((req[2]![2] as any).content[0].arguments.command.includes("trim.cjs"), true);
  assert.equal(req[2]![3]!.role, "toolResult");
  assert.match(textOf(req[2]![4]), /^From: Sol · message \d+\n\npeer news$/);
  assert.match(textOf(req[2]![5]), /^Host: Adopted the context\.json edit made during bash call/);

  const [original, dispatched] = sqlRows(req[3]!.at(-1))[0]!;
  assert.equal(original, 1, "the original tool result is still in SQL");
  const schema = sqlRows(req[4]!.at(-1)).map(([type, name]) => `${type}:${name}`);
  for (const object of [
    "table:entries",
    "table:stack_versions",
    "table:inferences",
    "view:transcript",
    "view:tool_calls",
    "view:stack_messages",
    "view:inference_messages",
  ])
    assert.ok(schema.includes(object), object);
  assert.ok(
    sqlRows(req[5]!.at(-1)).some((row) => row[1] === "stack_version_id"),
    "PRAGMA table_info shows the stack reference",
  );

  // An invalid and an oversized candidate are rejected; the known-good stack continues with the new events.
  assert.deepEqual(req[6]!.slice(0, req[5]!.length), req[5]!);
  assert.equal(req[6]!.length, req[5]!.length + 3);
  assert.match(textOf(req[6]!.at(-1)), /^Host: Rejected the context\.json edit made during bash call .*not valid JSON/);
  assert.deepEqual(req[7]!.slice(0, req[6]!.length), req[6]!);
  assert.equal(req[7]!.length, req[6]!.length + 3);
  assert.match(textOf(req[7]!.at(-1)), /^Host: Rejected .*over the model's context window/);

  // A candidate the provider rejects is rolled back without losing the events after it.
  assert.deepEqual(req[8]!.slice(0, req[7]!.length), req[7]!);
  assert.equal(textOf(req[8]![req[7]!.length]), "POISON-MARK");
  assert.doesNotMatch(JSON.stringify(req[9]!), /POISON-MARK/);
  assert.deepEqual(req[9]!.slice(0, req[7]!.length), req[7]!, "known-good stack");
  const tail = req[9]!.slice(req[7]!.length);
  assert.deepEqual(
    tail.map((m) => m.role),
    ["assistant", "toolResult", "user", "assistant", "user"],
  );
  assert.match(textOf(tail[2]!), /^Host: Adopted/);
  assert.equal((tail[3]! as any).stopReason, "error");
  assert.match(textOf(tail[4]!), /^Host: The provider rejected stack version \d+ .*rolled back to known-good version/);

  // A background edit made while Mira was idle is adopted before the next inference.
  writeFileSync(join(work, "go"), "");
  await until(() => existsSync(join(work, "background-done")), "the background edit");
  await send(host, "Mira", "continue");
  await until(() => mira().length === 13, "Mira's forks");
  await until(() => requests.Before?.length === 2 && requests.After?.length === 2, "both forks' runs");
  await settled(host);
  const next = mira()[11]!;
  assert.deepEqual(next.slice(0, req[10]!.length), req[10]!);
  assert.deepEqual(next.slice(req[10]!.length).map(textOf).slice(0, 3), ["BACKGROUND-NOTE", "waiting", "continue"]);
  assert.match(textOf(next.at(-1)), /^Host: Adopted the context\.json edit found before an inference/);

  // Each fork's first request starts with exactly the historic stack of its cut.
  const editCall = req[2]![2];
  const before = requests.Before![0]!;
  assert.deepEqual(
    before.slice(0, req[1]!.length + 1),
    [...req[1]!, editCall],
    "cut at the edit call: the stack before the edit, call pending",
  );
  const editCallId = (editCall as any).content[0].id;
  const cutResult = before[req[1]!.length + 1]!;
  assert.equal(
    cutResult.role === "toolResult" ? cutResult.toolCallId : undefined,
    editCallId,
    "the pending call is answered in the fork",
  );
  assert.match(
    textOf(cutResult),
    /^No result in this fork: Before was forked from Mira at this call, before its result\. It was not run here/,
  );
  assert.match(
    textOf(before[req[1]!.length + 2]!),
    /^Host: You are Before, forked from Mira at entry \S+\. The history before this note is Mira's through that entry; Mira continues independently\. Your working directory and its files are shared with Mira, as they are now, not as of that entry\.$/,
  );
  assert.match((before[req[1]!.length + 3]! as any).sections.preamble, /^You are Before,/);
  assert.match(textOf(before.at(-1)), /^From: Mira · message \d+\n\nbrief before$/);
  assert.deepEqual(lines(join(witness, "edit-runs.txt")), ["edit"], "the edit command was not replayed");
  const after = requests.After![0]!;
  assert.deepEqual(after.slice(0, 5), req[2]!.slice(0, 5), "cut at the mail: the edited stack with its tail");
  assert.match(textOf(after[5]!), /^Host: You are After, forked from Mira/);
  assert.match(textOf(after.at(-1)), /^From: Mira · message \d+\n\nbrief after$/);
  assert.deepEqual(
    rows(
      stateDir,
      "SELECT count(*) FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.name = 'After' AND e.entry LIKE '%ORIGINAL-NOISE%'",
    ),
    [[0]],
    "a fork does not duplicate its ancestry",
  );
  assert.ok(!existsSync(join(host.agentsRoot, host.store.trajectory("After")!.id, "transcript.jsonl")));
  assert.match(JSON.stringify(host.entries("After")), /ORIGINAL-NOISE/, "a fork's transcript includes its ancestry");
  const miraEntries = host.entries("Mira");
  const cutSeq = miraEntries.findIndex(({ entry }) => entry.type === "custom_message" && entry.customType === "peer");
  assert.deepEqual(host.entries("After").slice(0, cutSeq + 1), miraEntries.slice(0, cutSeq + 1));
  assert.ok(
    !host
      .entries("After")
      .slice(cutSeq + 1)
      .some(({ entry }) => miraEntries.some((m) => m.entry.id === entry.id)),
    "the fork has its own head",
  );

  // A settled fork stays idle and addressable until a deliberate wake: the wake is its second inference.
  assert.equal(requests.After!.length, 2);
  assert.equal(host.state().trajectories.find((t) => t.name === "After")?.state, "idle");
  await send(host, "After", "wake");
  await settled(host);
  assert.equal(requests.After!.length, 3);

  // History stays in the database; a legacy transcript file is left alone.
  const transcriptPath = join(stateDir, "trajectories", host.store.trajectory("Mira")!.id, "transcript.jsonl");
  assert.match(JSON.stringify(host.entries("Mira")), /ORIGINAL-NOISE-7f3/);
  assert.ok(!existsSync(transcriptPath));
  writeFileSync(transcriptPath, "{}");

  // Checkpoint while a bash call runs and a message waits, stop the source and remove it.
  await send(host, "Mira", "Run the long job.");
  await until(() => existsSync(join(witness, "runs.txt")), "the long job");
  await send(host, "Mira", "queued while busy");
  assert.equal(host.state().trajectories.find((t) => t.name === "Mira")?.pending, 1);
  const checkpointDir = join(tempDir("apple-pi-checkpoint-"), "cut");
  await host.checkpoint(checkpointDir);
  const longJob = mira().at(-1)!;
  const running = host.entries("Mira").at(-1)!.entry as any;
  assert.equal(running.message.content[0].name, "bash");
  await host.stop();
  assert.equal(readFileSync(transcriptPath, "utf8"), "{}");
  renameSync(stateDir, `${stateDir}-gone`);
  rmSync(`${stateDir}-gone`, { recursive: true });
  rmSync(work, { recursive: true });

  const destState = join(tempDir("apple-pi-dest-"), "state");
  const destWork = tempDir("apple-pi-dest-work-");
  restoreCheckpoint(checkpointDir, destState, destWork);
  host = await startHost(destState, destWork, faux);
  assert.deepEqual(
    host.state().trajectories.map((t) => [t.name, t.state, t.pending]),
    [
      ["Mira", "idle", 1],
      ["Sol", "idle", 0],
      ["Before", "idle", 0],
      ["After", "idle", 0],
    ],
  );
  const restoredDir = join(destState, "trajectories", host.store.trajectory("Mira")!.id);
  assert.ok(existsSync(join(restoredDir, "context.json")));
  assert.ok(!existsSync(join(restoredDir, "transcript.jsonl")));
  assert.match(JSON.stringify(host.entries("Mira")), /ORIGINAL-NOISE-7f3/);

  await send(host, "Mira", "after restore");
  await settled(host);
  const restored = mira().at(-1)!;
  const expected = json([...longJob, running.message]);
  assert.deepEqual(
    json(restored.slice(0, expected.length)),
    expected,
    "the restored request continues what the source would have sent",
  );
  const added = restored.slice(expected.length) as any[];
  assert.equal(added[0].role, "toolResult");
  assert.equal(added[0].toolCallId, running.message.content[0].id);
  assert.match(textOf(added[0]), /Interrupted.*not run again/);
  const hostChange = added.map(textOf).find((text) => text.startsWith("Host: Host change"))!;
  assert.ok(hostChange.includes(stateDir) && hostChange.includes(destState), "source and destination");
  assert.match(hostChange, new RegExp(`Working directory: ${destWork} \\(verified to exist\\)`));
  assert.doesNotMatch(hostChange, /Interrupted or unknown prior work/, "the call's own result reports it");
  assert.ok(
    added.some((m) => m.role === "system" && m.sections?.preamble?.includes(destState)),
    "the prompt announces the destination paths",
  );
  assert.deepEqual(
    added
      .filter((m) => m.role !== "system")
      .slice(-3)
      .map(textOf),
    ["queued while busy", hostChange, "after restore"],
  );
  assert.deepEqual(lines(join(witness, "runs.txt")), ["run"], "the interrupted command was not rerun");
  assert.equal(
    host.entries("Mira").filter(({ entry }) => entry.id === running.id).length,
    1,
    "the head was not advanced twice",
  );

  // Every Mira inference's stack, rebuilt from the records, is exactly what the provider received, the first trimmed stack included.
  const rebuilt = host.store.inferences("Mira").map((inference) => host.dispatched(inference.id)!);
  assert.deepEqual(json(rebuilt.map((r) => omitReadings(r.stack))), json(mira()));
  assert.ok(rebuilt.every((r) => r.sha256 === r.recorded));
  assert.deepEqual(json(omitReadings(host.dispatched(Number(dispatched))!.stack)), json(req[1]!));
  await host.stop();
});

test("a rate-limited request after an edit is retried with the edited stack instead of rolling the edit back", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(
    join(work, "trim.cjs"),
    `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8"));\nfs.writeFileSync(f, JSON.stringify([s[0], { role: "user", content: "TRIMMED", timestamp: 1 }]));`,
  );
  const { faux, requests } = scriptedProvider({
    Mira: [
      bash((ctx) => `node ${work}/trim.cjs ${ctx}`),
      () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 Too Many Requests" }),
      say("done"),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  await send(host, "Mira", "Begin.");
  await until(() => requests.Mira?.length === 3, "Pi's retry", 15000);
  await settled(host);
  assert.equal(textOf(requests.Mira![2]![1]), "TRIMMED", "the retry sends the edited stack");
  const db = new DatabaseSync(join(stateDir, "workspace.db"), { readOnly: true });
  assert.deepEqual(
    db
      .prepare("SELECT origin FROM stack_versions ORDER BY id")
      .all()
      .map((row: any) => row.origin),
    ["start", "edit"],
  );
  db.close();
  await host.stop();
});

test("a link or directory put at context.json, model.json or their directory is replaced, never written through, and the edit is rejected", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const canary = join(work, "canary.txt");
  writeFileSync(canary, "the human's file");
  const elsewhere = tempDir("apple-pi-elsewhere-");
  const db = join(stateDir, "workspace.db");
  const { faux, requests } = scriptedProvider({
    Mira: [
      bash(
        (context) =>
          `ln -sf ${db} ${context}; cd ${join(context, "..")}; ln -sf ${canary} transcript.jsonl; ln -sf ${canary} model.json`,
      ),
      bash(
        (context) =>
          `cd ${join(context, "..")}; mv transcript.jsonl ${work}/legacy-link; rm context.json model.json; mkdir -p context.json/a transcript.jsonl/a model.json/a`,
      ),
      bash(
        (context) =>
          `mv ${join(context, "..", "transcript.jsonl")} ${work}/legacy-dir; rm -r ${join(context, "..")}; ln -s ${elsewhere} ${join(context, "..")}`,
      ),
      say("done"),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  try {
    await send(host, "Mira", "Link them, then make directories of them.");
    await settled(host);
    assert.equal(readlinkSync(join(work, "legacy-link")), canary, "a legacy transcript symlink is untouched");
    assert.deepEqual(readdirSync(join(work, "legacy-dir")), ["a"], "a legacy transcript directory is untouched");
    assert.equal(readFileSync(canary, "utf8"), "the human's file");
    assert.equal(readFileSync(db).subarray(0, 15).toString(), "SQLite format 3");
    assert.deepEqual(readdirSync(elsewhere), [], "nothing is written into a linked directory");
    for (const [i, reason] of ["is not a regular file", "is not a regular file", "does not exist"].entries()) {
      const facts = requests.Mira![i + 1]!.map(textOf).filter((text) => text.startsWith("Host: "));
      assert.equal(facts.length, 2 * (i + 1), "each bash call leaves two new facts");
      assert.match(
        facts.at(-2)!,
        new RegExp(`^Host: Rejected the context\\.json edit made during bash call \\S+: context\\.json ${reason}\\.`),
      );
      assert.match(
        facts.at(-1)!,
        new RegExp(`^Host: Rejected the model\\.json edit: model\\.json ${reason}\\. Nothing changed;`),
      );
    }
    const [context, model] = ["context.json", "model.json"].map((file) =>
      join(stateDir, "trajectories", host.store.trajectory("Mira")!.id, file),
    );
    assert.match(readFileSync(context!, "utf8"), /Link them/, "context.json is the stack again");
    assert.deepEqual(JSON.parse(readFileSync(model!, "utf8")), { model: "faux/faux-1", effort: null });

    // A model.json the host cannot replace fails the start of a turn: the trajectory stays idle with the reason recorded.
    rmSync(model!);
    mkdirSync(join(model!, "locked"), { recursive: true });
    writeFileSync(join(model!, "locked", "file"), "");
    chmodSync(join(model!, "locked"), 0o555);
    try {
      await send(host, "Mira", "Again.");
      const failure = await until(
        () => host.entries("Mira").find(({ entry }) => entry.type === "custom" && entry.customType === "host_error"),
        "the failed turn's reason",
      );
      assert.match(JSON.stringify(failure.entry), /ENOTEMPTY, Directory not empty: .*model\.json/);
      assert.equal(host.state().trajectories[0]!.state, "idle");
    } finally {
      chmodSync(join(model!, "locked"), 0o755);
    }
  } finally {
    await host.stop();
  }
});

test("a final provider error wakes the agent that started the failed one with the error as given, and for an overflow the stack's size and the window; the next message fails once more, again told", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const tooLong = () =>
    fauxAssistantMessage("", {
      stopReason: "error",
      errorMessage: "prompt is too long: 250000 tokens > 200000 maximum",
    });
  const refused = () =>
    fauxAssistantMessage("", { stopReason: "error", errorMessage: "invalid_request_error: unsupported block" });
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("spawn", { name: "Kit", message: "Work." }),
      say("Started."),
      say("Seen."),
      say("Seen again."),
      say("Seen a third time."),
    ],
    Kit: [tooLong, tooLong, refused],
    Rex: [refused],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const facts = () =>
    requests
      .Mira!.flatMap((request) => request.map(textOf))
      .filter((text, i, all) => text.startsWith("Host: Kit's") && all.indexOf(text) === i);
  const inferences = (name: string) =>
    host.store.inferences(name).map((inference) => [inference.id, inference.stop_reason]);
  try {
    await send(host, "Mira", "Start Kit.");
    await until(() => requests.Mira?.length === 3, "the failure to wake Mira");
    await settled(host);
    await send(host, "Kit", "Try again.");
    await until(() => requests.Mira!.length === 4, "the second failure to wake Mira");
    await settled(host);
    const first = inferences("Kit")[0]!;
    const second = inferences("Kit")[1]!;
    assert.deepEqual([first[1]!, second[1]!], ["error", "error"], "one inference per message, no retry of an overflow");
    const tokens = rows(
      stateDir,
      "SELECT context_tokens FROM inferences WHERE trajectory_id = (SELECT id FROM trajectories WHERE name = 'Kit') ORDER BY id",
    ).flat();
    assert.deepEqual(facts(), [
      `Host: Kit's inference ${first[0]!} failed at a stack of about ${tokens[0]} tokens for a context window of 128000 tokens with this provider error: prompt is too long: 250000 tokens > 200000 maximum`,
      `Host: Kit's inference ${second[0]!} failed at a stack of about ${tokens[1]} tokens for a context window of 128000 tokens with this provider error: prompt is too long: 250000 tokens > 200000 maximum`,
    ]);

    await send(host, "Kit", "Once more.");
    await until(() => requests.Mira!.length === 5, "the third failure to wake Mira");
    await settled(host);
    assert.equal(
      facts().at(-1),
      `Host: Kit's inference ${inferences("Kit")[2]![0]} failed with this provider error: invalid_request_error: unsupported block`,
    );

    await host.call(null, "spawn", { name: "Rex", message: "Work." });
    await settled(host);
    assert.deepEqual(
      rows(stateDir, "SELECT count(*) FROM messages WHERE body LIKE 'Rex''s inference%'"),
      [[0]],
      "the human started Rex and sees its failed state; no one is told",
    );
  } finally {
    await host.stop();
  }
});
