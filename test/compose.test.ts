import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Message } from "@earendil-works/pi-ai";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf, until } from "./harness.ts";

const TOOLS = [
  "attentiveness",
  "bash",
  "checkpoint",
  "consult",
  "consultation_cancel",
  "consultation_get",
  "decision_update",
  "elicit",
  "elicitation_cancel",
  "elicitation_get",
  "exit",
  "fork",
  "introspect",
  "link",
  "lock",
  "monitor",
  "observe",
  "peers",
  "runs",
  "select",
  "send",
  "spawn",
  "state",
  "stats",
  "task_control",
  "task_create",
  "task_join",
  "task_leave",
  "task_rename",
  "task_results",
  "task_status",
  "task_usage",
  "terminal",
  "transcript",
  "verify",
  "yield",
];

// Every description string anywhere in a JSON schema.
const descriptions = (schema: unknown): string[] =>
  typeof schema !== "object" || schema === null
    ? []
    : Object.entries(schema).flatMap(([key, value]) =>
        key === "description" && typeof value === "string" ? [value] : descriptions(value),
      );

test("a fresh trajectory's first request declares the tool surface and concise coordination guidance", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux, requests } = scriptedProvider({ Mira: [say("ok")] });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  await send(host, "Mira", "hello");
  await settled(host);
  await host.stop();

  const [first] = requests.Mira!;
  assert.ok(first);
  assert.deepEqual(
    first.map((message) => message.role),
    ["system", "user"],
  );
  const system = first[0] as unknown as {
    sections: Record<string, string>;
    toolsAdded: { name: string; description: string; parameters: unknown }[];
  };
  assert.deepEqual(Object.keys(system.sections), ["preamble", "model", "cwd"]);
  assert.deepEqual(system.toolsAdded.map((tool) => tool.name).sort(), TOOLS);
  const texts = [
    ...Object.values(system.sections).map((text) =>
      // Context stewardship is an intentional exception to the non-prescriptive surface.
      text.replace(
        "Periodically consider whether editing context.json would improve focus or efficiency, particularly at natural breaks in your work, even well below the context window limit.",
        "",
      ),
    ),
    ...system.toolsAdded.flatMap((tool) => [tool.description, ...descriptions(tool.parameters)]),
  ];
  assert.ok(texts.length > TOOLS.length);
  // "Recommendations" are the data a consultation collects, not prescriptive instructions.
  for (const text of texts)
    assert.doesNotMatch(
      text,
      /\b(you should|should|best practices?|recommend(?:ed|s|ing)?|workflows?|roles?|make sure|ensure|remember|important|consider|try to|helpful)\b/i,
      text,
    );

  const { preamble } = system.sections;
  assert.ok(preamble);
  assert.match(preamble, /A reply without a tool call also ends your run/);
  assert.match(preamble, /use wake:true only for actionable messages/);
  assert.match(
    preamble,
    /Use select to wait for specific events or exit to declare a structured outcome and end the run/,
  );
  const modelsFile = /(\S+) lists the models this host can use\./.exec(preamble)![1]!;
  const models = readFileSync(modelsFile, "utf8");
  assert.match(models, /^model\tcontext_window\tinput_price\toutput_price\n/);
  assert.match(
    models,
    /^faux\/faux-1\t128000\t0\t0$/m,
    "the host's own model is listed with its context window and price",
  );
});

test("a design artifact in a task directory starts nothing: no trajectory, inference or task change without an explicit operation", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const taskDir = join(stateDir, "tasks", "1");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("task_create", { title: "Design the marker parser" }),
      call("task_join", { task: 1 }),
      call("bash", {
        command: `printf '# Parser spec\\n\\nImplement the marker parser in src/parser.ts.\\n' > ${taskDir}/spec.md`,
      }),
      say("The spec is written."),
    ],
    Sol: [],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "spawn", { name: "Sol", message: "" });
  await send(host, "Mira", "Write a spec for the marker parser.");
  await settled(host);
  assert.match(readFileSync(join(taskDir, "spec.md"), "utf8"), /Implement the marker parser/);

  // A later human revision of the artifact is just as inert.
  writeFileSync(join(taskDir, "spec.md"), "# Parser spec, revision 2\n\nImplement it now.\n");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(
    host.state().trajectories.map((t) => [t.name, t.state, t.pending]),
    [
      ["Mira", "idle", 0],
      ["Sol", "idle", 0],
    ],
  );
  assert.equal(requests.Mira!.length, 4);
  assert.equal(requests.Sol, undefined);
  assert.deepEqual(rows(stateDir, "SELECT count(*) FROM inferences"), [[4]]);
  assert.deepEqual(rows(stateDir, "SELECT id, status FROM tasks"), [[1, "draft"]]);
  assert.deepEqual(rows(stateDir, "SELECT count(*) FROM task_status"), [[0]]);
  assert.equal(existsSync(join(work, "src")), false);
  await host.stop();
});

test("a quiet one-shot fork reports to its parent without waking it, settles, and stays addressable and resumable", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  let host: Awaited<ReturnType<typeof startHost>>;
  const changeResult = () =>
    host.entries("Mira").findLast(({ entry }) => entry.type === "message" && entry.message.role === "toolResult")!.entry
      .id;
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("bash", {
        command: `echo 'total = sum(values)' > ${work}/change.py`,
      }),
      call("fork", () => ({
        name: "Reflect",
        from: "Mira",
        entry: changeResult(),
        message: "Could this change be simpler? Tell me quietly.",
      })),
      say("Continuing with other work."),
      say("Read the reflection."),
    ],
    Reflect: [
      call("bash", { command: `until [ -f ${work}/go ]; do sleep 0.05; done` }),
      call("send", {
        to: ["Mira"],
        quiet: true,
        message: "No simpler change: one call already.",
      }),
      say("Recorded."),
      say("Resumed with my history."),
    ],
  });
  host = await startHost(stateDir, work, faux);
  const trajectory = (name: string) => host.state().trajectories.find((t) => t.name === name)!;
  await send(host, "Mira", "Make the change.");
  await until(
    () => trajectory("Mira").state === "idle" && requests.Reflect?.length === 1,
    "Mira to settle while Reflect runs",
  );
  assert.equal(requests.Mira!.length, 3);
  const cutStack = requests.Mira![1]!;
  assert.deepEqual(
    requests.Reflect![0]!.slice(0, cutStack.length),
    cutStack,
    "the fork starts from the parent's stack at the exact entry",
  );
  assert.match(
    textOf(requests.Reflect![0]!.at(-1)),
    /^From: Mira · message \d+\n\nCould this change be simpler\? Tell me quietly\.$/,
  );

  writeFileSync(join(work, "go"), "");
  await until(() => requests.Reflect!.length === 3, "Reflect to record its result");
  // Reflect's send returned only after it woke any recipient, and Reflect requested again after that result.
  await settled(host);
  assert.equal(requests.Mira!.length, 3, "the parent was not woken");
  assert.equal(requests.Reflect!.length, 3, "the settled fork runs no inference");
  assert.deepEqual(
    host.state().trajectories.map((t) => [t.name, t.state, t.pending]),
    [
      ["Mira", "idle", 0],
      ["Reflect", "idle", 0],
    ],
  );
  assert.deepEqual(
    rows(
      stateDir,
      "SELECT s.name, r.name, m.body, d.wake, d.entry_id IS NULL FROM messages m JOIN trajectories s ON s.id = m.sender_id JOIN deliveries d ON d.message_id = m.id JOIN trajectories r ON r.id = d.trajectory_id WHERE s.name = 'Reflect'",
    ),
    [["Reflect", "Mira", "No simpler change: one call already.", 0, 1]],
    "the result waits for the parent without waking it",
  );

  // The parent receives the result at its next turn; the fork resumes its own history on a deliberate wake.
  await send(host, "Mira", "Did the reflection say anything?");
  await settled(host);
  assert.match(
    textOf(requests.Mira![3]!.at(-2)),
    /^From: Reflect · message \d+\n\nNo simpler change: one call already\.$/,
  );
  assert.equal(textOf(requests.Mira![3]!.at(-1)), "Did the reflection say anything?");
  await send(host, "Reflect", "Look again.");
  await settled(host);
  const resumed = requests.Reflect![3] as Message[];
  assert.deepEqual(resumed.slice(0, requests.Reflect![2]!.length), requests.Reflect![2]);
  assert.equal(textOf(resumed.at(-1)), "Look again.");
  await host.stop();
});

test("spawn without a name gets a short distinct name from the host; a given name is one word", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux } = scriptedProvider({
    Mira: [call("spawn", { message: "Review it." }), say("Started.")],
    Kit: [say("On it.")],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  await send(host, "Mira", "Get a reviewer.");
  await settled(host);
  const result = await host.call(null, "spawn", { message: "" });
  assert.deepEqual([result.text, result.name], ["Created Sol; it is idle until a message reaches it.", "Sol"]);
  assert.deepEqual(
    host.state().trajectories.map((t) => [t.name, t.started_by]),
    [
      ["Mira", null],
      ["Kit", "Mira"],
      ["Sol", null],
    ],
  );
  await assert.rejects(
    host.call(null, "spawn", { name: "Read the work", message: "" }),
    /A name is one word of letters, digits, -, _ or \./,
  );
  await host.call(null, "spawn", { name: "test-runner_2.b", message: "" });
  await host.stop();
});

// What every inference pays: the system prompt's sections and the tool declarations as the first request sends
// them, with the host's token estimate. Paths, the host name and the agent's id are replaced by their names.
test("the system prompt and tool schemas the model receives are exactly the committed fixture", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux, requests } = scriptedProvider({ Mira: [say("ok")] });
  const host = await startHost(stateDir, work, faux);
  const id = host.store.trajectory("Mira")!.id;
  await send(host, "Mira", "hello");
  await settled(host);
  await host.stop();
  const system = requests.Mira![0]![0] as unknown as Message & {
    sections: Record<string, string>;
    toolsAdded: { name: string; description: string; parameters: unknown }[];
  };
  const normal = (text: string) =>
    text
      .replaceAll(id, "<agent id>")
      .replaceAll(stateDir, "<state>")
      .replaceAll(work, "<work>")
      .replaceAll(hostname(), "<host>");
  const message = JSON.parse(normal(JSON.stringify(system)));
  const surface =
    [
      ...Object.entries(message.sections).map(([name, text]) => `# section ${name}\n${text}`),
      ...message.toolsAdded.map(
        (tool: { name: string; description: string; parameters: unknown }) =>
          `# tool ${tool.name}\n${tool.description}\n${JSON.stringify(tool.parameters, null, 2)}`,
      ),
      `# tokens\n${estimateTokens(message)}`,
    ].join("\n\n") + "\n";
  const fixture = join(import.meta.dirname, "fixtures", "model-surface.txt");
  const actual = join(tmpdir(), "apple-pi-model-surface.txt");
  writeFileSync(actual, surface);
  assert.equal(
    surface,
    existsSync(fixture) ? readFileSync(fixture, "utf8") : "",
    `What every request sends changed. If that is intended, copy ${actual} to ${fixture}.`,
  );
});
