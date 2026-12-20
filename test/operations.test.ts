import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Message } from "@earendil-works/pi-ai";
import { join } from "node:path";
import { test } from "node:test";
import { operationPath } from "../src/core/operation-names.ts";
import { peerAlias, standalonePeer } from "../src/peer-address.ts";
import { builtCount, LISTED, nameAt } from "../src/names.ts";
import {
  call,
  humanToken,
  toolCall,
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

test("a script launched by an agent's Bash acts as that agent through the same operations, without an inference", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  mkdirSync(join(work, "out"));
  const script = [
    `until [ -f go ]; do sleep 0.05; done`,
    `${toolCall("task_create")} '{"title":"Review the parser"}' > out/task_create`,
    `${toolCall("spawn")} '{"name":"Sol","message":""}' > out/spawn`,
    `${toolCall("send")} '{"to":["Sol"],"wake":true,"message":"build finished"}' > out/send`,
    `${toolCall("link")} '{"from":"task:1","relation":"reviewed-by","to":"trajectory:Sol"}' > out/link`,
    `${toolCall("introspect")} '{"query":"SELECT t.name, p.name AS started_by FROM trajectories t LEFT JOIN trajectories p ON p.id = t.started_by WHERE t.id != ? ORDER BY t.created_at","params":["workspace"]}' > out/introspect`,
    `${toolCall("send")} '{"to":["Sol"]}' > out/invalid; echo $? > out/invalid-exit`,
    `curl -sS -H "Authorization: Bearer $APPLE_PI_TOKEN" $APPLE_PI_URL/api/tools > out/help`,
    `curl -sS -H "Authorization: Bearer $APPLE_PI_TOKEN" -o /dev/null -w '%{http_code}' $APPLE_PI_URL/api/supervisor > out/reports`,
    `curl -sS -H "Authorization: Bearer $APPLE_PI_TOKEN" -G --data-urlencode q=retire $APPLE_PI_URL/api/ops > out/help-retire`,
    `${toolCall("introspect")} '{"query":"SELECT outcome FROM tasks"}' > out/bad-column`,
  ].join("\n");
  const { faux, requests } = scriptedProvider({
    Mira: [call("monitor", { command: script }), call("send", { to: ["Sol"] }), say("Launched."), say("Done.")],
    Sol: [call("send", { to: ["Mira"], quiet: true, message: "Got it." }), say("Got it.")],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const out = (name: string) => readFileSync(join(work, "out", name), "utf8");
  try {
    await send(host, "Mira", "Run the build script.");
    await settled(host);
    writeFileSync(join(work, "go"), "");
    // Each call returned only after it woke its recipients, and the command exits after the last one.
    await until(() => rows(stateDir, "SELECT state FROM commands")[0]?.[0] === "exited", "the script to finish");
    await settled(host);

    assert.equal(requests.Mira!.length, 4, "the script's calls ran no inference for Mira; its exit woke her once");
    assert.match(
      textOf(requests.Mira![3]!.at(-1)),
      /^Host: Process \d+ exited with code 22\./,
      "its last line fails on purpose",
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT t.name, count(*) FROM inferences i JOIN trajectories t ON t.id = i.trajectory_id GROUP BY t.name ORDER BY t.name",
      ),
      [
        ["Mira", 4],
        ["Sol", 2],
      ],
    );
    assert.match(
      textOf(requests.Sol![0]!.at(-1)),
      /^From: Mira · message \d+\n\nbuild finished$/,
      "the peer woke from the script's send",
    );

    // Each effect is attributed to the trajectory whose Bash launched the script.
    assert.deepEqual(rows(stateDir, "SELECT t.title, c.name FROM tasks t JOIN trajectories c ON c.id = t.created_by"), [
      ["Review the parser", "Mira"],
    ]);
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT t.name, p.name FROM trajectories t LEFT JOIN trajectories p ON p.id = t.started_by WHERE t.id != 'workspace' ORDER BY t.created_at",
      ),
      [
        ["Mira", null],
        ["Sol", "Mira"],
      ],
    );
    assert.deepEqual(
      rows(stateDir, "SELECT s.name, m.body FROM messages m JOIN trajectories s ON s.id = m.sender_id"),
      [
        ["Mira", "build finished"],
        ["Sol", "Got it."],
      ],
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT a.name, l.source_entry_id, c.name FROM links l JOIN trajectories a ON a.id = l.author_id JOIN script_calls c ON c.id = l.script_call_id",
      ),
      [["Mira", null, "link"]],
    );

    // The call record says who called which operation with which parameters, and that a script did it, not an inference.
    // A read-only introspect call changes nothing and is not recorded.
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT t.name, c.name, c.arguments, c.is_error FROM script_calls c JOIN trajectories t ON t.id = c.trajectory_id ORDER BY c.id",
      ),
      [
        ["Mira", "task_create", '{"title":"Review the parser"}', 0],
        ["Mira", "spawn", '{"name":"Sol","message":""}', 0],
        ["Mira", "send", '{"to":["Sol"],"wake":true,"message":"build finished"}', 0],
        ["Mira", "link", '{"from":"task:1","relation":"reviewed-by","to":"trajectory:Sol"}', 0],
        ["Mira", "send", '{"to":["Sol"]}', 1],
      ],
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT t.name, c.name FROM tool_calls c JOIN trajectories t ON t.id = c.trajectory_id ORDER BY t.name, c.call_seq",
      ),
      [
        ["Mira", "monitor"],
        ["Mira", "send"],
        ["Sol", "send"],
      ],
    );

    // The command prints the operation's result, and refuses invalid parameters exactly as the tool does.
    const taskDir = join(stateDir, "tasks", "1");
    assert.equal(
      out("task_create"),
      `Created task 1. Its directory is ${taskDir}; its description is ${join(taskDir, "task.md")} (empty).\n`,
    );
    assert.equal(out("send"), "Accepted message 2 for Sol (wakes).\n");
    assert.equal(
      out("introspect"),
      `{"columns":["name","started_by"],"rows":[\n["Mira",null],\n["Sol","Mira"]\n]}\n`,
      "one row per line",
    );
    const toolError = textOf(requests.Mira![2]!.at(-1));
    assert.equal(out("invalid"), `${toolError}\n`, "a refusal is plain text with an error status");
    assert.match(toolError, /message/);
    assert.equal(out("invalid-exit"), "22\n");
    assert.equal(
      out("bad-column").trim(),
      "no such column: outcome. Columns: tasks(id, title, dir, parent_id, status, created_by, created_at, source_entry_id, source_task_id, description_revision, description_changed_at, description_lines, meta, quiescent_since, quiescence_last_wake_at, quiescence_last_recipient, blocked_reason, blocked_refs).",
      "an unknown name gets the columns of the tables the query names",
    );

    assert.equal(out("reports"), "403", "a trajectory token cannot open the owner's Supervisor reports");

    // A script discovers tools and operations separately.
    assert.match(
      out("help"),
      /^send \{message: string, attachments\?: string\[\], refs\?: string\[\], to\?: string\[\], .*\}\n {2}Send to any mix of names/m,
    );
    assert.match(
      out("help"),
      /^introspect \{query: string, params\?: \(string \| number \| null\)\[\]\}\n {2}Examine the workspace's recorded state with one read-only SQLite query/m,
    );
    assert.doesNotMatch(out("help"), /^(bash|workspace_sql|retire|exit) /m);
    assert.match(out("help"), /^POST \/api\/tools\/<tool> with the JSON parameters/);
    assert.match(
      out("help-retire"),
      /^retire \{names: string\[\], expected_ids\?: string\[\]\}\n {2}Retire the named agents/m,
      "a word finds operations that are not tools",
    );
  } finally {
    await host.stop();
    await server.close();
  }
});

test("an agent-authored supervisor script starts a reviewer when a file appears and records the reply on a task, with no inference by its owner", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const supervisor = String.raw`until [ -f review-me.txt ]; do sleep 0.05; done
${toolCall("task_create")} '{"title":"Review review-me.txt"}'
${toolCall("spawn")} '{"name":"Rev","message":"Review review-me.txt and reply to Mira quietly."}'
until reply=$(${toolCall("introspect")} "{\"query\":\"SELECT m.id FROM messages m JOIN trajectories s ON s.id = m.sender_id WHERE s.name = 'Rev'\"}") && echo "$reply" | grep -q '^\['; do sleep 0.05; done
id=$(echo "$reply" | grep '^\[' | tr -d '[]')
${toolCall("link")} '{"from":"task:1","relation":"reviewed-in","to":"message:'$id'"}'
${toolCall("task_status")} '{"task":1,"status":"closed","outcome":"message:'$id'"}'`;
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("monitor", { command: `cat > supervise.sh <<'EOF'\n${supervisor}\nEOF\nbash supervise.sh > /dev/null` }),
      say("Supervisor running."),
      say("Noted."),
    ],
    Rev: [
      call("send", { to: ["Mira"], quiet: true, message: "LGTM: the parser handles empty input." }),
      say("Replied."),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  try {
    await send(host, "Mira", "Supervise reviews.");
    await until(
      () => requests.Mira?.length === 2 && host.state().trajectories.every((t) => t.state === "idle"),
      "Mira to settle",
    );
    assert.equal(host.state().commands.length, 1, "the supervisor runs while its owner is idle");

    writeFileSync(join(work, "review-me.txt"), "parse(markers)\n");
    // Each call returned only after it woke its recipients, and the supervisor exits after the last one.
    await until(
      () => rows(stateDir, "SELECT state FROM commands")[0]?.[0] === "exited",
      "the supervisor to close the task and exit",
      20000,
    );
    await settled(host);

    assert.equal(
      requests.Mira!.length,
      3,
      "the supervisor's owner ran no inference while it worked; its exit woke her once",
    );
    assert.match(textOf(requests.Mira![2]!.at(-1)), /^Host: Process \d+ exited with code 0\./);
    assert.match(
      textOf(requests.Rev![0]!.at(-1)),
      /^From: Mira · message \d+\n\nReview review-me\.txt and reply to Mira quietly\.$/,
    );
    const reply = rows(
      stateDir,
      "SELECT m.id FROM messages m JOIN trajectories s ON s.id = m.sender_id WHERE s.name = 'Rev'",
    )[0]![0];
    assert.deepEqual(
      rows(
        stateDir,
        `SELECT r.name, d.wake, d.entry_id IS NULL FROM deliveries d JOIN trajectories r ON r.id = d.trajectory_id WHERE d.message_id = ${reply}`,
      ),
      [["Mira", 0, 0]],
      "the quiet reply reached Mira with the exit fact",
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT t.name, p.name FROM trajectories t LEFT JOIN trajectories p ON p.id = t.started_by WHERE t.id != 'workspace' ORDER BY t.created_at",
      ),
      [
        ["Mira", null],
        ["Rev", "Mira"],
      ],
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT t.status, s.outcome, c.name FROM tasks t JOIN task_status s ON s.task_id = t.id JOIN trajectories c ON c.id = s.changed_by",
      ),
      [["closed", `message:${reply}`, "Mira"]],
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT l.from_ref, l.relation, l.to_ref, a.name, c.name FROM links l JOIN trajectories a ON a.id = l.author_id JOIN script_calls c ON c.id = l.script_call_id",
      ),
      [["task:1", "reviewed-in", `message:${reply}`, "Mira", "link"]],
    );
    assert.deepEqual(rows(stateDir, "SELECT name FROM script_calls GROUP BY name ORDER BY min(id)").flat(), [
      "task_create",
      "spawn",
      "link",
      "task_status",
    ]);
  } finally {
    await host.stop();
    await server.close();
  }
});

test("two thousand starts without a name get two thousand names, distinct without regard to case, none with a digit", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  try {
    for (let i = 0; i < 2000; i++) await host.call(null, "spawn", { message: "" });
    const names = host
      .state()
      .trajectories.map((t) => t.name)
      .slice(1);
    assert.equal(new Set(names.map((name) => name.toLowerCase())).size, 2000);
    assert.deepEqual(names.slice(0, 3), ["Kit", "Sol", "Ada"]);
    assert.deepEqual(
      names.filter((name) => /\d/.test(name)),
      [],
    );
    assert.deepEqual(
      names.filter((name) => !/^[A-Z][a-z]+$/.test(name)),
      [],
      "one capitalized word each",
    );
  } finally {
    await host.stop();
  }
});

test("built names follow the listed ones by syllable count; no syllable shares its consonant or vowel with the one before, and neighbours differ in the first syllable", () => {
  const twoEnd = LISTED.length + Number(builtCount(2));
  const fit = (from: number, step: number) => {
    while (!nameAt(from)) from += step;
    return nameAt(from)!;
  };
  assert.match(fit(twoEnd - 1, -1), /^([BDFGKLMNPRSTVZ][aeiou])([bdfgklmnprstvz][aeiou])[nlr]?$/);
  assert.match(fit(twoEnd, 1), /^([BDFGKLMNPRSTVZ][aeiou])([bdfgklmnprstvz][aeiou]){2}[nlr]?$/);
  const two = Array.from({ length: Number(builtCount(2)) }, (_, i) => nameAt(LISTED.length + i)).filter(
    (name) => name !== null && name !== undefined,
  );
  assert.equal(new Set(two).size, two.length);
  for (const name of two) {
    const word = name.toLowerCase();
    assert.ok(word[0] !== word[2] && word[1] !== word[3], name);
  }
  for (let i = 1; i < 100; i++)
    assert.notEqual(two[i]!.slice(0, 2), two[i - 1]!.slice(0, 2), `${two[i - 1]} then ${two[i]}`);
});

test("an agent's purpose is the first line of the message that started it; the host's first agent's is the human's first message to it", async () => {
  const { faux } = scriptedProvider({
    Mira: [say("On it."), say("Noted.")],
    Sol: [say("Reviewing.")],
    Ada: [say("Trying.")],
  });
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const purpose = (name: string) => host.state().trajectories.find((t) => t.name === name)!.purpose;
  try {
    assert.equal(purpose("Mira"), null);
    await send(host, "Mira", "Fix the parser\nIt drops empty input.");
    await settled(host);
    await host.call(null, "spawn", { name: "Sol", message: "Review the diff\nFocus on errors." });
    await host.call(null, "fork", {
      name: "Ada",
      from: "Mira",
      entry: host.entries("Mira").at(-1)!.entry.id,
      message: "Try a rewrite instead",
    });
    await settled(host);
    await send(host, "Mira", "Also the lexer.");
    await settled(host);
    assert.deepEqual(["Mira", "Sol", "Ada"].map(purpose), [
      "Fix the parser",
      "Review the diff",
      "Try a rewrite instead",
    ]);
    assert.deepEqual(
      rows(stateDir, "SELECT name, purpose FROM trajectories WHERE id != 'workspace' ORDER BY created_at"),
      [
        ["Mira", "Fix the parser"],
        ["Sol", "Review the diff"],
        ["Ada", "Try a rewrite instead"],
      ],
      "stored once on the agent's row",
    );
  } finally {
    await host.stop();
  }
});

test("a lead starts five workers, waits on one monitor that polls introspect through the HTTP API, and collects five results in a bounded number of inferences", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const names = ["W1", "W2", "W3", "W4", "W5"];
  const query = JSON.stringify({
    query:
      "SELECT count(*) FROM trajectories WHERE started_by = (SELECT id FROM trajectories WHERE name = ?) AND state = ?",
    params: ["Mira", "idle"],
  });
  const poll = `until ${toolCall("introspect")} '${query}' | grep -qx '\\[5\\]'; do sleep 0.1; done`;
  const { faux, requests } = scriptedProvider({
    Mira: [
      ...names.map((name) => call("spawn", { name, message: "Report your name." })),
      call("monitor", { command: poll }),
      say("Waiting."),
      say("Collected."),
    ],
    ...Object.fromEntries(
      names.map((name) => [
        name,
        [call("send", { to: ["Mira"], message: `result from ${name}`, quiet: true }), say("Sent.")],
      ]),
    ),
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  try {
    await send(host, "Mira", "Fan out to five workers and collect.");
    await until(() => requests.Mira?.length === 8, "the poll's exit to wake Mira");
    await settled(host);
    assert.equal(requests.Mira!.length, 8, "five starts, the poll, one wait and one collection");
    const collected = requests.Mira![7]!.map(textOf);
    assert.match(collected.at(-1)!, /^Host: Process \d+ exited with code 0\./);
    for (const name of names)
      assert.ok(
        collected.some((text) => text.endsWith(`result from ${name}`)),
        name,
      );
  } finally {
    await server.close();
    await host.stop();
  }
});

test("the call the prompt shows works as written in a bash command, and a bash command, a terminal and a service each have the host's URL and their agent's token", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const env = (file: string) => `printenv APPLE_PI_URL APPLE_PI_TOKEN > ${join(work, file)}`;
  const shown = (messages: Message[]) => {
    const line = /`(curl [^`]+)`/.exec(
      (messages[0] as unknown as { sections: { preamble: string } }).sections.preamble,
    )![1]!;
    return {
      command: `${line.replace("<JSON parameters>", '{"from":"trajectory:Mira","relation":"tries","to":"concept:scripts"}').replace("<tool>", "link")} > ${join(work, "shown")}; ${env("bash")}`,
    };
  };
  const { faux } = scriptedProvider({
    Mira: [call("bash", shown), call("terminal", { input: `${env("terminal")}\n` }), say("Done.")],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  try {
    await send(host, "Mira", "Try the call.");
    await settled(host);
    const mira = host.state().trajectories.find((t) => t.name === "Mira")!;
    const services = join(stateDir, "trajectories", mira.id, "services");
    mkdirSync(services);
    writeFileSync(join(services, "env"), `#!/bin/sh\n${env("service")}\n`, { mode: 0o755 });
    await until(
      () => existsSync(join(work, "service")) && existsSync(join(work, "terminal")),
      "the terminal's and the service's environment",
    );

    assert.match(readFileSync(join(work, "shown"), "utf8"), /^Recorded link:1\./);
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT a.name, l.relation, l.script_call_id IS NOT NULL FROM links l JOIN trajectories a ON a.id = l.author_id",
      ),
      [["Mira", "tries", 1]],
    );
    const [url, token] = readFileSync(join(work, "bash"), "utf8").trim().split("\n");
    assert.equal(`${url}/`, server.url);
    assert.ok(token);
    for (const file of ["terminal", "service"])
      assert.equal(readFileSync(join(work, file), "utf8"), `${url}\n${token}\n`, file);
  } finally {
    await host.stop();
    await server.close();
  }
});

test("legacy aliases no longer dispatch as model tools or host calls", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("create_task", { title: "Obsolete" }),
      call("task_create", { title: "First" }),
      call("task_join", { task: 1 }),
      call("state", { task: 1, key: "done", value: true }),
      call("exit", { status: "success" }),
    ],
  });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  await assert.rejects(host.call(null, "create_task", { title: "Obsolete" }), /No operation create_task/);
  await send(host, "Mira", "Join and complete.");
  await settled(host);
  const refused = requests.Mira![1]!.at(-1);
  assert.ok(refused?.role === "toolResult" && refused.isError);
  assert.deepEqual(
    host.state().tasks.map((task) => task.title),
    ["First"],
  );
  assert.match(textOf(requests.Mira![3]!.at(-1)), /Joined task 1/);
  assert.match(textOf(requests.Mira![4]!.at(-1)), /Applied/);
});

test("generated host reference distinguishes discovery from HTTP caller authority", async () => {
  const state = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: 'printf %s "$APPLE_PI_TOKEN" > token' }), say("Ready.")],
  });
  const host = await startHost(state, work, faux);
  const server = await serve(host, 0, () => {});
  try {
    await send(host, "Mira", "Prepare the test caller.");
    await settled(host);
    const agentToken = readFileSync(join(work, "token"), "utf8");
    const ownerToken = await humanToken(server);
    const request = (token: string, path: string, params?: object) =>
      fetch(`${server.url}api/${path}`, {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        ...(params === undefined ? {} : { method: "POST", body: JSON.stringify(params) }),
      });
    const reference = readFileSync(join(state, "reference", "host.md"), "utf8");
    assert.match(reference, /\| Model only \| bash, monitor, terminal, checkpoint, yield, exit \|/);
    assert.match(reference, /\| HTTP, human only \| budget/);
    const modelOnly = ["bash", "monitor", "terminal", "checkpoint", "yield", "exit"];
    const scopes: Record<string, string> = {};
    for (const [path, key, expected] of [
      ["tools", "tools", host.operations.filter(({ name }) => !modelOnly.includes(name))],
      ["ops", "operations", host.controls],
    ] as const) {
      const discovery = await request(agentToken, path);
      assert.equal(discovery.status, 200);
      const result = await discovery.json();
      assert.deepEqual(Object.keys(result).sort(), [key, "text"].sort());
      const entries: { name: string; description: string; parameters: unknown; callerScope: string }[] = result[key];
      assert.deepEqual(
        entries.map(({ name, description, parameters }) => ({ name, description, parameters })),
        JSON.parse(
          JSON.stringify(expected.map(({ name, description, parameters }) => ({ name, description, parameters }))),
        ),
      );
      for (const entry of entries) {
        assert.match(result.text, new RegExp(`^${entry.name} `, "m"));
        assert.equal(operationPath(entry.name), `/api/${path}/${entry.name}`);
        scopes[entry.name] = entry.callerScope;
      }
      for (const name of [...modelOnly, path === "tools" ? "budget" : "send"])
        assert.doesNotMatch(result.text, new RegExp(`^${name} `, "m"));
    }
    assert.equal(scopes.select, "Model or trajectory script");
    assert.equal(scopes.budget, "Human HTTP only");
    assert.equal(scopes.send, "Model or HTTP");
    const typo = await request(agentToken, "tools/sned", {});
    assert.equal(typo.status, 404);
    assert.match((await typo.json()).error, /^No HTTP tool sned; nearest of \d+: send, /);
    const search = await (await request(agentToken, "tools?q=SQlite")).json();
    assert.deepEqual(
      search.tools.map((entry: { name: string }) => entry.name),
      ["introspect"],
    );
    assert.deepEqual((await (await request(agentToken, "ops?q=SQlite")).json()).operations, []);
    for (const path of [
      "ops/send",
      "tools/budget",
      ...[...modelOnly, "workspace_sql", "create_task", "set_budget", "not-a-command"].flatMap((name) => [
        `tools/${name}`,
        `ops/${name}`,
      ]),
    ]) {
      for (const token of [agentToken, ownerToken]) {
        const response = await request(token, path, {});
        assert.equal(response.status, 404, path);
        assert.equal(typeof (await response.json()).error, "string");
      }
    }
    assert.equal((await request(agentToken, "tools?host=local")).status, 400);
    for (const query of ["host=local", "revision=stale"]) {
      const response = await request(agentToken, `tools/introspect?${query}`, { query: "SELECT 1" });
      assert.equal(response.status, 400, query);
    }
    assert.equal((await request(ownerToken, "tools/select", { timeout_ms: 1 })).status, 400);
    const wait = await request(agentToken, "tools/select", { timeout_ms: 1 });
    assert.equal(wait.status, 200);
    const result = (await wait.json()) as { text: string; reason: unknown };
    assert.deepEqual(result.reason, JSON.parse(result.text));
    assert.equal((await request(agentToken, "ops/budget", { name: "Mira", budget: {} })).status, 400);
    assert.equal((await request(ownerToken, "ops/budget", { name: "Mira", budget: {} })).status, 200);
    assert.equal((await request(agentToken, "ops/deadline", { name: "Mira", deadline: null })).status, 200);
    for (const name of ["task_join", "task_leave", "runs"]) {
      const response = await request(ownerToken, `tools/${name}`, name === "runs" ? {} : { task: 1 });
      assert.equal(response.status, 400, name);
    }
    const query = await request(agentToken, "tools/introspect", { query: "SELECT ? AS value", params: [42] });
    assert.equal(query.status, 200);
    assert.deepEqual(await query.json(), {
      text: '{"columns":["value"],"rows":[\n[42]\n]}',
      columns: ["value"],
      rows: [[42]],
    });
  } finally {
    await server.close();
    await host.stop();
  }
});

test("JSON discovery and revision-pinned calls use the same local names, including self-qualified paths", async () => {
  const state = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: 'printf %s "$APPLE_PI_TOKEN" > token' }), say("Ready.")],
  });
  const host = await startHost(state, work, faux);
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "Prepare the test caller.");
  await settled(host);
  const authorization = `Bearer ${readFileSync(join(work, "token"), "utf8")}`;
  const ops = (path: string, body?: string, accept = "Application/JSON; charset=utf-8") =>
    fetch(`${server.url}api/ops${path}`, {
      headers: { authorization, accept },
      ...(body === undefined ? {} : { method: "POST", body }),
    });
  const dir = join(state, "trajectories", host.store.requireTrajectory("Mira").id, "operations");
  mkdirSync(dir);
  writeFileSync(join(dir, "ask-clock.sh"), "#!/bin/sh\n# Show the sidereal time\ncat\n", { mode: 0o755 });
  await until(() => host.madeDescriptions("sidereal").length === 1, "local operation to be discovered");
  const expected = host.madeDescriptions("sidereal");
  const { revision } = expected[0]!;
  assert.equal(operationPath(expected[0]!.name), "/api/ops/ask-clock");
  const headers = { authorization, accept: "application/json" };
  const lookup = await fetch(`${server.url}api/tools?q=SIDEREAL`, { headers });
  assert.equal(lookup.status, 200);
  assert.deepEqual((await lookup.json()).tools, []);
  const misplaced = await fetch(`${server.url}api/tools/ask-clock`, { headers, method: "POST", body: "{}" });
  assert.equal(misplaced.status, 404);
  const alias = encodeURIComponent(peerAlias(standalonePeer())!);
  for (const path of ["?q=SIDEREAL", "?host=local", `?host=${alias}`]) {
    const response = await ops(path);
    assert.equal(response.status, 200);
    assert.deepEqual(((await response.json()) as { operations: unknown }).operations, expected);
  }
  for (const prefix of ["", "local/", `${alias}/`]) {
    const path = `/${prefix}ask-clock?revision=${revision}`;
    const result = await ops(path, '{"observer":"Ada"}');
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { text: '{"observer":"Ada"}', host: "local", name: "ask-clock", revision });
  }
  for (const path of [
    "/local/ask-clock?revision=stale",
    "/unavailable/ask-clock",
    "/ask-clock?host=unavailable",
    "/local/ask-clock?proposed_by=message:1",
    `/ask-clock?revision=${revision}&revision=stale`,
  ]) {
    const result = await ops(path, "{}");
    assert.equal(result.status, 400, path);
    assert.equal(typeof ((await result.json()) as { error: string }).error, "string");
  }
  assert.equal((await ops("/local/stop", "{}")).status, 404, "a qualified path cannot invoke a control");
  const plain = await ops("/ask-clock", "{}", "application/json;q=0, text/plain");
  assert.equal(await plain.text(), "{}\n");
  const invalid = await ops("/stop", "not JSON");
  assert.equal(invalid.status, 400);
  assert.equal(typeof ((await invalid.json()) as { error: string }).error, "string");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(host.call("Mira", "task_create", { title: "Cancelled" }, controller.signal), {
    name: "AbortError",
  });
  assert.equal(host.store.tasks().length, 0);
});

test("loopback returns durable identities and structured task and lifecycle results", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const token = await humanToken(server);
  async function invoke(name: string, params: object, namespace = "tools") {
    const response = await fetch(`${server.url}api/${namespace}/${name}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      body: JSON.stringify(params),
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  const { id: task, ref } = await invoke("task_create", { title: "Inspection" });
  const child = await invoke("task_create", { parent: task, title: "Witness" });
  const record = await invoke("observe", { body: "Observed.", subject: ref });
  assert.equal(record.ref, `observation:${record.id}`);
  const link = await invoke("link", { from: ref, relation: "records", to: record.ref });
  assert.equal(link.ref, `link:${link.id}`);
  const blocked = await invoke("task_status", { task, status: "blocked", reason: "Needs witness", refs: [link.ref] });
  assert.equal(blocked.reason, "Needs witness");
  assert.deepEqual(blocked.refs, [link.ref]);
  const closed = await invoke("task_status", { task, status: "closed", completion: "success" });
  assert.deepEqual(closed.openChildren, [{ id: child.id, title: "Witness", status: "draft" }]);
  assert.deepEqual(closed.openRequests, []);
  const { id, name, address } = await invoke("spawn", { name: "Ada", message: "" });
  for (const operation of ["stop", "retire"]) {
    const result = await invoke(operation, { names: [address] }, "ops");
    assert.deepEqual(result.agents, [{ id, name, address, host: "local" }]);
  }
});
