import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { crowd } from "./crowd.ts";
import { say, scriptedProvider, send, startHost, tempDir } from "./harness.ts";

const desks = (page: Page) => page.locator(".floor .desk").evaluateAll((all) => all.map((d) => (d as HTMLElement).dataset.name!));
const boxes = (page: Page) => page.locator(".floor .desk").evaluateAll((all) => all.map((d) => [(d as HTMLElement).dataset.name, JSON.stringify(d.getBoundingClientRect())]));
const row = (page: Page, name: string) => page.locator(`nav .row.trajectory[data-name="${name}"]`);
const benched = (page: Page) => page.locator(".bench-line .bench-item:not([hidden])");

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
    assert.equal(await benched(page).count(), 30);
    await page.locator(".floor-head .fact-line", { hasText: "10 active" }).filter({ hasText: "30 quiet" }).waitFor();
    await page.locator(".since .clause.interrupted", { hasText: "Wes" }).waitFor();
    assert.equal(await page.locator(".since .clause.finished", { hasText: "Wes" }).count(), 0, "an interrupted agent is not said to have finished");
    await page.locator(".filter:not([hidden])").waitFor();

    // With ten active agents the score's lanes would be thinner than the lane pitch: a lane per team carries them.
    await page.locator('.score .time-svg[data-lanes="team"]').waitFor();
    assert.equal(await page.locator(".score .t-lane").count(), 4 + 2, "four teams, the quiet lane and the human's");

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
    await page.locator(".bench-line .bench-item[data-name='Mira']:not([hidden])").waitFor();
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
    // Two active agents leave a free cell in the first row: the quiet agent that was active last takes it.
    const team = await desks(page);
    assert.deepEqual(team.slice(0, 2).sort(), ["Hal", "Wes"]);
    assert.equal(team.length, 3);
    await page.locator(`.desk[data-name="${team[2]}"][data-quiet="true"]`).waitFor();
    assert.equal(await benched(page).count(), 8);
    await page.locator(".floor-head .all").click();
    await page.waitForURL(`${server.url}`);

    // A pinned quiet agent keeps a desk and a row after the human navigates.
    await page.goto(`${server.url}t/Oli`);
    await page.locator(".hostbar").waitFor();
    await page.locator("body").press("p");
    await page.locator('nav .agent-row[data-pinned="true"] .row[data-name="Oli"]').waitFor();
    await page.goto(server.url);
    await page.locator('.floor .desk[data-name="Oli"] .pin[aria-pressed="true"]').waitFor();
    await page.reload();
    await page.locator('.floor .desk[data-name="Oli"]').waitFor();
    assert.equal(await benched(page).and(page.locator("[data-name='Oli']")).count(), 0, "a pinned agent is not on the bench");

    // At 1100 by 760 the bench costs one line and the second row of desks stays in view.
    await page.setViewportSize({ width: 1100, height: 760 });
    await page.locator(".bench-more:not([hidden])").waitFor();
    assert.ok((await page.locator(".bench").boundingBox())!.height <= 33, "the bench is one line");
    const second = (await page.locator(".floor .desk").nth(2).boundingBox())!;
    const floor = (await page.locator(".floor-desks").boundingBox())!;
    assert.ok(second.y + second.height <= floor.y + floor.height + 1, "the second row is in view");
    await page.locator(".bench-more").click();
    assert.ok((await page.locator("#bench-all .bench-item").count()) >= 29);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 900 });

    const crowded = (await page.locator(".score").boundingBox())!.height;
    const lone = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await lone.goto(smallServer.launch());
    await lone.locator(".score .time-svg").waitFor();
    assert.equal((await lone.locator(".score").boundingBox())!.height, crowded, "the score keeps its height with forty agents");
    await lone.locator('.score .time-svg[data-lanes="agent"]').waitFor();
    assert.equal(await lone.locator(".filter[hidden]").count(), 1, "a short list has no filter");
    await lone.locator("body").press("f");
    await lone.locator(".filter:not([hidden]) input:focus").waitFor();
  } finally {
    await browser.close();
    await c.host.stop();
    await small.stop();
    await server.close();
    await smallServer.close();
  }
});
