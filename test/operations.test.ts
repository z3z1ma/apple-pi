import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { serve } from "../src/server.ts";
import { queryReadOnly } from "../src/store.ts";
import { humanCookie, scriptedProvider, settled, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

type Args = Parameters<typeof fauxToolCall>[1];
const call = (name: string, args: Args): Step => () => fauxAssistantMessage(fauxToolCall(name, args));
const say = (text: string): Step => () => fauxAssistantMessage(text);

function filesContaining(dir: string, needle: string) {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile() && readFileSync(path).includes(needle));
}

test("a script launched by an agent's Bash acts as that agent through the same operations, without an inference", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  mkdirSync(join(work, "out"));
  const script = [
    `ap create_task '{"goal":"Review the parser"}' > out/create_task`,
    `ap start '{"name":"Sol","message":""}' > out/start`,
    `ap send '{"to":["Sol"],"message":"build finished"}' > out/send`,
    `ap link '{"from":"task:1","relation":"reviewed-by","to":"trajectory:Sol"}' > out/link`,
    `ap workspace_sql '{"query":"SELECT name, started_by FROM trajectories ORDER BY created_at"}' > out/workspace_sql`,
    `ap send '{"to":["Sol"]}' > out/invalid; echo $? > out/invalid-exit`,
    `ap workspace_sql '{"query":"SELECT outcome FROM tasks"}' > out/bad-column`,
    `touch out/done`,
  ].join("\n");
  const { faux, requests } = scriptedProvider({
    Mira: [call("bash", { command: script, background: true }), call("send", { to: ["Sol"] }), say("Launched.")],
    Sol: [say("Got it.")],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const rows = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows;
  const out = (name: string) => readFileSync(join(work, "out", name), "utf8");
  try {
    await host.send("Mira", "Run the build script.");
    await until(() => existsSync(join(work, "out", "done")), "the script to finish");
    await settled(host);
    await new Promise((resolve) => setTimeout(resolve, 300));

    assert.equal(requests.Mira.length, 3, "the script's calls ran no inference for Mira");
    assert.deepEqual(rows("SELECT t.name, count(*) FROM inferences i JOIN trajectories t ON t.id = i.trajectory_id GROUP BY t.name ORDER BY t.name"), [["Mira", 3], ["Sol", 1]]);
    assert.equal(textOf(requests.Sol[0].at(-1)), "From: Mira\n\nbuild finished", "the peer woke from the script's send");

    // Each effect is attributed to the trajectory whose Bash launched the script.
    assert.deepEqual(rows("SELECT t.goal, c.name FROM tasks t JOIN trajectories c ON c.id = t.created_by"), [["Review the parser", "Mira"]]);
    assert.deepEqual(rows("SELECT name, started_by FROM trajectories ORDER BY created_at"), [["Mira", null], ["Sol", "Mira"]]);
    assert.deepEqual(rows("SELECT s.name, m.body FROM messages m JOIN trajectories s ON s.id = m.sender_id"), [["Mira", "build finished"]]);
    assert.deepEqual(rows("SELECT a.name, l.source_entry_id, c.name FROM links l JOIN trajectories a ON a.id = l.author_id JOIN script_calls c ON c.id = l.source_call_id"), [
      ["Mira", null, "link"],
    ]);

    // The call record says who called which operation with which parameters, and that a script did it, not an inference.
    // A read-only workspace_sql call changes nothing and is not recorded.
    assert.deepEqual(
      rows("SELECT t.name, c.name, c.arguments, c.is_error FROM script_calls c JOIN trajectories t ON t.id = c.trajectory_id ORDER BY c.id"),
      [
        ["Mira", "create_task", '{"goal":"Review the parser"}', 0],
        ["Mira", "start", '{"name":"Sol","message":""}', 0],
        ["Mira", "send", '{"to":["Sol"],"message":"build finished"}', 0],
        ["Mira", "link", '{"from":"task:1","relation":"reviewed-by","to":"trajectory:Sol"}', 0],
        ["Mira", "send", '{"to":["Sol"]}', 1],
      ],
    );
    assert.deepEqual(rows("SELECT t.name, c.name FROM tool_calls c JOIN trajectories t ON t.id = c.trajectory_id ORDER BY c.call_seq"), [["Mira", "bash"], ["Mira", "send"]]);

    // The command prints the operation's result, and refuses invalid parameters exactly as the tool does.
    assert.equal(out("create_task"), `Created task 1 with directory ${join(stateDir, "tasks", "1")}.\n`);
    assert.equal(out("send"), "Accepted message 2.\n");
    assert.deepEqual(JSON.parse(out("workspace_sql")).rows, [["Mira", null], ["Sol", "Mira"]]);
    const toolError = textOf(requests.Mira[2].at(-1));
    assert.equal(JSON.parse(out("invalid")).error, toolError);
    assert.match(toolError, /message/);
    assert.equal(out("invalid-exit"), "22\n");
    assert.equal(JSON.parse(out("bad-column")).error, "no such column: outcome. Columns: tasks(id, goal, dir, parent_id, status, created_by, created_at).", "an unknown name gets the columns of the tables the query names");
  } finally {
    await host.stop();
    await server.close();
  }
});

test("an agent-authored supervisor script starts a reviewer when a file appears and records the reply on a task, with no inference by its owner", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const supervisor = String.raw`until [ -f review-me.txt ]; do sleep 0.05; done
ap create_task '{"goal":"Review review-me.txt"}'
ap start '{"name":"Rev","message":"Review review-me.txt and reply to Mira quietly."}'
until reply=$(ap workspace_sql "{\"query\":\"SELECT m.id FROM messages m JOIN trajectories s ON s.id = m.sender_id WHERE s.name = 'Rev'\"}") && echo "$reply" | grep -q '\[\['; do sleep 0.05; done
id=$(echo "$reply" | sed -E 's/.*\[\[([0-9]+)\]\].*/\1/')
ap link '{"from":"task:1","relation":"reviewed-in","to":"message:'$id'"}'
ap set_task_status '{"task":1,"status":"closed","outcome":"message:'$id'"}'`;
  const { faux, requests } = scriptedProvider({
    Mira: [call("bash", { command: `cat > supervise.sh <<'EOF'\n${supervisor}\nEOF\nbash supervise.sh`, background: true }), say("Supervisor running.")],
    Rev: [call("send", { to: ["Mira"], quiet: true, message: "LGTM: the parser handles empty input." }), say("Replied.")],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const rows = (query: string) => queryReadOnly(join(stateDir, "workspace.db"), query).rows;
  try {
    await host.send("Mira", "Supervise reviews.");
    await until(() => requests.Mira?.length === 2 && host.state().trajectories.every((t) => t.state === "idle"), "Mira to settle");
    assert.equal(host.state().commands.length, 1, "the supervisor runs while its owner is idle");

    writeFileSync(join(work, "review-me.txt"), "parse(markers)\n");
    await until(() => rows("SELECT status FROM tasks WHERE id = 1")[0]?.[0] === "closed", "the supervisor to close the task", 20000);
    await settled(host);
    await new Promise((resolve) => setTimeout(resolve, 300));

    assert.equal(requests.Mira.length, 2, "the supervisor's owner ran no inference while it worked");
    assert.equal(textOf(requests.Rev[0].at(-1)), "From: Mira\n\nReview review-me.txt and reply to Mira quietly.");
    const reply = rows("SELECT m.id FROM messages m JOIN trajectories s ON s.id = m.sender_id WHERE s.name = 'Rev'")[0][0];
    assert.deepEqual(rows(`SELECT r.name, d.wake, d.entry_id IS NULL FROM deliveries d JOIN trajectories r ON r.id = d.trajectory_id WHERE d.message_id = ${reply}`), [["Mira", 0, 1]]);
    assert.deepEqual(rows("SELECT name, started_by FROM trajectories ORDER BY created_at"), [["Mira", null], ["Rev", "Mira"]]);
    assert.deepEqual(rows("SELECT t.status, s.outcome, c.name FROM tasks t JOIN task_status s ON s.task_id = t.id JOIN trajectories c ON c.id = s.changed_by"), [
      ["closed", `message:${reply}`, "Mira"],
    ]);
    assert.deepEqual(rows("SELECT l.from_ref, l.relation, l.to_ref, a.name, c.name FROM links l JOIN trajectories a ON a.id = l.author_id JOIN script_calls c ON c.id = l.source_call_id"), [
      ["task:1", "reviewed-in", `message:${reply}`, "Mira", "link"],
    ]);
    assert.deepEqual(rows("SELECT name FROM script_calls GROUP BY name ORDER BY min(id)").flat(), ["create_task", "start", "link", "set_task_status"]);
  } finally {
    await host.stop();
    await server.close();
  }
});

test("only the human's launch-code cookie can do human actions; a trajectory token reads and calls operations; no identity is refused everywhere", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const checkpointDir = join(tempDir("apple-pi-checkpoint-"), "cp");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: `printenv APPLE_PI_TOKEN > ${work}/token` }), say("ok")],
    Ada: [say("Hi.")],
  });
  let host = await startHost(stateDir, work, faux);
  let stopRequested = false;
  let server = await serve(host, 0, () => (stopRequested = true));
  async function status(path: string, headers: Record<string, string>, body?: unknown) {
    const abort = new AbortController();
    const response = await fetch(server.url + path, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body), signal: abort.signal, redirect: "manual" });
    abort.abort();
    return response.status;
  }
  const secrets: string[] = [];
  try {
    await host.send("Mira", "Note your token.");
    await settled(host);
    const token = readFileSync(join(work, "token"), "utf8").trim();
    assert.ok(token.length >= 32);
    const cookie = await humanCookie(server);
    const launch = server.launch();
    assert.equal(await status(launch.slice(server.url.length), {}), 303);
    assert.equal(await status(launch.slice(server.url.length), {}), 401, "a used launch code is dead");
    secrets.push(token, cookie.split("=")[1], new URL(launch).searchParams.get("code")!);

    const bearer = { authorization: `Bearer ${token}` };
    const human = { cookie };
    const reads = [
      "",
      "app.js",
      "xterm.css",
      "api/state",
      "api/events",
      "api/trajectories/Mira/entries",
      "api/tasks/1/messages",
      "api/tasks/1/instruments",
      `api/file?path=${encodeURIComponent(join(work, "token"))}`,
      "api/mentions?text=task",
      "api/entries/none",
      "api/terminals/none/stream?view=v",
    ];
    const humanOnly: [string, unknown][] = [
      ["api/tasks", { goal: "Human goal" }],
      ["api/tasks/1/status", { status: "ready" }],
      ["api/messages", { task: 1, message: "A note on the task." }],
      ["api/trajectories", { name: "Ada", message: "" }],
      ["api/trajectories/Ada/messages", { text: "Hello Ada." }],
      ["api/trajectories/Mira/stop", {}],
      ["api/trajectories/Mira/model", { model: "", effort: "" }],
      ["api/bash/budget", { total: 500 }],
      ["api/commands/999/cancel", {}],
      ["api/checkpoint", { dir: checkpointDir }],
      ["api/terminals", { view: "v" }],
      ["api/terminals/none/take", { view: "v" }],
      ["api/terminals/none/private", { view: "v" }],
      ["api/terminals/none/share", { view: "v", text: "done" }],
      ["api/choices", { path: join(work, "token"), revision: "x", option: "a" }],
      ["api/host/stop", {}],
    ];

    const strangers: Record<string, string>[] = [{}, { authorization: "Bearer not-a-token" }, { cookie: `${cookie.split("=")[0]}=not-a-session` }];
    for (const headers of strangers) {
      for (const path of reads) assert.equal(await status(path, headers), 401, `${path} without identity`);
      for (const [path, body] of [...humanOnly, ["api/ops/workspace_sql", { query: "SELECT 1" }] as [string, unknown]])
        assert.equal(await status(path, headers, body), 401, `${path} without identity`);
    }

    for (const [path, body] of humanOnly) assert.equal(await status(path, bearer, body), 403, `${path} with a trajectory token`);
    assert.deepEqual([host.state().trajectories.map((t) => t.name), host.state().tasks.length, host.state().terminals.length, stopRequested], [["Mira"], 0, 0, false]);
    assert.equal(await status("api/ops/create_task", bearer, { goal: "Mira's goal" }), 200);
    for (const path of reads) assert.ok(![401, 403].includes(await status(path, bearer)), `${path} with a trajectory token`);

    for (const [path, body] of humanOnly) assert.ok(![401, 403].includes(await status(path, human, body)), `${path} as the human`);
    for (const path of reads) assert.ok(![401, 403].includes(await status(path, human)), `${path} as the human`);
    await settled(host);
    assert.equal(stopRequested, true);
    const tasks = queryReadOnly(join(stateDir, "workspace.db"), "SELECT t.goal, c.name FROM tasks t LEFT JOIN trajectories c ON c.id = t.created_by ORDER BY t.id").rows;
    assert.deepEqual(tasks, [["Mira's goal", "Mira"], ["Human goal", null]]);
    assert.ok(existsSync(join(checkpointDir, "workspace.db")));
  } finally {
    await host.stop();
    await server.close();
  }

  // Identities live in one host's memory: after a restart the old token and session are refused.
  host = await startHost(stateDir, work, faux);
  server = await serve(host, 0, () => {});
  try {
    const [name] = (await humanCookie(server)).split("=");
    assert.equal(await status("api/state", { authorization: `Bearer ${secrets[0]}` }), 401, "a token from an earlier host start");
    assert.equal(await status("api/state", { cookie: `${name}=${secrets[1]}` }), 401, "a session from an earlier host start");
  } finally {
    await host.stop();
    await server.close();
  }
  for (const secret of secrets) {
    assert.deepEqual(filesContaining(stateDir, secret), [], "no identity secret is in the state directory or its SQLite file");
    assert.deepEqual(filesContaining(checkpointDir, secret), [], "no identity secret is in the checkpoint");
  }
});
