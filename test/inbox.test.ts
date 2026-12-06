import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fauxAssistantMessage, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { restoreCheckpoint } from "../src/checkpoint.ts";
import { alive, scriptedProvider, settled, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

type Args = Parameters<typeof fauxToolCall>[1];
const call = (name: string, args: Args): Step => () => fauxAssistantMessage(fauxToolCall(name, args));
const say = (text: string): Step => () => fauxAssistantMessage(text);
const COLLECTOR = join(import.meta.dirname, "fixtures", "inbox", "collect.mjs");

function inbox(dir: string) {
  const db = new DatabaseSync(join(dir, "inbox.db"), { readOnly: true });
  try {
    return {
      items: db.prepare("SELECT source_id, revision FROM items ORDER BY source_id").all().map((row: any) => `${row.source_id}@${row.revision}`),
      cursor: (db.prepare("SELECT line FROM cursor").get() as { line: number }).line,
      handled: (db.prepare("SELECT count(*) AS n FROM dispositions").get() as { n: number }).n,
    };
  } finally {
    db.close();
  }
}

test("an agent-authored collector commits each source event once with its cursor, rings a doorbell, and survives a crash, shutdown and checkpoint", async (t) => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const source = join(tempDir("apple-pi-feed-"), "source.jsonl");
  const taskDir = join(stateDir, "tasks", "1");
  const event = (id: string, rev = 1) => JSON.stringify({ id, rev, body: `event ${id}` }) + "\n";
  const collect = { command: `node ${taskDir}/collect.mjs ${taskDir} ${source}`, background: true, steer_lines: true };
  const drain = call("bash", { command: `node ${taskDir}/collect.mjs ${taskDir} ${source} drain` });

  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", { ...collect, command: `cp ${COLLECTOR} ${taskDir}/collect.mjs && ${collect.command}` }),
      say("Collector started."),
      drain,
      call("bash", collect),
      say("Drained and watching."),
      drain,
      say("Drained the doorbell's batch."),
      call("bash", { command: `until [ -f ${work}/go ]; do sleep 0.05; done` }),
      drain,
      say("Drained both doorbells."),
    ],
  });
  let host = await startHost(stateDir, work, faux);
  t.after(() => host.stop());
  const mira = () => requests.Mira ?? [];
  const lastResult = () => textOf(mira().at(-1)!.findLast((m: Message) => m.role === "toolResult"));
  const polls = () => readFileSync(join(taskDir, "polls.log"), "utf8").split("\n").length - 1;
  host.createTask("Watch the feed");

  // The first collector commits a duplicate-bearing batch, then crashes before its doorbell: nothing wakes.
  writeFileSync(source, event("a") + event("b") + event("a"));
  writeFileSync(join(taskDir, "crash-after-commit"), "");
  await host.send("Mira", "Start a collector for the feed.");
  await until(() => existsSync(join(taskDir, "inbox.db")) && !existsSync(join(taskDir, "crash-after-commit")), "the collector to commit and crash");
  await settled(host);
  assert.deepEqual(inbox(taskDir), { items: ["a@1", "b@1"], cursor: 3, handled: 0 });
  assert.equal(mira().length, 2, "a crash after commit wakes no one");

  // An explicit resume drains the committed items once and restarts the collector.
  await host.send("Mira", "Resume the feed.");
  await until(() => mira().length === 5, "Mira to drain and restart the collector");
  await settled(host);
  assert.deepEqual(JSON.parse(textOf(mira()[3].findLast((m: Message) => m.role === "toolResult")).match(/\[.*\]/)![0]).map((i: any) => i.source_id), ["a", "b"]);

  // Fresh events and a duplicate ring one doorbell; the agent drains just the fresh ones.
  appendFileSync(source, event("c") + event("b") + event("d"));
  await until(() => mira().length === 7, "the doorbell to wake Mira");
  await settled(host);
  assert.match(JSON.stringify(mira()[5]), /inbox: 2 new/);
  assert.deepEqual(JSON.parse(lastResult().match(/\[.*\]/)![0]).map((i: any) => i.source_id), ["c", "d"]);

  // Two doorbells while Mira is busy drain as one batch.
  await host.send("Mira", "Wait for go.");
  await until(() => mira().length === 8, "Mira to wait");
  appendFileSync(source, event("e"));
  await until(() => inbox(taskDir).items.includes("e@1"), "e to commit");
  appendFileSync(source, event("f") + event("e"));
  await until(() => inbox(taskDir).items.includes("f@1"), "f to commit");
  writeFileSync(join(work, "go"), "");
  await until(() => mira().length === 10, "Mira to drain both");
  await settled(host);
  assert.equal(JSON.stringify(mira()[8]).match(/inbox: 1 new/g)?.length, 2);
  assert.deepEqual(JSON.parse(lastResult().match(/\[.*\]/)![0]).map((i: any) => i.source_id), ["e", "f"]);
  assert.deepEqual(inbox(taskDir), { items: ["a@1", "b@1", "c@1", "d@1", "e@1", "f@1"], cursor: 9, handled: 6 });
  const pollsNow = polls();
  await until(() => polls() > pollsNow + 20, "twenty more polls");
  assert.equal(mira().length, 10, "polls run no inference");

  // The cursor and inbox travel in a checkpoint taken while the collector runs.
  const checkpointDir = join(tempDir("apple-pi-checkpoint-"), "cut");
  await host.checkpoint(checkpointDir);
  const restored = restoreCheckpoint(checkpointDir, join(tempDir("apple-pi-dest-"), "state"), work);
  assert.deepEqual(inbox(restored.tasks[0].dir), inbox(taskDir));

  // A deliberate stop ends the collector; a restart reruns nothing.
  const collector = Number(readFileSync(join(taskDir, "collector.pid"), "utf8"));
  const inferences = mira().length;
  await host.stop();
  await until(() => !alive(collector), "the collector to stop", 3000);
  host = await startHost(stateDir, work, faux);
  const pollsAtRestart = polls();
  appendFileSync(source, event("g"));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(polls(), pollsAtRestart);
  assert.deepEqual(inbox(taskDir).items.includes("g@1"), false);
  assert.equal(mira().length, inferences);
  await host.stop();
});
