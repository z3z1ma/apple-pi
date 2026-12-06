import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { serve } from "../src/server.ts";
import type { Timeline } from "../src/ui/api.ts";
import { call, contextPath, humanToken, say, scriptedProvider, send, settled, startHost, tempDir, until } from "./harness.ts";

// A session with a start, a failed command, a stack edit followed by another inference, a checkpoint and a fork.
async function session() {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(
    join(work, "trim.cjs"),
    `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8"));
fs.writeFileSync(f, JSON.stringify(s.map((m) => m.role === "toolResult" && JSON.stringify(m.content).includes("NOISE") ? { ...m, content: [{ type: "text", text: "Summary: it failed." }] } : m)));`,
  );
  const { faux } = scriptedProvider({
    Mira: [
      call("start", { name: "Sol", message: "Review the parser." }),
      call("bash", { command: "echo NOISE; exit 2", expect: "success" }),
      call("bash", (messages) => ({ command: `node trim.cjs ${contextPath(messages)}` })),
      say("Trimmed."),
    ],
    Sol: [say("On it.")],
    Kit: [say("Forked.")],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "Fix the parser.");
  await settled(host);
  await host.checkpoint(join(tempDir("apple-pi-checkpoint-"), "ck"));
  const failed = host.entries("Mira").find(({ entry }) => (entry as any).message?.isError)!;
  await host.call(null, "fork", { name: "Kit", from: "Mira", entry: failed.entry.id, message: "Review from the failure." });
  await settled(host);
  return { host, server, stateDir, failed };
}

test("the timeline read holds exactly the session's timed records, with owners, ordered times and the fork's parent entry", async () => {
  const { host, server, failed } = await session();
  try {
    const token = await humanToken(server);
    const read = (await (await fetch(`${server.url}api/timeline`, { headers: { authorization: `Bearer ${token}` } })).json()) as Timeline;
    const id = (name: string) => read.trajectories.find((t) => t.name === name)!.id;
    const ordered = (times: string[]) => assert.deepEqual(times, [...times].sort(), "times are in order");

    assert.deepEqual(read.trajectories.map((t) => t.name), ["Mira", "Sol", "Kit"]);
    const sol = read.trajectories.find((t) => t.name === "Sol")!;
    assert.equal(sol.started_by, id("Mira"));
    const startEntry = read.entries.find((e) => e.trajectory_id === id("Mira") && e.seq === sol.start_seq)!;
    assert.equal(startEntry.calls, "start", "the start connector leaves Mira at the entry that called start");
    const kit = read.trajectories.find((t) => t.name === "Kit")!;
    assert.equal(kit.parent_id, id("Mira"));
    assert.equal(kit.parent_seq, failed.seq, "the fork leaves Mira at the failed entry");
    assert.equal(kit.started_by, null);

    assert.ok(read.entries.every((e) => e.trajectory_id !== id("Kit") || e.seq > failed.seq), "a fork's read holds only its own entries");
    for (const t of read.trajectories) ordered(read.entries.filter((e) => e.trajectory_id === t.id).map((e) => e.at));

    const [failedCommand, trim] = read.commands;
    assert.equal(read.commands.length, 2);
    assert.deepEqual([failedCommand.trajectory_id, failedCommand.state, failedCommand.exit_code, failedCommand.mismatch], [id("Mira"), "exited", 2, 1]);
    assert.equal(read.entries.find((e) => e.call_id === failedCommand.call_id)?.id, failed.entry.id, "the failed command's result is the fork entry");
    assert.equal(trim.exit_code, 0);
    ordered([failedCommand.queued_at, failedCommand.started_at!, failedCommand.ended_at!, trim.queued_at]);

    const edits = read.stack_versions.filter((v) => v.origin === "edit");
    assert.equal(edits.length, 1);
    assert.equal(edits[0].trajectory_id, id("Mira"));
    const mira = read.inferences.filter((i) => i.trajectory_id === id("Mira"));
    assert.equal(mira.length, 4);
    ordered(mira.map((i) => i.created_at));
    const [before, after] = [mira.findLast((i) => i.created_at < edits[0].created_at)!, mira.find((i) => i.created_at > edits[0].created_at)!];
    assert.equal(after.stack_version_id, edits[0].id, "the inference after the edit sent the edited stack");
    assert.ok(mira.every((i) => i.context > 0));

    assert.deepEqual(
      read.messages.map((m) => [m.sender_id, m.line, m.deliveries.map((d) => d.trajectory_id)]),
      [
        [null, "Fix the parser.", [id("Mira")]],
        [id("Mira"), "Review the parser.", [id("Sol")]],
        [null, "Review from the failure.", [id("Kit")]],
      ],
    );
    assert.ok(read.messages.every((m) => m.deliveries.every((d) => d.seq !== null)), "every message arrived at an entry");
    ordered(read.messages.map((m) => m.created_at));

    assert.equal(read.checkpoints.length, 1);
    assert.ok(read.checkpoints[0].created_at > edits[0].created_at && read.checkpoints[0].created_at < kit.created_at);
    assert.deepEqual(read.hosts.map((h) => [h.id, h.stop]), [[host.state().host.id, null]]);
    assert.deepEqual(read.script_calls, []);
  } finally {
    await host.stop();
    await server.close();
  }
});

test("the time band opens a selected entry in the record, forks from it, and compares the stack around an edit", async () => {
  const { host, server, failed } = await session();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".timeband.medium .tb-plot").waitFor();
    const origin = new URL(server.url).origin;
    await page.goto(`${origin}/t/Mira`);
    const band = page.locator(".timeband.compact");

    await band.locator('.tb-lane[data-lane="Mira"]').waitFor();
    await band.locator('.tb-mark[data-kind="command"].fail').click();
    await page.waitForURL((url) => url.searchParams.get("entry") === failed.entry.id);
    await page.locator(".log .entry.highlight", { hasText: "exit 2" }).waitFor();
    await band.locator(`.tb-play[data-entry="${failed.entry.id}"]`).waitFor();

    await band.locator(".tb-play button", { hasText: `Fork from #${failed.seq}` }).click();
    const form = page.locator("#timeline-fork");
    await form.getByText(`entries #0–#${failed.seq}`).waitFor();
    await form.locator("input[name=name]").fill("Tess");
    await form.locator("button", { hasText: "Create the fork" }).click();
    const tess = await until(() => host.state().trajectories.find((t) => t.name === "Tess"), "the fork Tess");
    assert.deepEqual([tess.parent, tess.parent_seq], ["Mira", failed.seq], "the fork's parent entry is the selected entry");
    await page.waitForURL(`${origin}/t/Tess`);

    await page.goto(`${origin}/t/Mira`);
    await band.locator('.tb-mark[data-kind="edit"]').click();
    await band.locator(".tb-play button", { hasText: "Compare stack" }).click();
    const removed = page.locator('.panel .cmp-row[data-change="removed"] .cmp-cell');
    await removed.waitFor();
    assert.equal(await removed.count(), 1);
    assert.match(await removed.innerText(), /bash result[\s\S]*NOISE/);
    assert.equal(await removed.locator(".cmp-preview").evaluate((el) => getComputedStyle(el).textDecorationLine), "line-through");
    const added = page.locator('.panel .cmp-row[data-change="new"] .cmp-cell.new');
    assert.match(await added.innerText(), /Summary: it failed\./);
    await page.locator(".panel .cmp-fold", { hasText: "unchanged" }).first().click();
    const kept = page.locator('.panel .cmp-row[data-change="same"]');
    assert.ok((await kept.count()) >= 3, "the system prompt, the human's message and the start call are unchanged");
    assert.equal(await kept.locator(".cmp-preview").first().evaluate((el) => getComputedStyle(el).textDecorationLine), "none");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
