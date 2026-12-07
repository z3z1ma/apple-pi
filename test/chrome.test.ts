import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, say, scriptedProvider, send, settled, startHost, tempDir, until, type Step } from "./harness.ts";

async function palette(page: Page, query: string) {
  await page.click(".hostbar .do-anything");
  await page.fill("dialog.palette input", query);
  await page.keyboard.press("Enter");
  await page.locator("dialog.palette[open]").waitFor({ state: "detached" }).catch(() => {});
}

test("the Needs You tile and the palette's verbs do what they say", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const scripts: Record<string, Step[]> = {
    Mira: [call("send", { request: "human", message: "May I go on?" }), say("Asked."), call("bash", { command: "until [ -f go ]; do sleep 0.05; done" }), say("Done.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    const tile = page.locator(".hostbar .needs-tile");
    await tile.and(page.locator('[data-waiting="false"]')).waitFor();

    await send(host, "Mira", "Ask first.");
    await settled(host);
    await tile.and(page.locator('[data-waiting="true"]')).filter({ hasText: /1\s*waiting/ }).waitFor();
    const opened = page.evaluate(() => new Promise((resolve) => addEventListener("needs", () => resolve(true), { once: true })));
    await tile.click();
    assert.equal(await opened, true, "the tile opens Needs You as n does");

    await page.goto(server.url);
    await page.locator(".hostbar .stop-all button").click();
    await page.locator(".stop-all .said", { hasText: "nothing is running" }).waitFor();

    await palette(page, "time");
    await page.waitForURL(/\/timeline$/);

    await palette(page, "model for mira");
    await page.waitForURL(/\/agent\/Mira$/);
    await page.locator("#model-form:popover-open").waitFor();
    await page.keyboard.press("Escape");

    await palette(page, join(work, "notes.txt"));
    await page.waitForURL((url) => url.searchParams.get("panel") === `file:${join(work, "notes.txt")}`);

    await send(host, "Mira", "Go on.");
    await until(() => host.state().commands.some((c) => c.trajectory === "Mira"), "Mira's command");
    await page.locator(".hostbar .stop-all button[data-tip*='1 working agent']").waitFor();
    await palette(page, "stop mira");
    await until(() => host.state().trajectories.find((t) => t.name === "Mira")?.state === "idle", "Mira stopped from the palette");
    writeFileSync(join(work, "go"), "");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the chrome: agents by name, a bar that fits, the keys, search, the folded rail and an agent's card", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const scripts: Record<string, Step[]> = { Mira: [call("bash", { command: "printf 'alpha\\nzephyrine-marker\\ngamma\\n'" }), say("Looked.")] };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await send(host, "Mira", "Look.");
    await settled(host);
    host.setBashBudget(500);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar .bash-meter", { hasText: "/500" }).waitFor();

    const stop = (await page.locator(".hostbar .stop-all button").boundingBox())!;
    assert.ok(stop.x >= 0 && stop.x + stop.width <= 1440, `Stop all lies inside the viewport: ${JSON.stringify(stop)}`);

    for (const path of ["/", "/agent/Mira", "/timeline"]) {
      await page.evaluate((path) => (history.pushState(null, "", path), dispatchEvent(new Event("route"))), path);
      await page.locator(".hostbar .host-plate").waitFor();
      await page.waitForTimeout(200);
      assert.doesNotMatch(await page.locator("body").innerText(), /trajector/i, `no visible "trajectory" on ${path}`);
    }

    await page.keyboard.press("?");
    const sheet = page.locator("dialog.key-sheet[open]");
    await sheet.locator(".key-group[data-place=composer]", { hasText: "Enter" }).filter({ hasText: "send" }).waitFor();
    await page.keyboard.press("Escape");

    await page.click(".hostbar .do-anything");
    await page.keyboard.type("zephyrine");
    await page.keyboard.press("Tab");
    await page.locator("dialog.palette li[aria-selected=true]", { hasText: "zephyrine-marker" }).waitFor();
    await page.keyboard.press("Enter");
    const result = host.entries("Mira").find(({ entry }) => entry.type === "message" && (entry.message as any).role === "toolResult")!;
    await page.waitForURL((url) => url.pathname === "/agent/Mira" && url.searchParams.get("entry") === result.entry.id);

    await page.keyboard.press("Meta+b");
    await page.locator(".rail-strip").waitFor();
    await page.reload();
    await page.locator(".rail-strip [data-agent=Mira]").waitFor();
    assert.equal(await page.locator(".rail").isVisible(), false, "the rail stays folded after a reload");

    await page.locator(".rail-strip [data-agent=Mira]").hover();
    await page.locator(".agent-card:popover-open", { hasText: "settled" }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

const isOpen = (page: Page, selector: string) => page.locator(selector).evaluate((el) => el.matches(":popover-open") || (el instanceof HTMLDialogElement && el.open));

test("Escape closes the topmost layer and nothing else, and focus returns to what opened it", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(join(work, "notes.txt"), "a note\n");
  const scripts: Record<string, Step[]> = {
    Mira: [call("bash", { command: "printf 'one\\ntwo\\nthree\\n'" }), call("send", { request: "human", message: "May I go on?" }), say("Asked.")],
    Sol: [say("Here.")],
  };
  const host = await startHost(stateDir, work, scriptedProvider(scripts).faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await send(host, "Mira", "Look.");
    await host.call(null, "start", { name: "Sol", message: "Be here." });
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar .host-plate").waitFor();
    await page.evaluate((panel) => (history.pushState(null, "", `/agent/Mira?panel=${encodeURIComponent(panel)}`), dispatchEvent(new Event("route"))), `file:${join(work, "notes.txt")}`);
    const output = page.locator("pre[data-entry]").first();
    await output.focus();
    await page.keyboard.press("ArrowDown");
    await page.locator(".ln.picked").waitFor();

    await page.keyboard.press("n");
    await page.locator("dialog.sheet[open]").waitFor();
    await page.locator("dialog.sheet .who [data-agent=Mira]").hover();
    await page.locator(".agent-card:popover-open").waitFor();
    const escape = async () => (await page.keyboard.press("Escape"), await page.waitForTimeout(150));

    await escape();
    assert.equal(await isOpen(page, ".agent-card"), false, "1: the card closes");
    assert.equal(await isOpen(page, "dialog.sheet"), true, "1: the sheet stays");
    await escape();
    assert.equal(await isOpen(page, "dialog.sheet"), false, "2: the sheet closes");
    assert.equal(await page.evaluate(() => document.activeElement?.matches("pre[data-entry]")), true, "2: focus returns to the output that opened the sheet");
    assert.equal(await page.locator(".ln.picked").count(), 1, "2: the picked lines stay");
    await escape();
    assert.equal(await page.locator(".ln.picked").count(), 0, "3: the picked lines clear");
    assert.ok(new URL(page.url()).searchParams.has("panel"), "3: the side panel stays");
    await escape();
    assert.equal(new URL(page.url()).searchParams.has("panel"), false, "4: the side panel closes");
    await escape();
    assert.equal(new URL(page.url()).pathname, "/agent/Mira", "5: Escape never navigates");

    await page.locator(".hostbar .host-plate").click();
    await page.locator("#host-facts:popover-open").waitFor();
    await page.locator(".rail [data-agent=Sol]").first().hover();
    await page.locator(".agent-card:popover-open").waitFor();
    await escape();
    assert.equal(await isOpen(page, "#host-facts"), false, "a popover closes before the card");
    assert.equal(await isOpen(page, ".agent-card"), true);
    assert.equal(await page.evaluate(() => document.activeElement?.matches(".host-plate")), true, "focus returns to the popover's control");
    await escape();
    assert.equal(await isOpen(page, ".agent-card"), false);

    const field = page.locator("form.composer textarea");
    await field.fill("Draft for Mira ");
    await field.pressSequentially("@");
    await page.locator("#mention-list:popover-open").waitFor();
    await page.locator(".composer .recipient [data-agent=Mira]").hover();
    await page.locator(".agent-card:popover-open").waitFor();
    await escape();
    assert.equal(await isOpen(page, "#mention-list"), false, "the typeahead closes first");
    assert.equal(await isOpen(page, ".agent-card"), true, "the card stays while the typeahead closes");
    await escape();
    assert.equal(await isOpen(page, ".agent-card"), false, "then the card");
    assert.equal(await page.evaluate(() => document.activeElement?.matches("form.composer textarea")), true, "the field keeps focus");
    await escape();
    assert.equal(await page.evaluate(() => document.activeElement?.matches("form.composer textarea")), false, "then the field is left");
    assert.equal(await field.inputValue(), "Draft for Mira @", "the draft is kept");
    assert.equal(new URL(page.url()).pathname, "/agent/Mira");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("search pages through older matches, folds repeated sentences and opens an output line", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const pings: Step[] = Array.from({ length: 55 }, () => call("bash", { command: "echo zephyr-ping" }));
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({ Mira: [...pings, call("bash", { command: "printf 'alpha\\nzephyr-line\\n'" }), say("Done.")] }).faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await send(host, "Mira", "Ping.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar .host-plate").waitFor();
    await page.keyboard.press("Meta+k");
    await page.keyboard.type("zephyr-ping");
    await page.keyboard.press("Tab");
    const more = page.locator("dialog.palette [data-line=more]");
    await more.filter({ hasText: "60 older matches · show more" }).waitFor();
    assert.match(await page.locator(".palette-status").innerText(), /^110 entries/);
    const ping = page.locator("dialog.palette [role=option]", { hasText: "zephyr-ping" }).filter({ hasNotText: "echo" });
    assert.equal(await ping.count(), 1, "the same sentence from one agent is one row");
    await ping.locator(".times", { hasText: "25 times" }).waitFor();
    await more.click();
    await more.filter({ hasText: "10 older matches" }).waitFor();
    await ping.locator(".times", { hasText: "50 times" }).waitFor();

    await page.fill("dialog.palette input", "zephyr-line");
    await page.locator("dialog.palette li[aria-selected=true]", { hasText: "zephyr-line" }).waitFor();
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => (console.log(url.href), url.pathname === "/agent/Mira" && url.searchParams.get("line") === "2") && url.searchParams.has("entry"));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("at narrow widths the page is the current view, the rail is a drawer and stored widths never squeeze the record", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(join(work, "notes.txt"), "a note\n");
  const host = await startHost(stateDir, work, scriptedProvider({ Mira: [call("send", { request: "human", message: "May I go on?" }), say("Asked.")], Sol: [say("Here.")] }).faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await send(host, "Mira", "Ask.");
    await host.call(null, "start", { name: "Sol", message: "Be here." });
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 420, height: 860 } });
    await page.goto(server.launch());
    await page.locator(".hostbar .host-plate").waitFor();
    await page.locator(".desk").first().waitFor();
    assert.equal(await page.locator(".rail").isVisible(), false, "the rail is closed");
    assert.equal(await page.locator(".needs").first().isVisible(), false, "Needs You does not stack above the floor");
    assert.ok((await page.locator(".desk").first().boundingBox())!.y < 300, "the first desk starts near the top");
    for (const control of [".hostbar .drawer-open", ".hostbar .needs-tile", ".hostbar .stop-all button", ".hostbar .host-plate"]) {
      const box = (await page.locator(control).boundingBox())!;
      assert.ok(box.height >= 40 && box.width >= 40 && box.x + box.width <= 420, `${control} is a touch target inside the bar: ${JSON.stringify(box)}`);
    }
    const opener = page.locator(".hostbar .drawer-open");
    assert.match(await opener.innerText(), /1/, "the drawer control counts what waits");

    await opener.click();
    await page.locator(".rail").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.locator(".rail").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.matches(".drawer-open")), true, "focus returns to the drawer control");

    await opener.click();
    await page.locator(".rail [data-agent=Sol]").first().click();
    await page.waitForURL((url) => url.pathname === "/agent/Sol");
    await page.locator(".rail").waitFor({ state: "hidden" });

    await page.locator(".hostbar .needs-tile").click();
    await page.locator("dialog.sheet[open]").waitFor();
    await page.keyboard.press("Escape");

    await page.evaluate(() => localStorage.setItem("apple-pi-layout", JSON.stringify({ rail: 900, panel: 900 })));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${new URL(server.url).origin}/agent/Mira?panel=${encodeURIComponent(`file:${join(work, "notes.txt")}`)}`);
    await page.locator(".panel").waitFor();
    for (const width of [1440, 1100]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(200);
      const main = (await page.locator(".main").boundingBox())!;
      assert.ok(main.width >= 384, `at ${width} the record keeps its minimum: ${main.width}`);
    }
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("apple-pi-layout")!)), { rail: 900, panel: 900 }, "the stored widths stay");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

// The keys sheet lists KEYS; a key printed anywhere else must come from KEYS too, or the two drift apart.
const printsKeysItself = (source: string) => [...source.matchAll(/<(span|kbd)[^>]*className="kbd"[^>]*>/g)].length;
const chrome = ["shell.tsx", "layout.tsx", "card.tsx", "palette.tsx", "composer.tsx", "sheet.tsx", "main.tsx"];
const others = readdirSync(join(import.meta.dirname, "../src/ui"), { recursive: true })
  .map(String)
  .filter((file) => file.endsWith(".tsx") && file !== "keys.tsx" && !chrome.includes(file));
const source = (file: string) => readFileSync(join(import.meta.dirname, "../src/ui", file), "utf8");

test("every key the chrome prints comes from KEYS", () => {
  for (const file of chrome) assert.equal(printsKeysItself(source(file)), 0, `${file} prints a key without Kbd or KeyHint`);
  for (const [, value] of source("palette.tsx").matchAll(/\bkey: ([^,}]+)/g)) assert.match(value, /KEYS\./, `a palette line's key comes from KEYS: ${value}`);
});

test("every key the other places print comes from KEYS", { todo: "the floor, record and view lanes still print some keys by hand" }, () => {
  const offenders = others.filter((file) => printsKeysItself(source(file)) > 0);
  assert.deepEqual(offenders, []);
});
