import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import type { Message } from "@earendil-works/pi-ai";
import { chromium } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, humanToken, rows, say, scriptedProvider, send, settled, startHost, tempDir, textOf, type Step } from "./harness.ts";

test("tasks, sends with attention and links are host records that SQL observes", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const repo = tempDir("apple-pi-work-");
  const markerDir = join(tempDir("apple-pi-outside-"), "marker");
  let fetches = 0;
  const probe = createServer((_request, response) => (fetches++, response.end()));
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const slack = `http://127.0.0.1:${(probe.address() as AddressInfo).port}/archives/C1/p1`;
  const pr = "https://github.com/acme/app/pull/5";
  const design = `file:${markerDir}/design.md@sha256:1111`;

  const value = (query: string) => rows(stateDir, query)[0]?.[0];
  const sent = (sendId: string) => value(`SELECT id FROM messages WHERE send_id = '${sendId}'`) as number;
  const outstanding = () => rows(stateDir, "SELECT id FROM messages m WHERE is_request AND NOT EXISTS (SELECT 1 FROM messages d WHERE d.answers = m.id) ORDER BY id").flat();

  const scripts: Record<string, Step[]> = {
    Mira: [
      call("create_task", { title: "Find the marker bug", path: markerDir }),
      call("create_task", { title: "Write the repro", parent: 1 }),
      call("work_on", { task: 1 }),
      call("start", { name: "Ada", message: "Stand by." }),
      call("link", { from: "task:1", relation: "requested-by", to: slack }),
      call("link", { from: "concept:marker-assumption", relation: "derived-from", to: slack }),
      call("link", { from: design, relation: "assumes", to: "concept:marker-assumption" }),
      call("link", { from: "task:1", relation: "implements", to: design }),
      call("link", { from: pr, relation: "addresses", to: "task:1", note: "durable PR identity" }),
      call("link", { from: "git:3f2a1c9", relation: "observed-revision-of", to: pr }),
      say("Mira ready."),
    ],
    Ada: [say("Standing by.")],
    Sol: [call("work_on", { task: 1 }), say("Joined.")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, repo, faux);
  const inferences = (name: string) => requests[name]?.length ?? 0;
  const lastResult = (name: string, back = 1) => requests[name].at(-back)!.at(-1) as Message & { isError?: boolean };

  try {
    await host.call(null, "start", { name: "Sol", message: "" });
    await send(host, "Mira", "Begin.");
    await settled(host);

    // Creation provisions directories and assigns no one; a parent is part-of only.
    assert.deepEqual(rows(stateDir, "SELECT id, dir, parent_id, status FROM tasks ORDER BY id"), [
      [1, markerDir, null, "draft"],
      [2, join(stateDir, "tasks", "2"), 1, "draft"],
    ]);
    assert.ok(existsSync(markerDir) && existsSync(join(stateDir, "tasks", "2")));
    assert.deepEqual(rows(stateDir, "SELECT task_id, t.name FROM participation p JOIN trajectories t ON t.id = p.trajectory_id"), [[1, "Mira"]]);
    const workOnEntry = value("SELECT e.entry FROM focus f JOIN entries e ON e.trajectory_id = f.trajectory_id AND e.seq = f.start_seq") as string;
    assert.match(workOnEntry, /"name":"work_on"/, "the focus span starts at the entry that called work_on");

    // Links are attributed to author and source entry and cause no fetch, delivery or task change.
    const linkEntry = JSON.parse(value("SELECT e.entry FROM links l JOIN entries e ON e.id = l.source_entry_id WHERE l.id = 5") as string);
    assert.deepEqual(linkEntry.message.content.find((block: any) => block.type === "toolCall").arguments, { from: pr, relation: "addresses", to: "task:1", note: "durable PR identity" });
    assert.deepEqual(rows(stateDir, "SELECT DISTINCT t.name FROM links l JOIN trajectories t ON t.id = l.author_id"), [["Mira"]]);
    assert.equal(fetches, 0);
    assert.equal(value("SELECT count(*) FROM deliveries"), 2, "only Begin and Ada's start message were delivered");
    assert.equal(value("SELECT count(*) FROM task_status"), 0);
    assert.equal(inferences("Sol"), 0);

    // A join records a quiet notice for other participants without waking them.
    const miraBefore = inferences("Mira");
    await send(host, "Sol", "Join task 1.");
    await settled(host);
    assert.equal(inferences("Mira"), miraBefore, "Mira is not woken by the notice");
    assert.deepEqual(rows(stateDir, "SELECT d.reason, d.wake, d.entry_id FROM deliveries d JOIN messages m ON m.id = d.message_id WHERE m.kind = 'notice'"), [["participant", 0, null]]);

    // One request with one responder and a copy; a retried send ID records one message.
    scripts.Sol.push(
      call("send", { task: 1, request: "Mira", to: ["Ada"], message: "Which marker file?", id: "ask" }),
      call("send", { task: 1, request: "Mira", to: ["Ada"], message: "Which marker file?", id: "ask" }),
      say("Asked."),
    );
    scripts.Mira.push(call("send", { task: 1, message: "Looking into it." }), say("Replied."));
    scripts.Ada.push(call("send", () => ({ answers: sent("ask"), task: 1, message: "It is .ready" })), say("Tried."));
    await send(host, "Sol", "Ask Mira.");
    await settled(host);
    const ask = sent("ask");
    assert.match(textOf(lastResult("Sol")), new RegExp(`Message ${ask} was already accepted`));
    assert.equal(value("SELECT count(*) FROM messages WHERE body = 'Which marker file?'"), 1);
    assert.deepEqual(rows(stateDir, `SELECT t.name, d.reason FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id WHERE message_id = ${ask} ORDER BY t.name`), [["Ada", "to"], ["Mira", "responder"]]);
    const miraWoken = requests.Mira[miraBefore].slice(-2).map(textOf);
    assert.match(miraWoken[0], /^Host: Notice from Sol · message \d+ · task 1: Sol joined\.$/, "the earlier quiet notice arrives first, at Mira's next turn");
    assert.match(miraWoken[1], new RegExp(`^From: Sol · message ${ask} · task 1 · response needed from Mira\n\nWhich marker file\\?`));
    assert.equal(miraWoken.filter((text) => text.includes("Which marker file?")).length, 1);
    assert.equal(lastResult("Ada").isError, true, "a copy cannot answer the request");
    assert.match(textOf(lastResult("Ada")), /Only the named responder/);
    assert.deepEqual(outstanding(), [ask], "an ordinary reply and a copy's attempt leave the request outstanding");

    // Another responder's request is answered separately.
    scripts.Ada.push(
      call("send", { task: 1, request: "Sol", message: "Do you have logs?", id: "logs" }),
      call("link", () => ({ from: "link:5", relation: "disputes", to: "git:3f2a1c9", note: "the PR moved on" })),
      say("Asked Sol."),
    );
    scripts.Sol.push(call("send", () => ({ answers: sent("logs"), task: 1, message: "No logs." })), say("Answered."));
    await send(host, "Ada", "Ask Sol for logs.");
    await settled(host);
    assert.deepEqual(outstanding(), [ask], "answering another request does not answer Mira's");

    // Leaving, even by the last participant, does not close the task; closing is explicit.
    scripts.Sol.push(call("leave_task", { task: 1 }), call("work_on", { task: 2 }), say("Left."));
    await send(host, "Sol", "Leave task 1.");
    await settled(host);
    scripts.Mira.push(
      call("leave_task", { task: 1 }),
      call("workspace_sql", { query: "SELECT status, (SELECT count(*) FROM participation WHERE task_id = 1 AND left_at IS NULL) FROM tasks WHERE id = 1" }),
      call("set_task_status", { task: 1, status: "closed", outcome: "Marker is .ready; see repro.txt" }),
      say("Closed."),
    );
    await send(host, "Mira", "Wrap up task 1.");
    await settled(host);
    assert.deepEqual(JSON.parse(textOf(lastResult("Mira", 2))).rows, [["draft", 0]]);
    assert.equal(textOf(lastResult("Mira")), `Task 1 is closed. Requests without disposition: message:${ask} (response needed from Mira).`);
    assert.deepEqual(rows(stateDir, "SELECT body, (SELECT count(*) FROM deliveries WHERE message_id = m.id) FROM messages m WHERE kind = 'notice' ORDER BY id DESC LIMIT 1"), [
      ["Status closed: Marker is .ready; see repro.txt", 0],
    ]);

    // A late request reaches the last closer quietly and does not reopen the task.
    const miraClosed = inferences("Mira");
    scripts.Ada.push(call("send", { task: 1, request: "Sol", message: "Can you rerun on main?", id: "late" }), say("Asked."));
    scripts.Sol.push(say("Will do."));
    await send(host, "Ada", "Ask Sol to rerun.");
    await settled(host);
    assert.equal(value("SELECT status FROM tasks WHERE id = 1"), "closed");
    assert.equal(inferences("Mira"), miraClosed);
    assert.deepEqual(rows(stateDir, `SELECT t.name, d.reason, d.wake, d.entry_id IS NULL FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id WHERE message_id = ${sent("late")} ORDER BY t.name`), [
      ["Mira", "closer", 0, 1],
      ["Sol", "responder", 1, 0],
    ]);

    // The explicit disposition answers the request; reopening keeps the earlier close and disposition.
    scripts.Mira.push(
      call("send", () => ({ answers: sent("ask"), task: 1, message: "The marker is .ready." })),
      call("set_task_status", { task: 1, status: "ready" }),
      call("work_on", { task: 1 }),
      say("Reopened."),
    );
    await send(host, "Mira", "Answer Sol and reopen.");
    await settled(host);
    const miraNext = requests.Mira[miraClosed].slice(-2).map(textOf);
    assert.match(miraNext[0], /response needed from Sol\n\nCan you rerun on main\?/, "the late request arrives at Mira's next turn, in order");
    assert.equal(miraNext[1], "Answer Sol and reopen.");
    assert.deepEqual(outstanding(), [sent("late")]);
    assert.deepEqual(rows(stateDir, "SELECT s.status, s.outcome, t.name FROM task_status s JOIN trajectories t ON t.id = s.changed_by WHERE task_id = 1 ORDER BY s.id"), [
      ["closed", "Marker is .ready; see repro.txt", "Mira"],
      ["ready", null, "Mira"],
    ]);
    assert.equal(value(`SELECT body FROM messages WHERE answers = ${ask}`), "The marker is .ready.");

    // Two agents race an atomic ready-and-unoccupied pickup; the loser keeps its focus and can join later.
    const focusOf = (name: string) => value(`SELECT f.task_id FROM focus f JOIN trajectories t ON t.id = f.trajectory_id WHERE t.name = '${name}' AND f.ended_at IS NULL`);
    host.call(null, "create_task", { title: "Ship the fix" });
    await host.call(null, "set_task_status", { task: 3, status: "ready" });
    const prior = { Mira: focusOf("Mira"), Sol: focusOf("Sol") };
    assert.deepEqual(prior, { Mira: 1, Sol: 2 });
    for (const name of ["Mira", "Sol"]) scripts[name].push(call("work_on", { task: 3, pickup: true }), say("Tried pickup."));
    await Promise.all([send(host, "Mira", "Pick up task 3."), send(host, "Sol", "Pick up task 3.")]);
    await settled(host);
    const winners = rows(stateDir, "SELECT t.name FROM participation p JOIN trajectories t ON t.id = p.trajectory_id WHERE task_id = 3").flat() as ("Mira" | "Sol")[];
    assert.equal(winners.length, 1);
    const [winner] = winners;
    const loser = winner === "Mira" ? "Sol" : "Mira";
    assert.equal(focusOf(winner), 3);
    assert.equal(focusOf(loser), prior[loser], "the loser keeps its previous focus");
    assert.equal(lastResult(loser).isError, true);
    assert.match(textOf(lastResult(loser)), /not ready and unoccupied; nothing changed/);
    const boundary = rows(stateDir, `SELECT f.end_seq, e.entry FROM focus f JOIN trajectories t ON t.id = f.trajectory_id JOIN entries e ON e.trajectory_id = f.trajectory_id AND e.seq = f.end_seq WHERE t.name = '${winner}' AND f.task_id = ${prior[winner]} AND f.ended_at IS NOT NULL ORDER BY f.id DESC LIMIT 1`)[0];
    assert.match(boundary[1] as string, /"pickup":true/, "the focus change ends the previous span at the pickup entry");
    scripts[loser].push(call("work_on", { task: 3 }), say("Joined."));
    await send(host, loser, "Join task 3 anyway.");
    await settled(host);
    assert.equal(value("SELECT count(*) FROM participation WHERE task_id = 3 AND left_at IS NULL"), 2);

    // Incoming, outgoing and multi-hop link queries, joined with host facts.
    assert.deepEqual(rows(stateDir, "SELECT relation, to_ref FROM links WHERE from_ref = 'task:1' ORDER BY id"), [["requested-by", slack], ["implements", design]]);
    assert.deepEqual(rows(stateDir, "SELECT from_ref, relation FROM links WHERE to_ref = 'task:1'"), [[pr, "addresses"]]);
    const trail = rows(stateDir, `WITH RECURSIVE trail(ref) AS (SELECT 'task:1' UNION SELECT l.to_ref FROM links l JOIN trail ON l.from_ref = trail.ref) SELECT ref FROM trail`).flat();
    assert.deepEqual(trail.sort(), [design, "concept:marker-assumption", slack, "task:1"].sort());
    assert.deepEqual(rows(stateDir, `SELECT l.relation, p.name FROM links l JOIN trajectories a ON a.id = l.author_id JOIN trajectories p ON p.id = a.started_by WHERE l.from_ref = 'link:5'`), [["disputes", "Mira"]]);
    assert.deepEqual(
      rows(stateDir, `SELECT DISTINCT f.task_id FROM links l JOIN entries e ON e.trajectory_id = l.author_id AND e.id = l.source_entry_id
            JOIN focus f ON f.trajectory_id = l.author_id AND e.seq >= f.start_seq AND (f.end_seq IS NULL OR e.seq <= f.end_seq)
            JOIN trajectories t ON t.id = l.author_id WHERE t.name = 'Mira'`),
      [[1]],
      "Mira's links were all authored while she was focused on task 1",
    );
    assert.equal(fetches, 0);
  } finally {
    await host.stop();
    probe.close();
  }
});

test("the human can be a request's responder; the request stays open in host state until the human answers it", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const pending = () => rows(stateDir, "SELECT id FROM messages WHERE is_request")[0][0] as number;
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("send", { request: "human", message: "May I delete build/?" }),
      call("send", () => ({ answers: pending(), message: "Yes." })),
      say("Asked."),
      say("Deleting."),
    ],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    await send(host, "Mira", "Ask before deleting.");
    await settled(host);
    const request = pending();
    assert.equal(textOf(requests.Mira[1].at(-1)), `Accepted message ${request} for the human.`);
    assert.deepEqual(host.state().requests.map((r) => [r.sender, r.body]), [["Mira", "May I delete build/?"]]);
    assert.deepEqual(rows(stateDir, `SELECT is_request, responder_id, (SELECT count(*) FROM deliveries WHERE message_id = m.id) FROM messages m WHERE id = ${request}`), [[1, null, 0]]);
    assert.match(textOf(requests.Mira[2].at(-1)), new RegExp(`^Only the named responder can answer request ${request}\\.`), "the sender cannot answer its own request to the human");

    const answer = await host.call(null, "send", { answers: request, message: "Yes, delete it." });
    assert.match(answer.text, /^Accepted message \d+ for Mira \(wakes\)\.$/, "the answer goes to the request's sender");
    await settled(host);
    assert.match(textOf(requests.Mira[3].at(-1)), new RegExp(`^From: human · message \\d+ · answers request ${request}\n\nYes, delete it\\.$`));
    assert.deepEqual(host.state().requests, [], "an answered request leaves host state");
    await assert.rejects(host.call(null, "send", { broadcast: true, message: "To all?" }), /^Error: A broadcast needs a task\.$/);
  } finally {
    await host.stop();
  }
});

test("the web view lists tasks from host state and writes through the same host operations", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const dir = join(tempDir("apple-pi-outside-"), "ui-task");
  const requestId = () => rows(stateDir, "SELECT id FROM messages WHERE is_request")[0][0] as number;
  const scripts: Record<string, Step[]> = {
    Mira: [call("work_on", { task: 1 }), say("On it."), call("send", () => ({ answers: requestId(), message: "Yes, it is fixed." })), say("Answered.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(server.launch());
    await host.call(null, "create_task", { title: "Check the marker", body: "The marker moved after the last build.\n", path: dir });
    await page.locator('nav .go-to .row[data-place="tasks"]').click();
    await page.locator('.task-line[data-id="1"][data-status=draft]', { hasText: "Check the marker" }).waitFor();
    await page.locator('.task-line[data-id="1"] > .t').click();
    await page.locator(".task-bar h1", { hasText: /^Check the marker$/ }).waitFor();
    await page.locator(`.task-bar .fact-line .path[title="${dir}"]`).waitFor();
    assert.ok(existsSync(dir));

    assert.equal(await page.locator("form.status-form select").inputValue(), "draft", "the control shows the task's state");
    await page.selectOption("form.status-form select", "ready");
    await page.locator('nav .go-to .row[data-place="tasks"] .count', { hasText: /^1$/ }).waitFor();
    await page.locator(".task-bar .status-fact", { hasText: /^set ready by you/ }).waitFor();

    await send(host, "Mira", "Work on task 1.");
    await settled(host);
    await page.locator(".participants .participant", { hasText: "Mira" }).locator(".focus").waitFor();

    // A request prints whom it asks and, once answered, the message that answered it.
    await host.call(null, "send", { task: 1, request: "Mira", message: "Is the marker fixed?" });
    await settled(host);
    const answer = rows(stateDir, "SELECT id FROM messages WHERE answers IS NOT NULL")[0][0];
    await page.locator(".task-message", { hasText: "Is the marker fixed?" }).locator(".request", { hasText: `request to Mira · answered by m${answer}` }).waitFor();

    await page.fill("form.composer textarea", "Note for the record.");
    await page.click("form.composer button.send");
    await page.locator(".task-messages", { hasText: "Note for the record." }).waitFor();
    await page.locator(".task-messages", { hasText: "→ no one (task record)" }).waitFor();

    await page.selectOption("form.status-form select", "closed");
    assert.equal(await page.locator("form.status-form input[name=outcome]").inputValue(), "Closed by the human", "closing fills the obvious outcome");
    await page.fill("form.status-form input[name=outcome]", "  ");
    assert.equal(await page.locator("form.status-form button.primary").isDisabled(), true, "an empty outcome closes nothing");
    assert.deepEqual(rows(stateDir, "SELECT status FROM tasks"), [["ready"]]);
    await page.fill("form.status-form input[name=outcome]", "Checked by hand");
    await page.click("form.status-form button.primary");
    await page.locator(".task-bar .status-fact", { hasText: /^closed by you/ }).waitFor();
    await page.locator(".task-messages", { hasText: "Status closed: Checked by hand" }).waitFor();
    await page.locator(".task-bar .status-fact", { hasText: /^closed by you at [\d:]+: Checked by hand$/ }).waitFor();
    assert.deepEqual(rows(stateDir, "SELECT status, outcome, changed_by FROM task_status ORDER BY id"), [["ready", null, null], ["closed", "Checked by hand", null]]);
    assert.deepEqual(rows(stateDir, "SELECT d.reason, d.wake FROM deliveries d JOIN messages m ON m.id = d.message_id WHERE m.body LIKE 'Status closed%'"), [["participant", 0]]);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a task is its directory: create_task writes task.md from body or leaves it empty, keeps one already there, and takes a one-line title", async () => {
  const work = tempDir("apple-pi-work-");
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  try {
    const body = "# Markers\n\n- [ ] scan the input\n- [ ] report the byte\n";
    const full = await host.call(null, "create_task", { title: "Parse markers", body });
    const first = join(stateDir, "tasks", "1");
    assert.equal(full.text, `Created task 1. Its directory is ${first}; its description is ${first}/task.md (4 lines).`);
    assert.equal(readFileSync(join(first, "task.md"), "utf8"), body);
    const empty = await host.call(null, "create_task", { title: "  Ship it  " });
    assert.match(empty.text, /\/tasks\/2\/task\.md \(empty\)\.$/);
    assert.equal(readFileSync(join(stateDir, "tasks", "2", "task.md"), "utf8"), "");

    const kept = join(work, "kept");
    mkdirSync(kept);
    writeFileSync(join(kept, "task.md"), "Written before.\n");
    assert.equal((await host.call(null, "create_task", { title: "Adopt", path: kept })).text, `Created task 3. Its directory is ${kept}; its description is ${kept}/task.md (1 line).`);
    assert.equal(readFileSync(join(kept, "task.md"), "utf8"), "Written before.\n");
    await assert.rejects(host.call(null, "create_task", { title: "Clobber", path: kept, body: "New." }), { message: `${kept}/task.md already exists; nothing was done.` });
    await assert.rejects(host.call(null, "create_task", { title: "Two\nlines" }), { message: "A task's title is one line; its detail goes in body or task.md." });
    await assert.rejects(host.call(null, "create_task", { title: " " }), { message: "A task needs a title." });
    assert.deepEqual(rows(stateDir, "SELECT id, title FROM tasks ORDER BY id"), [[1, "Parse markers"], [2, "Ship it"], [3, "Adopt"]]);
  } finally {
    await host.stop();
  }
});

test("set_task_title is a model tool; the task page shows the title, task.md as it is rewritten, its directory, its files and its links both ways, live", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "marker");
  const outside = tempDir("apple-pi-outside-");
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("work_on", { task: 1 }),
      say("On it."),
      call("set_task_title", { task: 1, title: "Fix the marker for good" }),
      say("Retitled."),
      call("bash", { command: `printf '# Plan\\n\\nAfter **the last build**.\\n' > ${dir}/task.md` }),
      say("Rewrote."),
    ],
    Sol: [call("work_on", { task: 1 }), say("On it.")],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await host.call(null, "create_task", { title: "Fix the marker", body: "It moved after:\n\n- the last build\n", path: dir });
    await host.call(null, "create_task", { title: "Ship the release" });
    mkdirSync(join(dir, "notes"));
    writeFileSync(join(dir, "notes", "a.txt"), "first note\n");
    writeFileSync(join(dir, "big.log"), "x".repeat(2048));
    symlinkSync(outside, join(dir, "out"));
    await send(host, "Mira", "Work on task 1.");
    await host.call(null, "start", { name: "Sol", message: "Work on task 1." });
    await settled(host);
    await host.call("Mira", "link", { from: "task:1", relation: "depends-on", to: "task:2", note: "The release carries the fix." });
    await host.call(null, "link", { from: "trajectory:Sol", relation: "reviews", to: "task:1" });

    const page = await browser.newPage();
    await page.goto(server.launch());
    await page.locator('nav .go-to .row[data-place="tasks"]').click();
    await page.locator('.task-line[data-id="1"] > .t').click();
    await page.locator(".task-bar h1", { hasText: /^Fix the marker$/ }).waitFor();
    await page.locator(`.task-bar .fact-line .path[title="${dir}"]`).waitFor();
    await page.locator(".task-description li", { hasText: /^the last build$/ }).waitFor();

    const side = (direction: string, relation: string) =>
      page.locator(`.task-links [data-side="${direction}"] .link-group`, { has: page.locator(".relation", { hasText: new RegExp(`^${relation}$`) }) }).locator(".link-row");
    await side("from", "depends-on").filter({ hasText: "Ship the release" }).filter({ hasText: "The release carries the fix." }).filter({ hasText: "Mira" }).waitFor();
    await side("to", "reviews").filter({ hasText: "Sol" }).filter({ hasText: "you" }).waitFor();
    await host.call("Sol", "link", { from: "task:1", relation: "touches", to: "https://example.com/marker" });
    await side("from", "touches").filter({ hasText: "https://example.com/marker" }).filter({ hasText: "Sol" }).waitFor();

    await send(host, "Mira", "Retitle it.");
    await settled(host);
    assert.equal(textOf(requests.Mira[3].at(-1)), "Task 1 is titled Fix the marker for good.");
    await page.locator(".task-bar h1", { hasText: /^Fix the marker for good$/ }).waitFor();
    const notice = rows(stateDir, "SELECT m.id, m.body, s.name FROM messages m JOIN trajectories s ON s.id = m.sender_id WHERE m.kind = 'notice' AND m.body LIKE 'Title changed%'");
    assert.deepEqual(notice.map(([, body, sender]) => [body, sender]), [["Title changed from “Fix the marker” to “Fix the marker for good”.", "Mira"]]);
    assert.deepEqual(rows(stateDir, `SELECT t.name, d.reason, d.wake FROM deliveries d JOIN trajectories t ON t.id = d.trajectory_id WHERE d.message_id = ${notice[0][0]}`), [["Sol", "participant", 0]]);
    await assert.rejects(host.call(null, "set_task_title", { task: 1, title: "Fix the marker for good" }), { message: "Task 1 already has this title; nothing changed." });
    await assert.rejects(host.call(null, "set_task_title", { task: 1, title: "Fix\nit" }), { message: "A task's title is one line; its detail goes in body or task.md." });

    await send(host, "Mira", "Rewrite the description.");
    await settled(host);
    await page.locator(".task-description h1", { hasText: /^Plan$/ }).waitFor();
    await page.locator(".task-description strong", { hasText: /^the last build$/ }).waitFor();

    await page.locator(".tabs.instruments button", { hasText: /^Files$/ }).click();
    await page.locator('.file-row[data-dir] .name', { hasText: /^notes\/$/ }).waitFor();
    assert.deepEqual(await page.locator(".file-row .name").allInnerTexts(), ["notes/", "big.log", "out", "task.md"], "folders first, one level");
    await page.locator(".file-row", { hasText: "big.log" }).locator(".size", { hasText: "2.0 KB" }).waitFor();
    await page.locator(".file-row .name", { hasText: /^notes\/$/ }).click();
    await page.locator(".file-row .name", { hasText: /^a\.txt$/ }).click();
    await page.locator(".file-place .panel-title", { hasText: /^a\.txt$/ }).waitFor();

    const token = await humanToken(server);
    const level = (path: string) => fetch(`${server.url}api/tasks/1/files?${new URLSearchParams({ path })}`, { headers: { authorization: `Bearer ${token}` } });
    assert.deepEqual(((await (await level(join(dir, "notes"))).json()) as any).entries.map((e: any) => e.name), ["a.txt"]);
    for (const path of [outside, join(dir, ".."), join(dir, "out")]) {
      const refused = await level(path);
      assert.equal(refused.ok, false, path);
      assert.match(((await refused.json()) as { error: string }).error, /is in no task directory/, path);
    }
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
