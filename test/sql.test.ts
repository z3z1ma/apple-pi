import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  alive,
  call,
  descendants,
  humanToken,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

const forever = "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT count(*) FROM c";
const queries = () => descendants(/src\/reader\.ts/);

test("a query that never ends blocks no one, and ends with its client, its trajectory's stop or its host's stop", async () => {
  const { faux } = scriptedProvider({ Mira: [call("introspect", { query: forever }), say("never reached")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const token = await humanToken(server);
  const post = (query: string, signal?: AbortSignal) =>
    fetch(`${server.url}api/tools/introspect`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      body: JSON.stringify({ query }),
      ...(signal ? { signal } : {}),
    });
  try {
    await send(host, "Mira", "Count.");
    const [mira] = await until(() => queries().length === 1 && queries(), "Mira's query to run");
    assert.ok(mira !== undefined);
    const client = new AbortController();
    const human = post(forever, client.signal).catch(() => "gone");
    const [mine] = await until(
      () => queries().length === 2 && queries().filter((pid) => pid !== mira),
      "the human's query to run",
    );
    assert.ok(mine !== undefined);
    assert.equal(
      (await fetch(`${server.url}api/state`, { headers: { authorization: `Bearer ${token}` } })).status,
      200,
      "the host answers while they run",
    );
    assert.match(
      ((await (await post("SELECT name FROM trajectories")).json()) as { text: string }).text,
      /\["Mira"\]/,
      "and another query",
    );

    client.abort();
    assert.equal(await human, "gone");
    await until(() => !alive(mine), "the human's query to end with its client");

    await host.stopTrajectory("Mira");
    await until(() => !alive(mira), "Mira's query to end with her stop");
    assert.equal(host.state().trajectories[0]!.state, "idle");

    const last = host.call(null, "introspect", { query: forever }).catch((error: Error) => error);
    await until(() => queries().length === 1, "the last query to run");
    await host.stop();
    assert.equal(queries().length, 0, "host stop ended it");
    assert.ok((await last) instanceof Error);
  } finally {
    await server.close();
    for (const pid of queries()) process.kill(pid, "SIGKILL");
  }
});

test("a query cannot write another file; the schema stays readable", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const sql = async (query: string) => JSON.parse((await host.call(null, "introspect", { query })).text);
  const copy = join(tempDir("apple-pi-copy-"), "copy.db");
  try {
    await assert.rejects(sql(`VACUUM INTO '${copy}'`), /not authorized|denied/);
    await assert.rejects(sql(`ATTACH '${copy}' AS other`), /not authorized|denied/);
    assert.equal(existsSync(copy), false);
    assert.ok((await sql("SELECT name FROM sqlite_schema WHERE name = 'commands'")).rows.length === 1);
    assert.ok((await sql("PRAGMA table_info(commands)")).rows.length > 0);
  } finally {
    await host.stop();
  }
});

test("a result too long for an agent is cut for the agent and saved whole; the human gets it whole and nothing is saved", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const query = "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 2500) SELECT x FROM n";
  try {
    assert.equal(JSON.parse((await host.call(null, "introspect", { query })).text).rows.length, 2500);
    assert.equal(existsSync(join(stateDir, "queries")), false);
    const cut = (await host.call("Mira", "introspect", { query })).text;
    const file = /the whole result is in (\S+)\]$/.exec(cut)![1]!;
    assert.equal(JSON.parse(readFileSync(file, "utf8")).rows.length, 2500);
  } finally {
    await host.stop();
  }
});

test("each inference's readings are columns an agent reads with introspect, paired with the response it got, a fork's first included", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "echo hi" }), say("Done.")],
    Inez: [say("Forked.")],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const sql = async (query: string) => JSON.parse((await host.call("Mira", "introspect", { query })).text).rows;
  try {
    await send(host, "Mira", "Go.");
    await settled(host);
    const cut = rows(
      stateDir,
      "SELECT e.id FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE t.name = 'Mira' AND e.role = 'assistant' ORDER BY e.seq DESC LIMIT 1",
    )[0]![0];
    await host.call(null, "fork", { name: "Inez", from: "Mira", entry: cut, message: "Go on." });
    await settled(host);
    const responses = rows(
      stateDir,
      `SELECT t.name, e.id, json_extract(e.entry, '$.message.usage.input'), json_extract(e.entry, '$.message.usage.output'), json_extract(e.entry, '$.message.usage.cacheRead'),
         json_extract(e.entry, '$.message.usage.cacheWrite'), json_extract(e.entry, '$.message.usage.cost.total')
       FROM entries e JOIN trajectories t ON t.id = e.trajectory_id WHERE e.role = 'assistant' ORDER BY t.created_at, e.seq`,
    );
    const readings = await sql(
      "SELECT name, response_entry_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost, model, effort, seconds >= 0 FROM inference_readings ORDER BY inference_id",
    );
    assert.equal(readings.length, 3);
    assert.deepEqual(
      readings.map((r: unknown[]) => r.slice(0, 7)),
      responses,
    );
    assert.deepEqual(new Set(readings.map((r: unknown[]) => r.slice(7).join(" "))), new Set(["faux/faux-1 off 1"]));
  } finally {
    await host.stop();
  }
});

test("HTTP introspection is read-only and cannot be committed as proposals", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  try {
    const token = await humanToken(server);
    const post = (query: string, suffix = "") =>
      fetch(`${server.url}api/tools/introspect${suffix}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        body: JSON.stringify({ query }),
      });
    const read = await post("SELECT 42 AS answer");
    assert.equal(read.status, 200);
    assert.deepEqual(JSON.parse((await read.json()).text), { columns: ["answer"], rows: [[42]] });
    assert.equal((await post("DELETE FROM tasks")).status, 400);
    const proposal = await post("SELECT 1", "?proposed_by=message:1");
    assert.equal(proposal.status, 400);
    assert.match((await proposal.json()).error, /A view does not propose introspect/);
    assert.deepEqual(rows(stateDir, "SELECT count(*) FROM script_calls"), [[0]]);
  } finally {
    await host.stop();
    await server.close();
  }
});

test("trajectory HTTP JSON queries return full structured cells without model truncation or script-call records", async () => {
  const state = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const tokenPath = join(work, "token");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: `printenv APPLE_PI_TOKEN > ${tokenPath}` }), say("Ready.")],
  });
  const host = await startHost(state, work, faux);
  const server = await serve(host, 0, () => {});
  try {
    await send(host, "Mira", "Ready the script.");
    await settled(host);
    const token = readFileSync(tokenPath, "utf8").trim();
    const post = async (query: string, accept?: string) =>
      fetch(`${server.url}api/tools/introspect`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, ...(accept ? { accept } : {}) },
        body: JSON.stringify({ query }),
      });
    const query =
      "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<2500) SELECT x AS v, x AS v FROM n";
    const response = await post(query, "application/json");
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.columns, ["v", "v"]);
    assert.equal(result.rows.length, 2500);
    assert.deepEqual(result.rows.at(-1), [2500, 2500]);
    assert.equal(existsSync(join(state, "queries")), false);
    const special = await (
      await post("SELECT 9223372036854775807, x'00ff', 1e999, NULL, '{\"blob\":\"abcd\"}'", "application/json")
    ).json();
    assert.deepEqual(special.rows, [
      [{ integer: "9223372036854775807" }, { blob: "AP8=" }, { real: "Infinity" }, null, '{"blob":"abcd"}'],
    ]);
    assert.match(await (await post(query)).text(), /the whole result is in /);
    assert.deepEqual(rows(state, "SELECT count(*) FROM script_calls"), [[0]]);
  } finally {
    await host.stop();
    await server.close();
  }
});

test("introspect supports RE2 search, capture and global replacement on the isolated reader", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const sql = async (query: string, params: string[] = []) =>
    JSON.parse((await host.call(null, "introspect", { query, params })).text).rows;
  try {
    assert.deepEqual(
      await sql(
        `WITH samples(s) AS (VALUES ('ID:42'), ('none'), (NULL))
      SELECT s REGEXP ?, regexp_extract(s, '[0-9]+'), regexp_extract(s, 'ID:([0-9]+)', 1) FROM samples`,
        ["(?i)^id:"],
      ),
      [
        [1, "42", "42"],
        [0, null, null],
        [null, null, null],
      ],
    );
    assert.deepEqual(
      await sql(`SELECT regexp_replace('a1 b2', '([a-z])([0-9])', '$2$1$$'),
      regexp_replace('😀', '', '-'), regexp_replace(NULL, '.', ''), regexp_extract('b', '(a)?b', 1)`),
      [["1a$ 2b$", "-😀-", null, null]],
    );
    await assert.rejects(sql("SELECT 'a' REGEXP '(?=a)'"), /error parsing regexp/);
    await assert.rejects(sql("SELECT regexp_extract('a', 'a', 1)"), /capture group/);
    await assert.rejects(sql("SELECT 'a' REGEXP ?", ["a".repeat(4097)]), /4096/);
    await assert.rejects(sql("SELECT regexp_replace(printf('%3000s',''), ' ', printf('%3000s',''))"), /result exceeds/);
    assert.deepEqual(await sql("SELECT ? NOT REGEXP '^(a+)+$'", ["a".repeat(50000) + "!"]), [[1]]);
  } finally {
    await host.stop();
  }
});
