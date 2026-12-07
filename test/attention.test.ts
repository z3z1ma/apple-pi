import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, until, type Step } from "./harness.ts";

const log = (page: Page) => page.locator(".log");
const row = (page: Page, name: string) => page.locator(`nav button.trajectory[data-name="${name}"]`);

test("a call and its result are one item, and picked output lines travel as an exact reference", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const scripts: Record<string, Step[]> = {
    Mira: [call("bash", { command: "printf 'alpha\\nbeta\\ngamma\\n'" }), call("start", { name: "Sol", message: "Look at gamma." }), say("Both done.")],
    Sol: [say("Looked.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await send(host, "Mira", "Go.");
    await settled(host);
    const entries = host.entries("Mira");
    assert.equal(host.state().trajectories.find((t) => t.name === "Mira")!.last_seq, entries.at(-1)!.seq, "the host sends each trajectory's last entry");
    const page = await browser.newPage();
    await page.goto(server.launch());
    await row(page, "Mira").click();
    await log(page).getByText("Both done.").waitFor();

    const results = entries.filter(({ entry }) => entry.type === "message" && (entry.message as any).role === "toolResult");
    assert.equal(results.length, 2);
    for (const result of results) assert.equal(await log(page).locator(`article.entry[data-entry="${result.entry.id}"]`).count(), 0, "a result is not an item of its own");
    const bash = log(page).locator("article.entry", { has: page.locator(".tool-line[data-tool=bash]") });
    assert.equal(await bash.count(), 1);
    await bash.locator(".output.stdout", { hasText: "gamma" }).waitFor();
    const start = log(page).locator("article.entry", { has: page.locator(".tool-call[data-tool=start]") });
    assert.equal(await start.count(), 1);
    assert.doesNotMatch(await log(page).innerText(), /start result/);

    await bash.locator(".output.stdout pre").focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await bash.locator(".entry-actions .sel", { hasText: "stdout L2–L3" }).waitFor();
    await bash.locator(".entry-actions .pick").click();
    const reference = `entry:Mira/${results[0].entry.id}#stdout:L2-L3`;
    await page.locator(`.composer .refs-row button.ref[data-ref="${reference}"]`).waitFor();
    scripts.Mira.push(say("Seen."));
    await page.fill("form.composer textarea", "Why these two?");
    await page.click("form.composer button.send");
    await until(() => rows(stateDir, "SELECT body FROM messages").some(([body]) => String(body).includes(reference)), "the stored message with the reference");
    assert.deepEqual(rows(stateDir, "SELECT body FROM messages ORDER BY id DESC LIMIT 1"), [[`Why these two?\n\nReferences:\n- ${reference}`]]);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the tab title counts what needs the human, one key walks it oldest first, and unread entries clear once seen", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const scripts: Record<string, Step[]> = {
    Mira: [call("send", { request: "human", message: "First question?" }), say("Asked first."), say("Thanks.")],
    Sol: [call("send", { request: "human", message: "Second question?" }), say("Asked second."), say("Thanks.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await host.call(null, "start", { name: "Sol", message: "" });
    const page = await browser.newPage();
    await page.goto(server.launch());
    await page.locator("nav .needs .empty").waitFor();
    assert.equal(await page.title(), "Apple Pi");

    await send(host, "Mira", "Ask.");
    await settled(host);
    await send(host, "Sol", "Ask too.");
    await settled(host);
    await page.waitForFunction(() => document.title === "(2) Apple Pi");
    assert.match((await page.locator("link[rel=icon]").getAttribute("href"))!, /circle%20cx%3D%2225%22/, "the icon carries the dot");

    await row(page, "Mira").locator(".fresh").waitFor();
    await page.locator("nav .walk .kbd", { hasText: "n" }).waitFor();
    const sheet = page.locator("dialog.sheet[open]");
    await page.keyboard.press("n");
    await sheet.locator(".question", { hasText: "First question?" }).waitFor();
    await page.keyboard.press("Alt+KeyN");
    await sheet.locator(".question", { hasText: "Second question?" }).waitFor();
    assert.equal(await page.title(), "(2) Apple Pi", "later records nothing and hides nothing");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });

    await row(page, "Mira").click();
    await log(page).getByText("Asked first.").waitFor();
    await row(page, "Mira").and(page.locator('[data-fresh="false"]')).waitFor();
    assert.equal(await row(page, "Mira").locator(".fresh").count(), 0, "opening the record clears what was new");

    await page.keyboard.press("n");
    await sheet.locator(".question", { hasText: "First question?" }).waitFor();
    await page.keyboard.press("Enter");
    await sheet.locator(".refused", { hasText: "nothing was sent" }).waitFor();
    await page.keyboard.type("Answered.");
    await page.keyboard.press("Enter");
    await sheet.locator(".receipt", { hasText: /recorded\s*message \d+ · answers request \d+/ }).waitFor();
    await sheet.locator(".question", { hasText: "Second question?" }).waitFor();
    await page.waitForFunction(() => document.title === "(1) Apple Pi");
    const [request] = rows(stateDir, "SELECT id FROM messages WHERE is_request AND body = 'First question?'")[0];
    assert.deepEqual(rows(stateDir, "SELECT sender_id, task_id, body FROM messages WHERE answers IS NOT NULL"), [[null, null, "Answered."]], "the sheet records the human's answer as the composer does");
    assert.equal(rows(stateDir, "SELECT answers FROM messages WHERE answers IS NOT NULL")[0][0], request);
    await page.keyboard.press("Escape");
    await row(page, "Sol").click();

    scripts.Mira.push(say("More from Mira."), say("And more."));
    await send(host, "Mira", "Go on.");
    await settled(host);
    await row(page, "Mira").locator(".fresh", { hasText: "new" }).waitFor();
    await row(page, "Mira").click();
    await log(page).locator(".new-since", { hasText: "new since you last looked" }).waitFor();
    await row(page, "Mira").and(page.locator('[data-fresh="false"]')).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the palette forks from the chosen entry and stops a trajectory by keyboard alone", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const scripts: Record<string, Step[]> = {
    Mira: [say("First thought."), call("bash", { command: "sleep 30" }), say("Stopped.")],
    Kit: [say("Forked and here.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await send(host, "Mira", "Think.");
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await row(page, "Mira").click();
    const thought = log(page).locator("article.entry", { hasText: "First thought." });
    await thought.focus();
    await page.keyboard.press("Meta+k");
    await page.locator("dialog.palette[open]").waitFor();
    await page.keyboard.type("fork");
    await page.locator('dialog.palette li[aria-selected="true"]', { hasText: "Fork Mira from #" }).waitFor();
    await page.keyboard.press("Enter");
    await page.locator("#fork-form:popover-open input[name=name]:focus").waitFor();
    await page.keyboard.type("Kit");
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/agent\/Kit$/);
    const entry = host.entries("Mira").find(({ entry }) => entry.type === "message" && JSON.stringify((entry.message as any).content).includes("First thought."))!;
    const kit = host.state().trajectories.find((t) => t.name === "Kit")!;
    assert.equal(kit.parent, "Mira");
    assert.equal(kit.parent_seq, entry.seq, "the fork is cut at the chosen entry");

    await send(host, "Mira", "Run it.");
    await until(() => host.state().commands.some((c) => c.trajectory === "Mira" && c.state === "running"), "Mira's command");
    await page.keyboard.press("Meta+k");
    await page.keyboard.type("stop mira");
    await page.locator('dialog.palette li[aria-selected="true"]', { hasText: "Stop Mira" }).waitFor();
    await page.keyboard.press("Enter");
    await until(() => !host.state().commands.some((c) => c.trajectory === "Mira"), "Mira's command stopped");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a new host's floor tells the human what to do and its composer addresses the only trajectory", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux } = scriptedProvider({ Mira: [say("Hello.")] });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    const desk = page.locator('.desk[data-name="Mira"]');
    await desk.locator(".first-run", { hasText: "Write to Mira below to begin." }).waitFor();
    await desk.locator(".lin", { hasText: "started by the host" }).waitFor();
    await page.locator("form.composer button.send", { hasText: "Send to Mira" }).waitFor();
    await page.fill("form.composer textarea", "Begin.");
    await page.click("form.composer button.send");
    await until(() => rows(stateDir, "SELECT body FROM messages").some(([body]) => body === "Begin."), "the message to Mira");
    await desk.locator(".tail", { hasText: "Hello." }).waitFor();
    assert.equal(await desk.locator(".fresh").count() ? await desk.locator(".fresh").innerText() : "", "1 new", "the human's own message is not new to them");

    await page.click("nav [aria-label='Start an agent']");
    await page.locator("form.composer textarea:focus").waitFor();
    await page.click(".composer .fresh .addr");
    await page.fill("#new-agent input[name=name]", "Read the work");
    await page.fill("form.composer textarea", "Read it.");
    await page.click("form.composer button.send");
    await page.getByText("A name is one word of letters, digits, -, _ or .").waitFor();
    assert.equal(host.state().trajectories.length, 1, "the host starts nothing");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a desk's Stop stays where it is when its trajectory settles", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "until [ -f go ]; do sleep 0.05; done; seq 1 40" }), say("Done with a long reply that fills more than one line of the desk. ".repeat(12))],
  });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await send(host, "Mira", "Run it.");
    const desk = page.locator('.desk[data-name="Mira"]');
    await desk.locator(".now .cmd", { hasText: "running" }).waitFor();
    const stop = desk.getByRole("button", { name: "Stop Mira" });
    const before = await stop.boundingBox();
    writeFileSync(join(work, "go"), "");
    await settled(host);
    await desk.locator(".tail.said", { hasText: "Done with a long reply" }).waitFor();
    assert.deepEqual(await stop.boundingBox(), before);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a choice made in the sheet records the same message as on the task page", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux } = scriptedProvider({});
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await host.call(null, "create_task", { goal: "Choose a board layout" });
    const design = join(stateDir, "tasks", "1", "instruments", "design.json");
    mkdirSync(dirname(design), { recursive: true });
    copyFileSync(join(import.meta.dirname, "..", "src", "instruments", "example.json"), design);
    const revision = `sha256:${createHash("sha256").update(readFileSync(design)).digest("hex")}`;
    const page = await browser.newPage();
    await page.goto(server.launch());
    await page.locator('nav .need[data-kind="Choose"]').click();
    const sheet = page.locator("dialog.sheet[open]");
    await sheet.locator(".question").first().waitFor();
    await sheet.getByRole("button", { name: /Layout A/ }).first().click();
    await sheet.locator(".receipt", { hasText: "recorded" }).waitFor();
    await sheet.locator(".clear", { hasText: "Nothing else waits for you." }).waitFor();
    assert.deepEqual(rows(stateDir, "SELECT sender_id, task_id, body FROM messages WHERE body LIKE 'Chose %'"), [[null, 1, `Chose Layout A (option A): file:${design}@${revision}#option=A`]]);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
