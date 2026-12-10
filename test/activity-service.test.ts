import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  call,
  rows,
  say,
  scriptedProvider,
  serve,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
  type Step,
} from "./harness.ts";

const recipe = join(import.meta.dirname, "..", "examples", "activity");
const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
const shell = (...args: string[]) => args.map(quote).join(" ");

test("collector stdout wakes Triage after commit; restart replays unreviewed work without duplicate routing", async () => {
  const state = tempDir("activity-state-"),
    work = tempDir("activity-work-");
  const inbox = join(work, "inbox.sqlite"),
    config = join(work, "config.json");
  const gh = join(work, "gh"),
    preload = join(work, "fixture.mjs");
  const fixture = join(work, "notification.json"),
    replayed = join(work, "returned");
  const notification = {
    id: "42",
    repository: { full_name: "fictional/agenda" },
    subject: { type: "Issue", title: "Meeting agenda" },
    unread: true,
    reason: "subscribed",
  };
  // An executable fixture, not the installed GitHub CLI. All fetch calls in the
  // collector process are intercepted, and unexpected requests fail closed.
  writeFileSync(
    gh,
    '#!/bin/sh\ncase "$*" in\n  "api user --jq .login") echo synthetic;;\n  "auth token --hostname github.com --user synthetic") echo fixture-token;;\n  *) exit 1;;\nesac\n',
    { mode: 0o755 },
  );
  writeFileSync(
    preload,
    `import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input));
    if (u.href==='https://api.github.com/user' && init.headers.Authorization==='Bearer fixture-token') return Response.json({login:'synthetic'});
    if (u.origin !== 'https://api.github.com' || u.pathname !== '/notifications' || init.method !== 'GET') throw Error('unexpected fixture request');
    const path = ${JSON.stringify(fixture)};
    if (!existsSync(path)) writeFileSync(path, JSON.stringify({ ...${JSON.stringify(notification)}, updated_at: new Date(Date.parse(u.searchParams.get('before')) - 1000).toISOString().replace('.000Z', 'Z') }));
    const n = JSON.parse(readFileSync(path, 'utf8'));
    const eligible = n.updated_at >= u.searchParams.get('since') && n.updated_at < u.searchParams.get('before');
    if (eligible) appendFileSync(${JSON.stringify(replayed)}, 'x');
    return Response.json(eligible ? [n] : []);
  };\n`,
  );
  writeFileSync(
    config,
    JSON.stringify({
      inbox,
      intervalMs: 1000,
      retentionDays: 30,
      sources: {
        github: {
          sourceKey: "synthetic-github",
          policyVersion: "fixture-v1",
          initialCutoff: new Date(Date.now() - 60_000).toISOString(),
          approvedUntil: new Date(Date.now() + 300_000).toISOString(),
          account: "synthetic",
          gh,
          pageSize: 10,
          maxPages: 2,
          timeoutMs: 5000,
        },
      },
    }),
  );
  const query = (sql: string) => {
    if (!existsSync(inbox)) return [];
    const db = new DatabaseSync(inbox, { readOnly: true, timeout: 5000 });
    try {
      return db.prepare(sql).all();
    } finally {
      db.close();
    }
  };
  const review = (command: string, arg: string) =>
    call("bash", { command: shell(process.execPath, join(recipe, "review-queue.ts"), inbox, command, arg) });
  const items = () => query("SELECT source_key,event_id,revision FROM items");
  const id = () => {
    const { source_key, event_id, revision } = items()[0]!;
    return (
      "activity:" +
      createHash("sha256")
        .update(JSON.stringify([source_key, event_id, revision]))
        .digest("hex")
    );
  };
  const routed = () => rows(state, "SELECT send_id,sender_id,body FROM messages WHERE send_id IS NOT NULL");
  const routeText = () => `Consider local meeting agenda summary for ${JSON.stringify(items()[0])}.`;
  const route = call("send", (messages) => {
    const output = textOf(messages.at(-1));
    assert.match(output, /Meeting agenda/);
    for (const key of Object.values(items()[0]!))
      assert.ok(output.includes(String(key)), "review CLI listed the exact committed revision");
    return { id: id(), to: ["Coordinator"], wake: true, message: routeText() };
  });
  const checkWake =
    (kind: string): Step =>
    (messages) => {
      assert.match(textOf(messages.at(-1)), new RegExp(`stdout: activity: 1 ${kind} github item`));
      assert.equal(items().length, 1, "the wake must observe the committed revision");
      return review("list", "100")(messages);
    };
  const scripts: Record<string, Step[]> = {
    Mira: [],
    Triage: [checkWake("new"), route, say("Simulated interruption before review acknowledgement.")],
    Coordinator: [say("Local work received.")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  let host = await startHost(state, work, faux),
    server = await serve(host, 0, () => {});
  try {
    await host.call(null, "start", { name: "Triage", message: "" });
    await host.call(null, "start", { name: "Coordinator", message: "" });
    const owner = host.state().trajectories.find((t) => t.name === "Triage")!;
    const services = join(state, "trajectories", owner.id, "services");
    mkdirSync(services, { recursive: true });
    writeFileSync(
      join(services, "github"),
      `#!/bin/sh\nexec ${shell(process.execPath, "--import", preload, join(recipe, "collect.ts"), config, "github")}\n`,
      { mode: 0o755 },
    );
    await until(() => routed().length === 1 && requests.Coordinator?.length === 1, "routing");
    await settled(host);
    assert.deepEqual(routed(), [[id(), owner.id, routeText()]]);
    assert.equal(query("SELECT * FROM review_dispositions").length, 0);
    assert.match(textOf(requests.Coordinator![0]!.at(-1)), /Consider local meeting agenda/);

    await host.stop();
    await server.close();
    scripts.Triage!.push(
      checkWake("unreviewed"),
      route,
      (messages) => {
        assert.match(textOf(messages.at(-1)), /already accepted/);
        return review(
          "record",
          JSON.stringify({ ...items()[0], disposition: "consider", note: "Local summary routed to Coordinator" }),
        )(messages);
      },
      say("Reviewed."),
    );
    host = await startHost(state, work, faux);
    server = await serve(host, 0, () => {});
    await until(() => query("SELECT * FROM review_dispositions").length === 1, "review acknowledgement");
    await settled(host);
    const count = requests.Triage!.length,
      polls = Number(query("SELECT poll_count FROM sources")[0]!.poll_count);
    await until(() => Number(query("SELECT poll_count FROM sources")[0]!.poll_count) >= polls + 3, "quiet polls");
    assert.equal(requests.Triage!.length, count, "no review or duplicate-poll wakes");
    assert.equal(requests.Coordinator!.length, 1);
    assert.equal(items().length, 1);
    assert.ok(readFileSync(replayed, "utf8").length >= 2, "overlap returned the same provider revision more than once");
    assert.deepEqual(routed(), [[id(), owner.id, routeText()]]);
    assert.deepEqual(
      query("SELECT disposition FROM review_dispositions").map((r) => r.disposition),
      ["consider"],
    );
    assert.deepEqual(
      query("SELECT error_code FROM sources").map((r) => r.error_code),
      [null],
    );
    assert.equal(requests.Mira, undefined, "service wakes only its owner");
    assert.deepEqual(rows(state, "SELECT body FROM messages WHERE kind='watcher' ORDER BY id"), [
      ["activity: 1 new github item(s)"],
      ["activity: 1 unreviewed github item(s)"],
    ]);
  } finally {
    await host.stop();
    await server.close();
  }
});
