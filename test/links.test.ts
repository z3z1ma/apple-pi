import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { validateInstrument } from "../src/instruments/validate.ts";
import {
  call,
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

test("a link from an agent, the human and a script is found by an equality join on each end's kind and key; an end that names an agent keeps the agent's id", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const file = "file:/w/node_modules/@scope/parse.ts@sha256:ab12#L3-L9";
  const { faux } = scriptedProvider({
    Mira: [
      call("link", { from: "trajectory:kit", relation: "reviews", to: "task:1" }),
      call("bash", {
        command: `${toolCall("link")} '${JSON.stringify({ from: file, relation: "cites", to: "task:1" })}'`,
      }),
      say("Linked."),
    ],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  try {
    await host.call(null, "task_create", { title: "Parse markers" });
    await host.call(null, "spawn", { name: "Kit", message: "" });
    await send(host, "Mira", "Link the parser work.");
    await settled(host);
    await host.call(null, "link", { from: "HUMAN", relation: "approves", to: "task:1", note: "ship it" });
    await assert.rejects(
      host.call(null, "link", { from: "README.md", relation: "cites", to: "task:1" }),
      /README\.md is not a reference/,
    );

    assert.deepEqual(
      rows(
        stateDir,
        "SELECT l.relation, a.name, l.script_call_id IS NOT NULL FROM links l JOIN tasks t ON l.to_kind = 'task' AND l.to_key = t.id LEFT JOIN trajectories a ON a.id = l.author_id WHERE t.id = 1 ORDER BY l.id",
      ),
      [
        ["reviews", "Mira", 0],
        ["cites", "Mira", 1],
        ["approves", null, 0],
      ],
    );
    const kit = rows(stateDir, "SELECT id FROM trajectories WHERE name = 'Kit'")[0]![0];
    assert.deepEqual(
      rows(stateDir, `SELECT from_ref, from_kind, from_key, from_agent FROM links WHERE from_agent = '${kit}'`),
      [["trajectory:Kit", "trajectory", "Kit", kit]],
      "a name in other case stores the agent it names",
    );
    assert.deepEqual(
      rows(stateDir, "SELECT from_ref, relation, note FROM links WHERE from_kind = 'human' AND author_id IS NULL"),
      [["human", "approves", "ship it"]],
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT from_key, from_revision, from_fragment FROM links WHERE from_kind = 'file' AND from_key = '/w/node_modules/@scope/parse.ts'",
      ),
      [["/w/node_modules/@scope/parse.ts", "sha256:ab12", "L3-L9"]],
    );
  } finally {
    await host.stop();
    await server.close();
  }
});

test("a message records one cites link, by its sender, per reference it carries; the body is unchanged and a repeated send id records nothing", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const said =
    "See task:1 and `file:/w/a.ts@sha256:ab#L2-L3`. Also https://example.com/pr/7, trajectory:Nobody and task:1 again.";
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("send", { to: ["Kit"], message: said, id: "s1", quiet: true }),
      call("send", { to: ["Kit"], message: said, id: "s1", quiet: true }),
      say("Sent."),
    ],
    Kit: [say("Read.")],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await host.call(null, "task_create", { title: "Parse markers" });
    await host.call(null, "spawn", { name: "Kit", message: "" });
    await send(host, "Mira", "Tell Kit.");
    await settled(host);
    await send(host, "Kit", "Why these?\n\nReferences:\n- message:1\n- file:/w/b.ts@sha256:cd#L1-L1");
    await settled(host);

    assert.match(textOf(requests.Mira![2]!.at(-1)), /already accepted with this send ID/);
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT l.from_key, a.name, l.to_ref FROM links l LEFT JOIN trajectories a ON a.id = l.author_id WHERE l.relation = 'cites' ORDER BY l.id",
      ),
      [
        ["2", "Mira", "task:1"],
        ["2", "Mira", "file:/w/a.ts@sha256:ab#L2-L3"],
        ["2", "Mira", "https://example.com/pr/7"],
        ["3", null, "message:1"],
        ["3", null, "file:/w/b.ts@sha256:cd#L1-L1"],
      ],
    );
    assert.deepEqual(
      rows(
        stateDir,
        "SELECT m.id FROM messages m JOIN links l ON l.from_kind = 'message' AND l.from_key = m.id WHERE l.to_kind = 'task' AND l.to_key = '1'",
      ),
      [[2]],
      "what cites task 1 is an equality join",
    );
    assert.equal(
      requests.Kit![0]!.map(textOf).find((text) => text.startsWith("From: Mira")),
      `From: Mira · message 2\n\n${said}`,
      "the model reads the body as sent",
    );
  } finally {
    await host.stop();
  }
});

test("a monitored loop that reads introspect through the HTTP API wakes its idle agent when the human records an approval, and not before", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const ready = join(tempDir("apple-pi-work-"), "ready");
  const sql = {
    query: "SELECT count(*) FROM links WHERE relation = ? AND from_kind = ? AND to_kind = ? AND to_key = ?",
    params: ["approves", "human", "task", "1"],
  };
  // The first count is the rows as they are; only a change is a reason to wake.
  const command = `while :; do n=$(${toolCall("introspect")} '${JSON.stringify(sql)}' | grep '^\\['); if [ -z "$last" ]; then touch ${ready}; elif [ "$n" != "$last" ]; then echo "$n"; fi; last=$n; sleep 0.05; done`;
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("monitor", { command, wake: "lines" }),
      say("Watching for the approval."),
      say("Approved; starting the release."),
    ],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  try {
    await host.call(null, "task_create", { title: "Release" });
    await send(host, "Mira", "Wait for the human's approval of task 1.");
    await settled(host);
    await until(() => existsSync(ready), "the loop's first count");
    await host.call(null, "link", { from: "human", relation: "objects", to: "task:1" });
    await host.call(null, "link", { from: "trajectory:Mira", relation: "approves", to: "task:1" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(requests.Mira!.length, 2, "no wake for links the query does not count");

    await host.call(null, "link", { from: "human", relation: "approves", to: "task:1" });
    await until(() => requests.Mira!.length === 3, "the approval to wake Mira");
    await settled(host);
    assert.match(textOf(requests.Mira![2]!.at(-1)), /^Host: Process \d+ stdout: \[1\]$/);
    assert.equal(rows(stateDir, "SELECT count(*) FROM inferences")[0]![0], 3, "two runs and one wake");
  } finally {
    await host.stop();
    await server.close();
  }
});

test("the review queue an agent writes now is requests without a verdict from their reviewer, read with equality joins", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const spec = readFileSync(join(import.meta.dirname, "fixtures", "views", "review-queue.json"), "utf8");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const parser = "file:/w/parser.ts@sha256:aa";
  const lexer = "file:/w/lexer.ts@sha256:bb";
  try {
    const { data } = JSON.parse(spec);
    assert.ok(validateInstrument(spec).ok);
    assert.doesNotMatch(
      data.waiting.sql,
      /\b(LIKE|GLOB|instr|substr|printf|format|replace)\b|\|\|/i,
      "no text matching and no string building",
    );
    const queue = async () =>
      JSON.parse((await host.call(null, "introspect", { query: data.waiting.sql })).text).rows.map(
        ([, title, status, facts, ref]: unknown[]) => [title, status, facts, ref],
      );

    await host.call(null, "spawn", { name: "Kit", message: "" });
    await host.call("Mira", "link", {
      from: parser,
      relation: "review-requested",
      to: "trajectory:Kit",
      note: "Parser rewrite",
    });
    await host.call("Mira", "link", {
      from: parser,
      relation: "review-requested",
      to: "human",
      note: "Parser rewrite",
    });
    await host.call("Mira", "link", { from: lexer, relation: "review-requested", to: "trajectory:kit" });
    await host.call("Kit", "link", { from: "trajectory:Kit", relation: "approves", to: lexer });
    await host.call("Mira", "link", {
      from: "trajectory:Kit",
      relation: "approves",
      to: parser,
      note: "Mira speaks for Kit; it is not Kit's verdict",
    });
    await host.call("Kit", "link", { from: "trajectory:Kit", relation: "approves", to: "file:/w/parser.ts@sha256:a0" });
    assert.deepEqual(await queue(), [
      ["Parser rewrite", "Kit", "Mira", parser],
      ["Parser rewrite", "human", "Mira", parser],
    ]);

    await host.call(null, "link", { from: "human", relation: "objects", to: parser, note: "the slice is unclamped" });
    await host.call("Kit", "link", { from: "trajectory:Kit", relation: "approves", to: parser });
    assert.deepEqual(await queue(), []);
  } finally {
    await host.stop();
  }
});

test("explicit send refs preserve exact attachment text, atomically cite parsed targets and never rewrite the body", async () => {
  const state = tempDir("apple-pi-state-");
  const refs = [
    "jira:PI-7@v2#comment-9",
    "file:/w/a path.ts@sha256:ab#L1-L9",
    "task:1@sha256:cd#section",
    "trajectory:kit",
  ];
  const body = "Please review task:1@sha256:cd#section.\n";
  const { faux, requests } = scriptedProvider({ Kit: [say("Read.")] });
  const host = await startHost(state, tempDir("apple-pi-work-"), faux);
  try {
    await host.call(null, "task_create", { title: "Handoff" });
    await host.call(null, "spawn", { name: "Kit", message: "" });
    const result = await host.call("Mira", "send", { to: ["Kit"], wake: true, message: body, refs, id: "handoff" });
    await settled(host);
    const id = Number(result.ref?.split(":")[1]);
    assert.deepEqual(rows(state, `SELECT body, refs FROM messages WHERE id=${id}`), [[body, JSON.stringify(refs)]]);
    assert.deepEqual(
      rows(state, `SELECT to_ref, to_key, to_revision, to_fragment FROM links WHERE from_key='${id}' ORDER BY id`),
      [
        [refs[0], "PI-7", "v2", "comment-9"],
        [refs[1], "/w/a path.ts", "sha256:ab", "L1-L9"],
        [refs[2], "1", "sha256:cd", "section"],
        ["trajectory:Kit", "Kit", null, null],
      ],
    );
    assert.equal(
      requests.Kit![0]!.map(textOf).find((text) => text.startsWith("From: Mira")),
      `From: Mira · message ${id}\n\n${body}\n\nReferences:\n${refs.map((ref) => `- ${ref}`).join("\n")}`,
    );
    assert.equal(
      (
        await host.call("Mira", "send", {
          to: ["Kit"],
          message: "Changed",
          refs: ["concept:other"],
          id: "handoff",
          quiet: true,
        })
      ).ref,
      result.ref,
    );
    await assert.rejects(
      host.call("Mira", "send", { to: ["Kit"], message: "Bad", refs: ["not a reference"] }),
      /not a reference/,
    );
    assert.deepEqual(rows(state, `SELECT count(*) FROM messages WHERE body IN ('Changed','Bad')`), [[0]]);
    const calls = rows(state, "SELECT result_json, is_error FROM script_calls WHERE name='send' ORDER BY id");
    assert.deepEqual(JSON.parse(calls[0]![0]), result);
    assert.equal(JSON.parse(calls[1]![0]).ref, result.ref);
    assert.match(JSON.parse(calls[2]![0]).error, /not a reference/);
  } finally {
    await host.stop();
  }
});
