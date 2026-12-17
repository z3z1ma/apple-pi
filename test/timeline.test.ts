import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { Timeline } from "../src/ui/api.ts";
import { burst, EARLY, LATE } from "./burst.ts";
import {
  call,
  contextPath,
  humanToken,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

// A session with a start, a failed command, a stack edit followed by another inference, a checkpoint and a fork.
async function session() {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(
    join(work, "trim.cjs"),
    `const fs = require("fs"); const f = process.argv[2]; const s = JSON.parse(fs.readFileSync(f, "utf8"));
fs.writeFileSync(f, JSON.stringify(s.map((m) => m.role === "toolResult" && JSON.stringify(m.content).includes("NOISE") ? { ...m, content: [{ type: "text", text: "Summary: it failed." }] } : m)));`,
  );
  // Sol ends its run without a word to Mira only after Mira's run, so the fact wakes Mira for a run of its own.
  let review!: () => void;
  const reviewed = new Promise<void>((resolve) => (review = resolve));
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("spawn", { name: "Sol", message: "Review the parser." }),
      call("bash", { command: "echo NOISE; exit 2", expect: "success" }),
      call("bash", (messages) => ({ command: `node trim.cjs ${contextPath(messages)}` })),
      say("Trimmed."),
      say("Read Sol's reply."),
    ],
    Sol: [async () => (await reviewed, fauxAssistantMessage("On it."))],
    Kit: [say("Forked.")],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "Fix the parser.");
  await until(
    () => requests.Mira?.length === 4 && host.state().trajectories.find((t) => t.name === "Mira")!.state === "idle",
    "Mira's run",
  );
  review();
  await until(() => requests.Mira?.length === 5, "the fact about Sol to wake Mira");
  await settled(host);
  await host.checkpoint(join(tempDir("apple-pi-checkpoint-"), "ck"));
  const failed = host.entries("Mira").find(({ entry }) => (entry as any).message?.isError)!;
  await host.call(null, "fork", {
    name: "Kit",
    from: "Mira",
    entry: failed.entry.id,
    message: "Review from the failure.",
  });
  await settled(host);
  return { host, server, stateDir, failed };
}

test("the timeline read holds exactly the session's timed records, with owners, ordered times and the fork's parent entry", async () => {
  const { host, server, failed } = await session();
  try {
    const token = await humanToken(server);
    const read = (await (
      await fetch(`${server.url}api/timeline`, { headers: { authorization: `Bearer ${token}` } })
    ).json()) as Timeline;
    const id = (name: string) => read.trajectories.find((t) => t.name === name)!.id;
    const ordered = (times: string[]) => assert.deepEqual(times, [...times].sort(), "times are in order");

    assert.deepEqual(
      read.trajectories.map((t) => t.name),
      ["Mira", "Sol", "Kit"],
    );
    const sol = read.trajectories.find((t) => t.name === "Sol")!;
    assert.equal(sol.started_by, id("Mira"));
    const startEntry = read.entries.find((e) => e.trajectory_id === id("Mira") && e.seq === sol.start_seq)!;
    assert.equal(startEntry.calls, "spawn", "the start connector leaves Mira at the entry that called spawn");
    const kit = read.trajectories.find((t) => t.name === "Kit")!;
    assert.equal(kit.parent_id, id("Mira"));
    assert.equal(kit.parent_seq, failed.seq, "the fork leaves Mira at the failed entry");
    assert.equal(kit.started_by, null);

    assert.ok(
      read.entries.every((e) => e.trajectory_id !== id("Kit") || e.seq > failed.seq),
      "a fork's read holds only its own entries",
    );
    for (const t of read.trajectories) ordered(read.entries.filter((e) => e.trajectory_id === t.id).map((e) => e.at));

    const commands = host.store.commands("Mira");
    const [failedCommand, trim] = commands;
    assert.equal(commands.length, 2);
    assert.ok(failedCommand && trim);
    assert.deepEqual([failedCommand.state, failedCommand.exit_code, failedCommand.mismatch], ["exited", 2, 1]);
    assert.equal(
      read.entries.find((e) => e.call_id === failedCommand.call_id)?.id,
      failed.entry.id,
      "the failed command's result is the fork entry",
    );
    assert.equal(trim.exit_code, 0);
    ordered([failedCommand.queued_at, failedCommand.started_at!, failedCommand.ended_at!, trim.queued_at]);

    const edits = read.stack_versions.filter((v) => v.origin === "edit");
    assert.equal(edits.length, 1);
    assert.equal(edits[0]!.trajectory_id, id("Mira"));
    const mira = read.inferences.filter((i) => i.trajectory_id === id("Mira"));
    assert.equal(mira.length, 5);
    ordered(mira.map((i) => i.created_at));
    const after = mira.find((i) => i.created_at > edits[0]!.created_at)!;
    assert.equal(after.stack_version_id, edits[0]!.id, "the inference after the edit sent the edited stack");
    assert.ok(mira.every((i) => i.context > 0));

    assert.deepEqual(
      read.messages.map((m) => [m.sender_id, m.line, m.deliveries.map((d) => d.trajectory_id)]),
      [
        [null, "Fix the parser.", [id("Mira")]],
        [id("Mira"), "Review the parser.", [id("Sol")]],
        [null, "Review from the failure.", [id("Kit")]],
      ],
    );
    assert.ok(
      read.messages.every((m) => m.deliveries.every((d) => d.seq !== null)),
      "every message arrived at an entry",
    );
    ordered(read.messages.map((m) => m.created_at));

    assert.equal(read.checkpoints.length, 1);
    assert.ok(
      read.checkpoints[0]!.created_at > edits[0]!.created_at && read.checkpoints[0]!.created_at < kit.created_at,
    );
    assert.deepEqual(
      read.hosts.map((h) => [h.id, h.stop]),
      [[host.state().host.id, null]],
    );
    assert.deepEqual(read.script_calls, []);
  } finally {
    await host.stop();
    await server.close();
  }
});

test("a narrow score still includes earlier open work, but not older completed work or future failures", async () => {
  const { host, stateDir, server } = await session();
  const db = new DatabaseSync(join(stateDir, "workspace.db"));
  try {
    const from = Date.now() + 60_000;
    const to = from + 1_000;
    const mira = host.store.trajectory("Mira")!.id;
    db.prepare(
      "UPDATE inferences SET stop_reason=NULL WHERE id=(SELECT max(id) FROM inferences WHERE trajectory_id=?)",
    ).run(mira);
    const insert = db.prepare(`INSERT INTO script_calls (trajectory_id,name,arguments,is_error,seq,created_at)
      VALUES (?,?,'{}',1,0,?)`);
    for (const [name, at] of [
      ["early", from - 1],
      ["start", from],
      ["end", to],
      ["late", to + 1],
    ] as const)
      insert.run(mira, name, new Date(at).toISOString());
    db.prepare("UPDATE stack_versions SET created_at=? WHERE origin='edit'").run(new Date(from).toISOString());
    const score = host.store.score({ from, to }, 100, 1);
    assert.equal(score.working, true);
    assert.deepEqual(
      score.runs.map((r) => [r.lane, r.from, r.count]),
      [["Mira", from, 1]],
    );
    assert.deepEqual(
      score.marks.filter((m) => m.kind === "fail").map((m) => m.label),
      ["agent start failed", "agent end failed"],
    );
    assert.equal(score.marks.filter((m) => m.kind === "edit").length, 1);
  } finally {
    db.close();
    await host.stop();
    await server.close();
  }
});

test("a slow score request coalesces resizes and refreshes the latest width even after failure", async () => {
  const { host, server } = await session();
  const browser = await launchBrowser();
  const gate = Promise.withResolvers<void>();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const widths: number[] = [];
    await page.route("**/api/score?*", async (route) => {
      widths.push(Number(new URL(route.request().url()).searchParams.get("buckets")));
      if (widths.length > 1) return route.continue();
      await gate.promise;
      await route.fulfill({ status: 503, body: "unavailable" });
    });
    await page.goto(server.launch());
    await until(() => widths.length, "the first score request");
    for (const width of [1200, 1000, 800]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(
        () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      );
    }
    assert.equal(widths.length, 1);
    gate.resolve();
    await page.locator('.score .t-lane[data-lane="Mira"]').waitFor({ state: "attached" });
    assert.equal(widths.length, 2);
    assert.ok(widths[1]! <= 800 && widths[1]! < widths[0]!);
  } finally {
    gate.resolve();
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the score is on every view; a failure tick and the full view's lanes open the entry hover names; the playhead forks and compares", async () => {
  const { host, server, failed } = await session();
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    const origin = new URL(server.url).origin;
    const score = page.locator(".score");
    await score.locator('.t-lane[data-lane="Mira"]').waitFor({ state: "attached" });
    const height = (await score.boundingBox())!.height;
    for (const path of ["/t/Sol", "/timeline"]) {
      await page.goto(origin + path);
      await score.locator(".time-svg").waitFor();
    }

    await page.goto(`${origin}/t/Sol`);
    await score.locator(`.t-mark.t-fail[data-entry="${failed.entry.id}"]`).click();
    await page.waitForURL((url) => url.pathname === "/agent/Mira" && url.searchParams.get("entry") === failed.entry.id);
    await page.locator(".log .entry.highlight", { hasText: "exit 2" }).waitFor();
    await page.goto(`${origin}/t/Sol`);
    await score.locator(".time-svg").focus();
    await page.keyboard.press("ArrowRight");
    await score.locator(".time-tip .kbd", { hasText: "Enter" }).waitFor();
    assert.equal(
      await score.locator(".time-tip").getAttribute("data-entry"),
      failed.entry.id,
      "the first mark is the failure",
    );
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.searchParams.get("entry") === failed.entry.id);

    await page.goto(`${origin}/timeline`);
    const lanes = page.locator(".time-full .time-svg");
    await lanes.locator('.t-lane[data-lane="Mira"]').waitFor({ state: "attached" });
    await page.setViewportSize({ width: 390, height: 844 });
    const time = page.locator(".timeline-view");
    const window = time.getByRole("combobox", { name: "Time window" });
    assert.ok(
      (await window.boundingBox())!.y < (await lanes.boundingBox())!.y,
      "the range control comes before the lanes",
    );
    await time.locator(".time-name").getByText("Mira", { exact: true }).waitFor();
    assert.ok(await time.evaluate((el) => el.scrollWidth <= el.clientWidth), "the plot fits its pane");
    assert.equal(await lanes.evaluate((el) => getComputedStyle(el).touchAction), "pan-y pinch-zoom");
    await page.setViewportSize({ width: 1440, height: 900 });
    await until(async () => (await lanes.boundingBox())!.width > 500, "the plot to fit the wider pane");
    const box = (await lanes.boundingBox())!;
    const mira = (await lanes.locator('.t-lane[data-lane="Mira"] .t-work').boundingBox())!;
    for (const fraction of [0.2, 0.45, 0.7]) {
      const point = { x: mira.x + mira.width * fraction, y: mira.y };
      await page.mouse.move(0, 0);
      await page.locator(".time-full .time-tip").waitFor({ state: "detached" });
      await page.mouse.move(point.x, point.y);
      const named = await page.locator(".time-full .time-tip").getAttribute("data-entry");
      assert.ok(named, "the hover names an entry");
      await page.mouse.click(point.x, point.y);
      await page.locator(`.time-play[data-entry="${named}"]`).waitFor();
    }
    assert.equal((await lanes.boundingBox())!.height, box.height, "the playhead does not change the lanes");

    await lanes.locator(`.t-mark.t-fail[data-entry="${failed.entry.id}"]`).click();
    await page.locator(`.time-play[data-entry="${failed.entry.id}"]`).waitFor();
    await page.locator(".time-play button", { hasText: `Fork from #${failed.seq}` }).click();
    const form = page.locator("#timeline-fork");
    await form.getByText(`entries #0–#${failed.seq}`).waitFor();
    await form
      .getByText(`The fork gets the history through #${failed.seq} and shares the working directory as it is now.`)
      .waitFor();
    await form.locator("input[name=name]").fill("Tess");
    await form.locator("button", { hasText: "Create the fork" }).click();
    const tess = await until(() => host.state().trajectories.find((t) => t.name === "Tess"), "the fork Tess");
    assert.deepEqual(
      [tess.parent, tess.parent_seq],
      ["Mira", failed.seq],
      "the fork's parent entry is the selected entry",
    );
    await page.waitForURL(`${origin}/agent/Tess`);
    await score.locator('.t-lane[data-lane="Tess"]').waitFor({ state: "attached" });
    assert.equal(
      (await score.boundingBox())!.height,
      height,
      "the score keeps its height when a trajectory is added: the lanes share it",
    );

    await page.goto(`${origin}/timeline`);
    await lanes.locator('.t-mark[data-kind="edit"]').click();
    await page.locator(".time-play button", { hasText: "Compare stack" }).click();
    const removed = page.locator('.panel .cmp-row[data-change="removed"] .cmp-cell');
    await removed.waitFor();
    assert.equal(await removed.count(), 1);
    assert.match(await removed.innerText(), /bash result[\s\S]*NOISE/);
    assert.equal(
      await removed.locator(".cmp-preview").evaluate((el) => getComputedStyle(el).textDecorationLine),
      "line-through",
    );
    const added = page.locator('.panel .cmp-row[data-change="new"] .cmp-cell.new');
    assert.match(await added.innerText(), /Summary: it failed\./);
    await page.locator(".panel .cmp-fold", { hasText: "unchanged" }).first().click();
    const kept = page.locator('.panel .cmp-row[data-change="same"]');
    assert.ok((await kept.count()) >= 3, "the system prompt, the human's message and the spawn call are unchanged");
    assert.equal(
      await kept
        .locator(".cmp-preview")
        .first()
        .evaluate((el) => getComputedStyle(el).textDecorationLine),
      "none",
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

// Script short turns independently of real worker startup and scheduling delays. Each
// clock read advances one millisecond; only the scripted offsets create idle breaks.
async function scriptedTime<T>(ago: () => number, work: () => Promise<T>) {
  const Real = Date;
  let tick = Real.now();
  const now = () => tick++ - ago();
  globalThis.Date = class extends Real {
    constructor(...a: []) {
      if (a.length) super(...a);
      else super(now());
    }
    static override now = now;
  } as DateConstructor;
  try {
    return await work();
  } finally {
    globalThis.Date = Real;
  }
}

// A first stretch three hours ago in which Ada asks the human, then a second stretch now: the host's clock is shifted
// for the first one only.
async function idleSession() {
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "echo one" }), say("Done."), say("Again.")],
    Ada: [call("send", { request: "human", message: "May I rotate the token?" }), say("Asked."), say("Thanks.")],
  });
  const host = await scriptedTime(
    () => 185 * 60_000,
    async () => {
      const first = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
      await send(first, "Mira", "Look at the scanner.");
      await first.call(null, "spawn", { name: "Ada", message: "Check the deploy." });
      await settled(first);
      return first;
    },
  );
  await send(host, "Mira", "Go on.");
  await settled(host);
  return { host, server: await serve(host, 0, () => {}) };
}

test("the score draws worked time: an idle stretch is one break with its length, a wait is drawn until answered, a mark opens its entry, a drag sets the range and names keep their lanes", async () => {
  const { host, server } = await idleSession();
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    const origin = new URL(server.url).origin;
    const score = page.locator(".score");
    await score.locator('.t-lane[data-lane="Mira"]').waitFor({ state: "attached" });

    await score.locator(".t-break").first().waitFor();
    const idle = await score.locator(".t-break text").allTextContents();
    assert.match(idle[0]!, /^idle 20h$/, "the quiet start of the trailing day is folded");
    assert.ok(idle.includes("idle 3h"));
    assert.ok(idle.length <= 3, "beside it only the leading and trailing idle stretches");

    const wait = score.locator(".t-mark.t-wait.t-open");
    assert.equal(await wait.count(), 1);
    await score.locator('.t-lane[data-lane="human"] .t-wait-line.t-open').waitFor({ state: "attached" });
    const asked = await wait.getAttribute("data-entry");
    await wait.click();
    await page.waitForURL((url) => url.pathname === "/agent/Ada" && url.searchParams.get("entry") === asked);

    const plot = (await score.locator(".time-svg").boundingBox())!;
    const drag = async (box: { x: number; y: number; width: number; height: number }, a: number, b: number) => {
      await page.mouse.move(box.x + box.width * a, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * b, box.y + box.height / 2, { steps: 8 });
      await page.mouse.up();
    };
    const range = () => new URL(page.url()).searchParams.get("range")!.split("-").map(Number);
    await drag(plot, 0.5, 0.8);
    await page.waitForURL((url) => url.pathname === "/timeline" && url.searchParams.has("range"));
    const [from, to] = range();
    assert.ok(from !== undefined && to !== undefined);
    assert.ok(from < to);
    assert.equal(await page.getByRole("combobox", { name: "Time window" }).inputValue(), "custom");
    await score.locator(".t-range").waitFor();
    await drag((await page.locator(".time-full .time-svg").boundingBox())!, 0.25, 0.75);
    await page.waitForURL((url) => url.searchParams.get("range") !== `${from}-${to}`);
    const [inner, outer] = range();
    assert.ok(inner !== undefined && outer !== undefined);
    assert.ok(from <= inner && inner < outer && outer <= to, "a drag in the Time view zooms into the range it shows");

    await page.goto(`${origin}/timeline?names=Ada`);
    const full = page.locator(".time-full .time-svg");
    await full.locator('.t-lane[data-lane="Ada"]').waitFor({ state: "attached" });
    assert.deepEqual(
      await full.locator(".t-lane").evaluateAll((all) => all.map((l) => (l as HTMLElement).dataset.lane)),
      ["Ada", "human"],
    );

    await host.call(null, "send", { answers: host.state().requests[0]!.id, message: "Yes." });
    await settled(host);
    await page.goto(`${origin}/`);
    await score.locator(".time-svg").waitFor();
    await score.locator(".t-mark.t-wait").waitFor({ state: "detached" });
    assert.equal(await score.locator(".t-wait-line").count(), 0, "an answered wait leaves the score");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

// Mira's three short turns 42, 30 and 20 minutes ago, settled since: the host's clock is shifted for each turn.
async function settledSession() {
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", { command: "echo one" }),
      say("One."),
      say("Two."),
      call("bash", { command: "echo three" }),
      say("Three."),
    ],
  });
  let ago = 42 * 60000;
  const host = await scriptedTime(
    () => ago,
    async () => {
      const session = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
      for (const [minutes, message] of [
        [42, "First."],
        [30, "Second."],
        [20, "Third."],
      ] as const) {
        ago = minutes * 60000;
        await send(session, "Mira", message);
        await settled(session);
      }
      return session;
    },
  );
  return { host, server: await serve(host, 0, () => {}) };
}

// Each drawn stretch of a lane's work, and each break, as [left, right] on the strip.
async function strip(page: import("playwright-core").Page, lane: string) {
  const score = page.locator(".score");
  await score.locator(`.t-lane[data-lane="${lane}"] .t-work`).waitFor({ state: "attached" });
  return score.locator(".time-svg").evaluate((svg, lane) => {
    const d = svg.querySelector(`.t-lane[data-lane="${lane}"] .t-work`)!.getAttribute("d")!;
    const work = [...d.matchAll(/M([\d.]+) [\d.]+H([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    const breaks = [...svg.querySelectorAll(".t-break")].map((b) =>
      [...b.querySelectorAll("line")].map((l) => Number(l.getAttribute("x1"))),
    );
    const idle = [...svg.querySelectorAll(".t-break")].map((b) => Number((b as SVGElement).dataset.idle));
    const s1 = parseFloat(getComputedStyle(svg).getPropertyValue("--s1"));
    return { work, breaks, idle, s1, width: Number(svg.getAttribute("width")) };
  }, lane);
}

test("the score is the full view reduced: each short turn of a settled agent is drawn in its lane, the idle stretches between them and the one until now are breaks beside the work", async () => {
  const { host, server } = await settledSession();
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    const { work, breaks, idle, s1, width } = await strip(page, "Mira");
    assert.equal(work.length, 3, "a stretch of work per turn");
    for (const [a, b] of work) assert.ok(b - a >= s1 / 2, `a turn is drawn ${b - a} px wide`);
    for (const [a, b] of work)
      for (const [l, r] of breaks)
        assert.ok(b <= l! + 1 || a >= r! - 1, `no break covers work: ${JSON.stringify({ work, breaks })}`);
    assert.equal(breaks.length, 4, "the leading idle stretch, two between turns, and one until now");
    assert.ok(
      breaks.at(-1)![1]! >= width - 1 && idle.at(-1)! >= 19 * 60000,
      "the stretch from the last work until now is a break at the present edge",
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the score of one agent that answered once is one visible stretch of its work", async () => {
  const { faux } = scriptedProvider({ Mira: [say("Hello.")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  await send(host, "Mira", "Hi.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    const { work, s1 } = await strip(page, "Mira");
    assert.equal(work.length, 1);
    assert.ok(work[0]![1] - work[0]![0] >= s1 / 2);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

// Each lane's drawn work and the quiet hour's break, as [left, right] on either view.
const drawn = (svg: import("playwright-core").Locator) =>
  svg.evaluate((svg) => {
    const lanes = [...svg.querySelectorAll<SVGGElement>(".t-lane")].map((g) => ({
      lane: g.dataset.lane!,
      work: [...(g.querySelector(".t-work")!.getAttribute("d") ?? "").matchAll(/M(-?[\d.]+) [\d.]+H([\d.]+)/g)].map(
        (m) => [Number(m[1]), Number(m[2])] as const,
      ),
    }));
    const breaks = [...svg.querySelectorAll<SVGGElement>(".t-break")].map((b) => ({
      idle: Number(b.dataset.idle),
      label: b.textContent,
      at: [...b.querySelectorAll("line")].map((l) => Number(l.getAttribute("x1"))),
    }));
    return { lanes, quiet: breaks.find((b) => b.idle >= 3600_000 && b.idle < 7200_000) };
  });

test("the score is the Time view smaller: with a page open through a quiet hour and a burst of twenty-one agents, a lane for each agent that worked where it worked, the quiet folded", async () => {
  const { host, server, run } = await burst();
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(server.launch());
    const score = page.locator(".score .time-svg");
    await score.locator('.t-lane[data-lane="Mira"]').waitFor({ state: "attached" });
    await run();

    const worked = [...EARLY, ...LATE];
    await page.waitForFunction((n) => document.querySelectorAll(".score .t-lane").length === n, worked.length + 1);
    const strip = await drawn(score);
    await page.goto(`${new URL(server.url).origin}/timeline`);
    const full = page.locator(".time-full .time-svg");
    await page.waitForFunction((n) => document.querySelectorAll(".time-full .t-lane").length === n, worked.length + 1);
    const time = await drawn(full);

    assert.deepEqual(
      strip.lanes.map((l) => l.lane),
      time.lanes.map((l) => l.lane),
      "the same lanes in the same order",
    );
    assert.deepEqual(new Set(strip.lanes.map((l) => l.lane)), new Set([...worked, "human"]));
    for (const { lanes, quiet } of [strip, time]) {
      assert.ok(quiet);
      assert.match(quiet.label!, /^idle 1h$/, "the quiet hour is one break");
      for (const { lane, work } of lanes.filter((l) => l.lane !== "human"))
        assert.ok(work.length > 0, `${lane} is drawn where it worked`);
      for (const { lane, work } of lanes.filter((l) => l.lane !== "human" && l.lane !== "Mira")) {
        const [left, right] = quiet.at;
        work.forEach(([a, b]) =>
          assert.ok(
            EARLY.includes(lane) ? b <= left! + 1 : a >= right! - 1,
            `${lane} works on its side of the quiet hour: ${JSON.stringify({ work, quiet })}`,
          ),
        );
      }
    }
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

// A workspace with activity on both sides of the trailing-day boundary, and a
// recent turn. The old visit timestamp must not define either view's window.
async function windowSession() {
  const { faux } = scriptedProvider({ Old: [say("Old.")], Yesterday: [say("Yesterday.")], Today: [say("Today.")] });
  const Real = Date;
  let ago = 26 * 3600_000;
  globalThis.Date = class extends Real {
    constructor(...a: []) {
      if (a.length) super(...a);
      else super(Real.now() - ago);
    }
    static override now = () => Real.now() - ago;
  } as DateConstructor;
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  try {
    for (const [hours, name] of [
      [26, "Old"],
      [23, "Yesterday"],
      [0, "Today"],
    ] as const) {
      ago = hours * 3600_000;
      await host.call(null, "spawn", { name, message: "Check in." });
      await settled(host);
    }
  } finally {
    globalThis.Date = Real;
  }
  return { host, server: await serve(host, 0, () => {}) };
}

test("the score stays on the trailing 24 hours while Time can widen or narrow its window, and idle work ages out", async () => {
  const { host, server } = await windowSession();
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.clock.install();
    await page.addInitScript(() => localStorage.setItem("apple-pi-visit", new Date().toISOString()));
    const url = new URL(server.launch());
    url.pathname = "/timeline";
    await page.goto(url.toString());
    const score = page.locator(".score .time-svg");
    const full = page.locator(".time-full .time-svg");
    const bounds = (svg: import("playwright-core").Locator) =>
      svg.evaluate((el) => {
        return { from: Number(el.getAttribute("data-from")), to: Number(el.getAttribute("data-to")) };
      });
    const lanes = (svg: import("playwright-core").Locator) =>
      svg.locator(".t-lane").evaluateAll((all) => all.map((g) => g.getAttribute("data-lane")));
    const yesterday = (svg: import("playwright-core").Locator) => svg.locator('.t-lane[data-lane="Yesterday"]');
    const old = (svg: import("playwright-core").Locator) => svg.locator('.t-lane[data-lane="Old"]');
    for (const svg of [score, full]) {
      await yesterday(svg).waitFor({ state: "attached" });
      assert.deepEqual(await lanes(svg), ["Yesterday", "Today", "human"]);
      const { from, to } = await bounds(svg);
      assert.equal(to - from, 24 * 3600_000);
      assert.ok(Math.abs(to - Date.now()) < 10_000, "the endpoint is now, not the most recent fact or a visit time");
    }
    const window = page.getByRole("combobox", { name: "Time window" });
    assert.equal(await window.inputValue(), "24h");
    await window.selectOption("7d");
    await old(full).waitFor({ state: "attached" });
    assert.deepEqual(await lanes(full), ["Old", "Yesterday", "Today", "human"]);
    assert.equal(await old(score).count(), 0, "the strip is independent of the wider Time view");
    await window.selectOption("1h");
    await yesterday(full).waitFor({ state: "detached" });
    assert.deepEqual(await lanes(full), ["Today", "human"]);
    await yesterday(score).waitFor({ state: "attached" });
    await window.selectOption("24h");
    await yesterday(full).waitFor({ state: "attached" });
    const before = (await bounds(full)).to;
    await page.clock.fastForward(2 * 3600_000);
    for (const svg of [score, full]) {
      await yesterday(svg).waitFor({ state: "detached" });
      assert.deepEqual(await lanes(svg), ["Today", "human"]);
      const { from, to } = await bounds(svg);
      assert.equal(to - from, 24 * 3600_000);
      assert.ok(to >= before + 2 * 3600_000 - 1000, "the trailing window advances even with no host activity");
    }
    await page.clock.fastForward(24 * 3600_000);
    for (const svg of [score, full]) {
      await svg.locator('.t-lane[data-lane="Today"]').waitFor({ state: "detached" });
      assert.deepEqual(await lanes(svg), ["human"], "an empty trailing window is still drawn");
      assert.ok(Number.isFinite(Number(await svg.locator(".t-now").getAttribute("x1"))));
    }
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
