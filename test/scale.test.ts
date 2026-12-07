import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { crowd } from "./crowd.ts";
import { say, scriptedProvider, send, startHost, tempDir } from "./harness.ts";

const desks = (page: Page) => page.locator(".floor .desk").evaluateAll((all) => all.map((d) => (d as HTMLElement).dataset.name!));
const boxes = (page: Page) => page.locator(".floor .desk").evaluateAll((all) => all.map((d) => [(d as HTMLElement).dataset.name, JSON.stringify(d.getBoundingClientRect())]));
const row = (page: Page, name: string) => page.locator(`nav .row.trajectory[data-name="${name}"]`);

test("forty agents: a tree of roll-ups, desks for the active ones, the bench for the quiet, and nothing leaves without the human", async () => {
  const c = await crowd();
  const server = await serve(c.host, 0, () => {});
  const small = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const smallServer = await serve(small, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript((seen) => localStorage.getItem("apple-pi-seen") || localStorage.setItem("apple-pi-seen", JSON.stringify(seen)), c.seen);
    const page = await context.newPage();
    await page.goto(server.launch());

    await page.locator(".sec-h", { hasText: "Agents 40" }).waitFor();
    for (const name of ["Mira", "Ada", "Rex", "Juno"]) {
      await row(page, name).and(page.locator('[data-depth="0"]')).waitFor();
      await page.locator(`.rollup[data-name="${name}"]`).waitFor();
    }
    assert.equal(await row(page, "Oli").count(), 0, "a subtree where everything is quiet is folded");
    await page.locator('.rollup[data-name="Juno"] .fold[aria-expanded="false"]').waitFor();

    await row(page, "Bea").waitFor();
    await page.locator('.rollup[data-name="Ada"] .fold').click();
    await row(page, "Bea").waitFor({ state: "detached" });
    assert.equal(await page.locator('.rollup[data-name="Ada"] .rollup-asks').innerText(), "1", "a folded subtree still shows who asks");
    await page.locator('.rollup[data-name="Ada"] .fold').click();
    await row(page, "Bea").waitFor();

    const active = [...c.active];
    assert.deepEqual((await desks(page)).sort(), active.sort());
    assert.equal(await page.locator(".bench-item").count(), 30);
    await page.locator(".floor-head .fact-line", { hasText: "10 active" }).filter({ hasText: "30 quiet" }).waitFor();

    // Ada is read to her end in another tab: this floor keeps her desk until the human navigates.
    const before = await boxes(page);
    const other = await context.newPage();
    await other.goto(server.launch());
    await other.locator(".hostbar").waitFor();
    await other.goto(`${server.url}t/Ada`);
    await other.locator(".log").getByText("Cal's").waitFor();
    await row(page, "Ada").and(page.locator('[data-fresh="false"]')).waitFor();
    const ada = (await page.locator('.desk[data-name="Ada"]').boundingBox())!;
    await page.mouse.move(ada.x + ada.width / 2, ada.y + ada.height / 2);
    await page.waitForTimeout(500);
    assert.deepEqual(await boxes(page), before, "the desk set does not change without navigation");
    await other.close();

    await page.locator('.desk[data-name="Mira"] .desk-h').click();
    await page.locator(".log").getByText("merge").waitFor();
    await row(page, "Mira").and(page.locator('[data-fresh="false"]')).waitFor();
    await row(page, "Mira").waitFor();
    await page.goBack();
    await page.locator(".bench-item[data-name='Mira']").waitFor();
    assert.deepEqual((await desks(page)).sort(), active.filter((name) => name !== "Mira" && name !== "Ada").sort());

    const settledBoxes = await boxes(page);
    c.scripts.Sol.push(say("Back at it: the preview builds again."));
    await send(c.host, "Sol", "Build the preview once more.");
    await page.locator('.floor .desk[data-name="Sol"]').waitFor();
    assert.equal((await desks(page)).at(-1), "Sol", "the new desk is appended after the others");
    assert.deepEqual((await boxes(page)).slice(0, -1), settledBoxes, "no desk that was there moved");

    await page.locator('.rollup[data-name="Rex"] .team').click();
    await page.waitForURL(/\?team=Rex$/);
    await page.locator(".team-title", { hasText: "Rex" }).waitFor();
    assert.deepEqual((await desks(page)).sort(), ["Hal", "Wes"]);
    assert.equal(await page.locator(".bench-item").count(), 9);
    await page.locator(".floor-head .all").click();
    await page.waitForURL(`${server.url}`);

    const crowded = (await page.locator(".score").boundingBox())!.height;
    const lone = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await lone.goto(smallServer.launch());
    await lone.locator(".score .time-svg").waitFor();
    assert.equal((await lone.locator(".score").boundingBox())!.height, crowded, "the score keeps its height with forty agents");
  } finally {
    await browser.close();
    await c.host.stop();
    await small.stop();
    await server.close();
    await smallServer.close();
  }
});
