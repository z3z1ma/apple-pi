import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { queryReadOnly } from "../src/store.ts";
import { scriptedProvider, settled, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

type Args = Parameters<typeof fauxToolCall>[1];
const call = (name: string, args: Args | (() => Args)): Step => () => fauxAssistantMessage(fauxToolCall(name, typeof args === "function" ? args() : args));
const say = (text: string): Step => () => fauxAssistantMessage(text);
const TOOLS = ["bash", "create_task", "fork", "leave_task", "link", "send", "set_task_status", "start", "verify", "work_on", "workspace_sql"];

// Every description string anywhere in a JSON schema.
const descriptions = (schema: unknown): string[] =>
  typeof schema !== "object" || schema === null
    ? []
    : Object.entries(schema).flatMap(([key, value]) => (key === "description" && typeof value === "string" ? [value] : descriptions(value)));

test("a fresh trajectory's first request declares exactly the eleven tools and carries environment facts and operation meanings only", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({ Mira: [say("ok")] });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  await host.send("Mira", "hello");
  await settled(host);
  await host.stop();

  const [first] = requests.Mira;
  assert.deepEqual(first.map((message) => message.role), ["system", "user"]);
  const system = first[0] as unknown as { sections: Record<string, string>; toolsAdded: { name: string; description: string; parameters: unknown }[] };
  assert.deepEqual(Object.keys(system.sections), ["preamble", "cwd"]);
  assert.deepEqual(system.toolsAdded.map((tool) => tool.name).sort(), TOOLS);
  const texts = [...Object.values(system.sections), ...system.toolsAdded.flatMap((tool) => [tool.description, ...descriptions(tool.parameters)])];
  assert.ok(texts.length > TOOLS.length);
  for (const text of texts)
    assert.doesNotMatch(text, /\b(you should|should|must|always|best practices?|recommend\w*|workflows?|roles?|prefer\w*|make sure|ensure|remember|important|consider|try to|helpful|assistant)\b/i, text);
  writeFileSync(join(stateDir, "first-request.json"), JSON.stringify(first, null, 2));
});

test("a design artifact in a task directory starts nothing: no trajectory, inference or task change without an explicit operation", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const taskDir = join(stateDir, "tasks", "1");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("create_task", { goal: "Design the marker parser" }),
      call("work_on", { task: 1 }),
      call("bash", { command: `printf '# Parser spec\\n\\nImplement the marker parser in src/parser.ts.\\n' > ${taskDir}/spec.md` }),
      say("The spec is written."),
    ],
    Sol: [],
  });
  const host = await startHost(stateDir, work, faux);
  const rows = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows;
  await host.startTrajectory("Sol");
  await host.send("Mira", "Write a spec for the marker parser.");
  await settled(host);
  assert.match(readFileSync(join(taskDir, "spec.md"), "utf8"), /Implement the marker parser/);

  // A later human revision of the artifact is just as inert.
  writeFileSync(join(taskDir, "spec.md"), "# Parser spec, revision 2\n\nImplement it now.\n");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(host.state().trajectories.map((t) => [t.name, t.state, t.pending]), [["Mira", "idle", 0], ["Sol", "idle", 0]]);
  assert.equal(requests.Mira.length, 4);
  assert.equal(requests.Sol, undefined);
  assert.deepEqual(rows("SELECT count(*) FROM inferences"), [[4]]);
  assert.deepEqual(rows("SELECT id, status FROM tasks"), [[1, "draft"]]);
  assert.deepEqual(rows("SELECT count(*) FROM task_status"), [[0]]);
  assert.equal(existsSync(join(work, "src")), false);
  await host.stop();
});

test("a quiet one-shot fork records its result without waking the parent, settles, and stays addressable and resumable", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  let host: Awaited<ReturnType<typeof startHost>>;
  const changeResult = () => host.entries("Mira").findLast(({ entry }) => entry.type === "message" && entry.message.role === "toolResult")!.entry.id;
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", { command: `echo 'total = sum(values)' > ${work}/change.py` }),
      call("fork", () => ({ name: "Reflect", from: "Mira", entry: changeResult(), message: "Could this change be simpler? Record the answer on task 1." })),
      say("Continuing with other work."),
      call("workspace_sql", { query: "SELECT s.name, m.body FROM messages m JOIN trajectories s ON s.id = m.sender_id WHERE m.task_id = 1" }),
      say("Read the reflection."),
    ],
    Reflect: [
      call("bash", { command: `until [ -f ${work}/go ]; do sleep 0.05; done` }),
      call("send", { task: 1, message: "No simpler change: one call already." }),
      say("Recorded."),
      say("Resumed with my history."),
    ],
  });
  host = await startHost(stateDir, work, faux);
  const rows = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows;
  const trajectory = (name: string) => host.state().trajectories.find((t) => t.name === name)!;
  host.createTask("Review the change");

  await host.send("Mira", "Make the change.");
  await until(() => trajectory("Mira").state === "idle" && requests.Reflect?.length === 1, "Mira to settle while Reflect runs");
  assert.equal(requests.Mira.length, 3);
  const cutStack = requests.Mira[1];
  assert.deepEqual(requests.Reflect[0].slice(0, cutStack.length), cutStack, "the fork starts from the parent's stack at the exact entry");
  assert.equal(textOf(requests.Reflect[0].at(-1)), "From: Mira\n\nCould this change be simpler? Record the answer on task 1.");

  writeFileSync(join(work, "go"), "");
  await until(() => requests.Reflect.length === 3, "Reflect to record its result");
  await settled(host);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(requests.Mira.length, 3, "the parent was not woken");
  assert.equal(requests.Reflect.length, 3, "the settled fork runs no inference");
  assert.deepEqual(host.state().trajectories.map((t) => [t.name, t.state, t.pending]), [["Mira", "idle", 0], ["Reflect", "idle", 0]]);
  assert.deepEqual(rows("SELECT s.name, m.body, (SELECT count(*) FROM deliveries d WHERE d.message_id = m.id) FROM messages m JOIN trajectories s ON s.id = m.sender_id WHERE m.task_id = 1"), [
    ["Reflect", "No simpler change: one call already.", 0],
  ]);

  // The parent pulls the result at its next turn; the fork resumes its own history on a deliberate wake.
  await host.send("Mira", "Did the reflection say anything?");
  await settled(host);
  assert.deepEqual(JSON.parse(textOf(requests.Mira[4].at(-1))).rows, [["Reflect", "No simpler change: one call already."]]);
  await host.send("Reflect", "Look again.");
  await settled(host);
  const resumed = requests.Reflect[3] as Message[];
  assert.deepEqual(resumed.slice(0, requests.Reflect[2].length), requests.Reflect[2]);
  assert.equal(textOf(resumed.at(-1)), "Look again.");
  await host.stop();
});
