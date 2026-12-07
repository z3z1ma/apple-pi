import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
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
    await page.waitForURL(/\/t\/Mira$/);
    await page.locator("#model-form:popover-open").waitFor();
    await page.keyboard.press("Escape");

    await palette(page, join(work, "notes.txt"));
    await page.waitForURL((url) => url.searchParams.get("panel") === `file:${join(work, "notes.txt")}`);

    await send(host, "Mira", "Go on.");
    await until(() => host.state().commands.some((c) => c.trajectory === "Mira"), "Mira's command");
    await page.locator(".hostbar .stop-all button[data-tip*='1 working trajectory']").waitFor();
    await palette(page, "stop mira");
    await until(() => host.state().trajectories.find((t) => t.name === "Mira")?.state === "idle", "Mira stopped from the palette");
    writeFileSync(join(work, "go"), "");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
