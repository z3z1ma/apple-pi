import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isRetryableAssistantError } from "@earendil-works/pi-ai";
import { restoreCheckpoint } from "../src/checkpoint.ts";
import type { Host } from "../src/host.ts";
import { rows, send, settled, startHost, tempDir, until } from "./harness.ts";

// APPLE_PI_REAL_MODEL names one or more provider/id models, comma-separated. The first runs the journeys; each
// later one takes over the same trajectory, so a stack built under one provider's format meets the next.
const models = process.env.APPLE_PI_REAL_MODEL?.split(",").filter(Boolean) ?? [];
const skip = models.length
  ? false
  : "set APPLE_PI_REAL_MODEL=provider/id[,provider/id...] to run against real providers";

const assistantTexts = (host: Host, name: string) =>
  host
    .entries(name)
    .flatMap(({ entry }: any) =>
      entry.message?.role === "assistant" ? [entry.message.content.map((c: any) => c.text ?? "").join("")] : [],
    );

test(
  "real provider: the host's requests are accepted through tools, stops, edits, forks, a restore and model changes",
  { skip, timeout: 900000 },
  async () => {
    const stateDir = tempDir("apple-pi-real-");
    const work = tempDir("apple-pi-real-work-");
    // Requests the provider refused. A rate limit or overload is not a refusal; Gemini's free-tier per-minute limit
    // says "exceeded your current quota", which Pi does not retry, so any 429 is left out as well.
    const refusals = (after: number, dir = stateDir) =>
      rows(dir, `SELECT id, error FROM inferences WHERE id > ${after} AND stop_reason = 'error'`).filter(
        ([, error]) =>
          !isRetryableAssistantError({ stopReason: "error", errorMessage: error } as any) && !/\b429\b/.test(error),
      );
    const last = (dir = stateDir) => rows(dir, "SELECT coalesce(max(id), 0) FROM inferences")[0]![0] as number;
    const edit = (name: string, body: string) =>
      writeFileSync(
        join(work, name),
        `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8"));\n${body}\nfs.writeFileSync(f, JSON.stringify(out));`,
      );
    edit(
      "trim.cjs",
      `const out = s.map((m) => m.role === "toolResult" ? { ...m, content: [{ type: "text", text: "[removed]" }] } : m);`,
    );
    edit(
      "orphan.cjs",
      `const out = [...s, { role: "toolResult", toolCallId: "call_nonexistent", toolName: "bash", content: [{ type: "text", text: "x" }], isError: false, timestamp: 1 }];`,
    );
    edit(
      "badimage.cjs",
      `const out = [...s, { role: "user", content: [{ type: "image", data: "bm90IGFuIGltYWdl", mimeType: "image/png" }], timestamp: 1 }];`,
    );
    let host = await startHost(stateDir, work, models[0]!);
    const ask = async (message: string) => {
      await send(host, "Mira", message);
      await settled(host);
    };
    const ctx = join(stateDir, "trajectories", host.store.trajectory("Mira")!.id, "context.json");

    // Tool calls, a failed command and parallel calls; readings join every request without being answered.
    await ask(
      "In one response, make two bash calls at once: `echo par-a` and `ls /nonexistent-dir; exit 3`. Then reply with both outcomes in one line.",
    );
    assert.ok(rows(stateDir, "SELECT count(*) FROM commands")[0]![0] >= 2, "both commands ran");
    await ask("Reply with exactly: ok");
    assert.doesNotMatch(assistantTexts(host, "Mira").at(-1)!, /Host readings/, "the readings are not echoed");
    assert.deepEqual(refusals(0), []);

    // A stop in the middle of a tool call, then a new message.
    await send(host, "Mira", "Run `sleep 30` with bash, then reply done.");
    await until(
      () =>
        rows(stateDir, "SELECT count(*) FROM commands WHERE command LIKE '%sleep 30%' AND state = 'running'")[0]![0],
      "the sleep",
      60000,
    );
    await host.stopTrajectory("Mira");
    await settled(host);
    let mark = last();
    await ask("I stopped that command. Reply with one word: understood");
    assert.deepEqual(refusals(mark), [], "the request after the aborted call is accepted");

    // Edits of context.json: adopted, rejected by validation, and refused by the provider then rolled back.
    for (const script of ["trim.cjs", "orphan.cjs", "badimage.cjs"])
      await ask(`Run exactly this with bash: node ${join(work, script)} ${ctx}\nThen reply with one word: next`);
    const notes = JSON.stringify(host.entries("Mira").map(({ entry }) => entry));
    assert.match(notes, /Adopted the context\.json edit/);
    assert.match(notes, /Rejected the context\.json edit[^"]*a toolResult must answer a toolCall/);
    assert.match(notes, /The provider rejected stack version \d+ .*rolled back to known-good version/);
    assert.deepEqual(
      rows(stateDir, "SELECT origin FROM stack_versions WHERE origin <> 'start' ORDER BY id").map(([origin]) => origin),
      ["edit", "edit", "rollback"],
    );
    mark = last();
    await ask("Reply with one word: recovered");
    assert.deepEqual(refusals(mark), [], "the rolled-back stack is accepted");

    // Forks at a pending call and at an ordinary entry.
    const entries = host.entries("Mira");
    const call = entries.find(({ entry }: any) => entry.message?.content?.some?.((c: any) => c.type === "toolCall"))!
      .entry.id;
    mark = last();
    await host.call(null, "fork", {
      name: "Pending",
      from: "Mira",
      entry: call,
      message: "You are a fork. In one sentence: did the tool calls you just made run in this trajectory?",
    });
    await host.call(null, "fork", {
      name: "Plain",
      from: "Mira",
      entry: entries.at(-1)!.entry.id,
      message: "You are a fork. Reply with one word: forked",
    });
    await settled(host);
    assert.deepEqual(refusals(mark), [], "both forks' first requests are accepted");
    assert.ok(assistantTexts(host, "Pending").length && assistantTexts(host, "Plain").length);

    // A checkpoint while a command runs, with a pending message, restored into an empty directory.
    await send(host, "Mira", `Run \`echo run >> ${work}/runs.txt; sleep 60\` with bash, then reply done.`);
    await until(
      () =>
        rows(stateDir, "SELECT count(*) FROM commands WHERE command LIKE '%sleep 60%' AND state = 'running'")[0]![0],
      "the long command",
      60000,
    );
    await send(host, "Mira", "Pending note: the release is on Friday.");
    const checkpoint = join(tempDir("apple-pi-real-cut-"), "cut");
    await host.checkpoint(checkpoint);
    await host.stop();
    const destState = join(tempDir("apple-pi-real-dest-"), "state");
    const destWork = tempDir("apple-pi-real-empty-");
    restoreCheckpoint(checkpoint, destState, destWork);
    host = await startHost(destState, destWork, models[0]!);
    mark = last(destState);
    await ask(
      "You were moved to another host. In one sentence each: what happened to your last command, and what was the pending note?",
    );
    assert.deepEqual(
      refusals(mark, destState),
      [],
      "the interrupted result, host-change note and pending message are accepted",
    );
    assert.ok(!existsSync(join(destWork, "runs.txt")), "the interrupted command was not rerun");

    // The same trajectory continues under each further model.
    for (const next of models.slice(1)) {
      await host.setModel("Mira", { model: next });
      mark = last(destState);
      await ask("Run `echo switched` with bash, then reply with one word: done");
      assert.deepEqual(refusals(mark, destState), [], `${next} accepts the stack`);
    }

    const [cost] = rows(destState, "SELECT sum(cost) FROM usage")[0]!;
    assert.ok(cost > 0, "real usage and cost are recorded");
    console.log(`real-provider journeys cost $${cost.toFixed(4)} (${models.join(", ")})`);
    await host.stop();
  },
);
