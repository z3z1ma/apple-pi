import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { crowd } from "./crowd.ts";
import { say, scriptedProvider, send, startHost, tempDir } from "./harness.ts";

const desks = (page: Page) => page.locator(".floor .desk").evaluateAll((all) => all.map((d) => (d as HTMLElement).dataset.name!));
const lanes = (page: Page) => page.locator(".lanes .lane").evaluateAll((all) => all.map((d) => (d as HTMLElement).dataset.name!));
const boxes = (page: Page) => page.locator(".floor .desk").evaluateAll((all) => all.map((d) => [(d as HTMLElement).dataset.name, JSON.stringify(d.getBoundingClientRect())]));
const row = (page: Page, name: string) => page.locator(`nav .row.trajectory[data-name="${name}"]`);
const benched = (page: Page) => page.locator(".bench-line .bench-item:not([hidden])");
const inView = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).boundingBox())!;
  return box.y >= 0 && box.y + box.height <= page.viewportSize()!.height;
};

// The floor's order of need in the crowd: the two that ask, the failed one, the one cut off, the four at work, then
// the two with unread replies.
const NEED = ["Inez", "Bea", "Cal", "Wes", "Kit", "Quin", "Hal", "Juno", "Mira", "Ada"];

test("forty agents: a tree of roll-ups, the floor in order of need as rows or desks, and nothing leaves without the human", async () => {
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
    assert.equal(await page.locator("nav .need").count(), 2, "Needs You is one line per item");
    assert.match(await page.locator('nav .need[data-kind="Answer"]').first().innerText(), /^Bea\s+answer\s+\d+[smh]/, "who · kind · age, and no question text");

    // Forty agents arrive as rows: what asks and what failed come first, and all forty fit one screen.
    await page.locator('.floor-view[data-density="rows"]').waitFor();
    assert.deepEqual((await lanes(page)).slice(0, NEED.length), NEED);
    assert.equal((await lanes(page)).length, 40);
    const floor = (await page.locator(".floor-desks").boundingBox())!;
    const last = (await page.locator(".lanes .lane").last().boundingBox())!;
    assert.ok(last.y + last.height <= floor.y + floor.height + 1, "forty rows fit one screen at 1440 by 900");
    await page.locator('.lane[data-name="Inez"] .btn', { hasText: "Answer" }).waitFor();
    await page.locator('.lane[data-name="Cal"] .btn', { hasText: "Retry" }).waitFor();
    await page.locator(".floor-head .fact-line", { hasText: "10 active" }).filter({ hasText: "30 quiet" }).waitFor();
    await page.locator(".since .clause.interrupted", { hasText: "Wes" }).waitFor();
    assert.equal(await page.locator(".since .clause.finished", { hasText: "Wes" }).count(), 0, "an interrupted agent is not said to have finished");
    await page.locator(".filter:not([hidden])").waitFor();
    for (const [width, height] of [[1100, 760], [420, 860]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(200);
      for (const name of ["Inez", "Bea", "Cal"]) assert.ok(await inView(page, `.lane[data-name="${name}"]`), `${name} is in the first screen at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // With ten active agents the score's lanes would be thinner than the lane pitch: a lane per team carries them.
    await page.locator('.score .time-svg[data-lanes="team"]').waitFor();
    assert.equal(await page.locator(".score .t-lane").count(), 4 + 2, "four teams, the quiet lane and the human's");

    // One key switches to desks, and the choice is in the URL; desks keep the order of need.
    await page.locator("body").press("v");
    await page.waitForURL(/density=desks/);
    await page.locator('.floor-view[data-density="desks"]').waitFor();
    assert.deepEqual((await desks(page)).slice(0, 3), ["Inez", "Bea", "Cal"]);
    await page.locator('.desk[data-name="Inez"] .desk-ask .btn', { hasText: "Answer" }).waitFor();
    await page.locator('.desk[data-name="Cal"] .desk-fail .btn', { hasText: "Retry" }).waitFor();
    for (const name of ["Inez", "Bea", "Cal"]) assert.ok(await inView(page, `.desk[data-name="${name}"]`), `${name}'s desk is in the first screen`);
    // Cal's whole desk is in view, so reading it there counts as seen.
    await row(page, "Cal").and(page.locator('[data-fresh="false"]')).waitFor();

    // Ada is read to her end in another tab: this floor keeps her desk until the human navigates.
    const before = await boxes(page);
    const other = await context.newPage();
    await other.goto(server.launch());
    await other.locator(".hostbar").waitFor();
    await other.goto(`${server.url}t/Ada`);
    await other.locator(".log").getByText("It can retry once the provider answers.").waitFor();
    await row(page, "Ada").and(page.locator('[data-fresh="false"]')).waitFor();
    await page.mouse.move(400, 400);
    await page.waitForTimeout(500);
    assert.deepEqual(await boxes(page), before, "the desk set does not change without navigation");
    await other.close();

    await page.locator('.desk[data-name="Mira"] .desk-h').click();
    await page.locator(".log").getByText("merge").waitFor();
    await row(page, "Mira").and(page.locator('[data-fresh="false"]')).waitFor();
    await page.goBack();
    await page.locator(".bench-line .bench-item[data-name='Mira']:not([hidden])").waitFor();
    const back = await desks(page);
    for (const name of ["Mira", "Ada", "Cal"]) assert.ok(!back.includes(name), `${name}, read, is on the bench`);
    assert.deepEqual(back.slice(0, 2), ["Inez", "Bea"]);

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
    assert.deepEqual(team.slice(0, 2), ["Wes", "Hal"], "the one cut off before the one at work");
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
    await page.goto(`${server.url}?density=desks`);
    await page.locator('.floor .desk[data-name="Oli"] .pin[aria-pressed="true"]').waitFor();
    await page.reload();
    await page.locator('.floor .desk[data-name="Oli"]').waitFor();
    assert.equal(await benched(page).and(page.locator("[data-name='Oli']")).count(), 0, "a pinned agent is not on the bench");

    // At 1100 by 760 the bench costs one line and the second row of desks stays in view.
    await page.setViewportSize({ width: 1100, height: 760 });
    await page.locator(".floor-view").waitFor();
    assert.ok((await page.locator(".bench").boundingBox())!.height <= 33, "the bench is one line");
    const second = (await page.locator(".floor .desk").nth(2).boundingBox())!;
    const desksBox = (await page.locator(".floor-desks").boundingBox())!;
    assert.ok(second.y + second.height <= desksBox.y + desksBox.height + 1, "the second row is in view");
    await page.setViewportSize({ width: 1440, height: 900 });

    const crowded = (await page.locator(".score").boundingBox())!.height;
    const lone = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await lone.goto(smallServer.launch());
    await lone.locator(".score .time-svg").waitFor();
    assert.equal((await lone.locator(".score").boundingBox())!.height, crowded, "the score keeps its height with forty agents");
    await lone.locator('.score .time-svg[data-lanes="agent"]').waitFor();
    await lone.locator('.floor-view[data-density="desks"]').waitFor();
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

test("forty agents: done, next unread, the filter by prefix, and subtrees that are done without a click", async () => {
  const c = await crowd();
  const server = await serve(c.host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript((seen) => localStorage.getItem("apple-pi-seen") || localStorage.setItem("apple-pi-seen", JSON.stringify(seen)), c.seen);
    const page = await context.newPage();
    await page.goto(server.launch());
    await page.locator(".sec-h", { hasText: "Agents 40" }).waitFor();

    // The filter matches by prefix; a state word matches once it is unambiguous.
    await page.locator("body").press("f");
    await page.locator("nav .filter input:focus").waitFor();
    await page.keyboard.type("work");
    await row(page, "Ada").waitFor({ state: "detached" });
    assert.deepEqual((await page.locator("nav .agents .row.trajectory").evaluateAll((all) => all.map((r) => (r as HTMLElement).dataset.name))).sort(), ["Hal", "Juno", "Kit", "Mira", "Quin", "Rex"], "the working agents, and those whose purpose has a word that starts with it");
    await page.locator("nav .filter input").fill("qu");
    await page.locator('nav .agents .row.trajectory[data-name="Quy"]').waitFor();
    await page.locator("nav .filter input").fill("inter");
    await page.locator('nav .agents .row.trajectory[data-name="Wes"]').waitFor();
    assert.equal(await page.locator("nav .agents .row.trajectory").count(), 1);
    await page.locator("nav .filter input").press("Escape");

    // Next unread walks the agents with something new in the floor's order and marks each seen.
    await page.locator("body").press("u");
    await page.waitForURL(/\/agent\/Inez$/);
    await row(page, "Inez").and(page.locator('[data-fresh="false"]')).waitFor();
    await page.locator("body").press("u");
    await page.waitForURL(/\/agent\/Bea$/);
    await row(page, "Bea").and(page.locator('[data-fresh="false"]')).waitFor();
    await page.locator("body").press("u");
    await page.waitForURL(/\/agent\/Cal$/);

    // Done takes Ada and her subtree off the rail and the floor; Bea still asks, so she stays.
    await page.goto(server.url);
    await row(page, "Ada").hover();
    await page.locator('nav .agent-row:has(.row[data-name="Ada"]) .row-more').click();
    await page.getByRole("menuitem", { name: /Done/ }).click();
    await row(page, "Ada").waitFor({ state: "detached" });
    await row(page, "Bea").waitFor();
    assert.equal(await row(page, "Cal").count(), 0);
    await page.locator(".done-open", { hasText: "done 8" }).waitFor();
    assert.equal(await page.locator('.lane[data-name="Ada"], .lane[data-name="Dov"]').count(), 0, "done agents leave the floor");
    await page.locator(".done-open").click();
    await page.locator("#done-list .chip", { hasText: "Dov" }).waitFor();
    await page.keyboard.press("Escape");

    // It returns by itself when it works again; the key marks done too.
    c.scripts.Dov.push(say("Two more flags turned up."));
    await send(c.host, "Dov", "Look again.");
    await row(page, "Dov").waitFor();
    await page.goto(`${server.url}agent/Rho`);
    await page.locator(".hostbar").waitFor();
    await page.locator("body").press("d");
    await page.locator(".done-open", { hasText: "done 8" }).waitFor();

    // On a later visit, a quiet subtree an agent started and the human never wrote to is done without a click; a
    // fork the human made is not.
    const later = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await later.addInitScript((seen) => {
      if (sessionStorage.getItem("visited")) return;
      sessionStorage.setItem("visited", "1");
      localStorage.setItem("apple-pi-seen", JSON.stringify(seen));
      localStorage.setItem("apple-pi-visit", new Date().toISOString());
    }, c.seen);
    const next = await later.newPage();
    await next.goto(server.launch());
    await next.locator(".done-open").waitFor();
    await next.locator(".done-open").click();
    await next.locator("#done-list .chip", { hasText: "Sol" }).waitFor();
    assert.equal(await next.locator("#done-list .chip", { hasText: "Tam" }).count(), 0, "a fork the human wrote to is not done by itself");
  } finally {
    await browser.close();
    await c.host.stop();
    await server.close();
  }
});
