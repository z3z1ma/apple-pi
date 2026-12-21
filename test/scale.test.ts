import assert from "node:assert/strict";
import { test } from "node:test";
import { type Page } from "playwright-core";
import { crowd } from "./crowd.ts";
import { backlog, viewFile } from "./backlog.ts";
import { burst } from "./burst.ts";
import { launchBrowser, say, scriptedProvider, send, serve, startHost, tempDir } from "./harness.ts";

const desks = (page: Page) =>
  page.locator(".floor .desk").evaluateAll((all) => all.map((d) => (d as HTMLElement).dataset.name!));
const lanes = (page: Page) =>
  page.locator(".lanes .lane").evaluateAll((all) => all.map((d) => (d as HTMLElement).dataset.name!));
const boxes = (page: Page) =>
  page
    .locator(".floor .desk")
    .evaluateAll((all) => all.map((d) => [(d as HTMLElement).dataset.name, JSON.stringify(d.getBoundingClientRect())]));
const row = (page: Page, name: string) => page.locator(`nav .row.trajectory[data-name="${name}"]`);
const benched = (page: Page) => page.locator(".bench-line .bench-item:not([hidden])");
const inView = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).boundingBox())!;
  return box.y >= 0 && box.y + box.height <= page.viewportSize()!.height;
};

// The floor's order of need in the crowd: the two that ask, the failed one, the one cut off, the four at work, then
// the two with unread replies.
const NEED = ["Inez", "Bea", "Cal", "Wes", "Kit", "Quin", "Hal", "Juno", "Mira", "Ada"];

test("forty agents: a tree of roll-ups, the floor in order of need as rows or desks, and stable rows during work", async () => {
  const c = await crowd();
  const server = await serve(c.host, 0, () => {});
  const small = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const smallServer = await serve(small, 0, () => {});
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(
      (seen) =>
        localStorage.getItem("apple-pi-seen") ||
        Object.entries(seen).forEach(([key, value]) => localStorage.setItem(key, value)),
      c.seen,
    );
    const page = await context.newPage();
    await page.goto(server.launchAt("/floor"));

    await page.locator(".sec-h", { hasText: "Agents 40" }).waitFor();
    for (const name of ["Mira", "Ada", "Rex", "Juno"]) {
      await row(page, name).and(page.locator('[data-depth="0"]')).waitFor();
      await page.locator(`.rollup[data-name="${name}"]`).waitFor();
    }
    assert.equal(await row(page, "Oli").count(), 0, "a subtree where everything is quiet is folded");
    await page.locator('.rollup[data-name="Juno"] .fold[aria-expanded="false"]').waitFor();

    await page.locator('.rollup[data-name="Ada"] .fold[aria-expanded="false"]').waitFor();
    assert.equal(await row(page, "Bea").count(), 0, "a large active team starts folded");
    assert.equal(
      await page.locator('.rollup[data-name="Ada"] .rollup-asks').innerText(),
      "1",
      "a folded subtree still shows who asks",
    );
    await page.locator('.rollup[data-name="Ada"] .fold').click();
    await row(page, "Bea").waitFor();
    assert.equal(await page.locator("nav .need").count(), 2, "Needs You has one row per item");
    assert.match(
      await page.locator('nav .need[data-kind="Answer"]').first().innerText(),
      /^Bea\s+May I rotate the deploy token\?\s+\d+[smh]/,
      "who · decision title · age, without the description",
    );

    // Expand Mira to inspect the per-agent read state below when needed.
    await page.locator('.rollup[data-name="Mira"] .fold').click();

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
    assert.equal(
      await page.locator(".since .clause.finished", { hasText: "Wes" }).count(),
      0,
      "an interrupted agent is not said to have finished",
    );
    await page.locator(".filter:not([hidden])").waitFor();
    for (const [width, height] of [
      [1100, 760],
      [420, 860],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(200);
      for (const name of ["Inez", "Bea", "Cal"])
        assert.ok(await inView(page, `.lane[data-name="${name}"]`), `${name} is in the first screen at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // The score keeps a lane for each agent that works, as the Time view does.
    for (const name of ["Kit", "Quin", "Hal", "Juno"])
      await page.locator(`.score .t-lane[data-lane="${name}"]`).waitFor({ state: "attached" });

    // One key switches to desks, and the choice is in the URL; desks keep the order of need.
    await page.locator("body").press("v");
    await page.waitForURL(/density=desks/);
    await page.locator('.floor-view[data-density="desks"]').waitFor();
    assert.deepEqual((await desks(page)).slice(0, 3), ["Inez", "Bea", "Cal"]);
    await page.locator('.desk[data-name="Inez"] .desk-ask .btn', { hasText: "Answer" }).waitFor();
    await page.locator('.desk[data-name="Cal"] .desk-fail .btn', { hasText: "Retry" }).waitFor();
    for (const name of ["Inez", "Bea", "Cal"])
      assert.ok(await inView(page, `.desk[data-name="${name}"]`), `${name}'s desk is in the first screen`);
    // Cal's whole desk is in view, so reading it there counts as seen.
    await row(page, "Cal").and(page.locator('[data-fresh="false"]')).waitFor();

    // Ada is read to her end in another tab: this floor keeps her desk until the human navigates.
    const before = await boxes(page);
    const other = await context.newPage();
    await other.goto(server.launch());
    await other.locator(".hostbar").waitFor();
    await other.goto(`${server.url}t/Ada`);
    // A compact coordination summary is the read surface for Ada's latest peer-only run.
    const adaLog = other.locator(".log");
    await adaLog.locator("button.activity-fold", { hasText: "Agent coordination" }).first().waitFor();
    assert.doesNotMatch(await adaLog.innerText(), /It can retry once the provider answers\./);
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
    c.scripts.Sol!.push(say("Back at it: the preview builds again."));
    await send(c.host, "Sol", "Build the preview once more.");
    await page.locator('.floor .desk[data-name="Sol"]').waitFor();
    assert.equal((await desks(page)).at(-1), "Sol", "the new desk is appended after the others");
    assert.deepEqual((await boxes(page)).slice(0, -1), settledBoxes, "no desk that was there moved");

    await page.locator('.rollup[data-name="Rex"] .team').click();
    await page.waitForURL(/\/floor\?team=Rex$/);
    await page.locator(".team-title", { hasText: "Rex" }).waitFor();
    // Two active agents leave a free cell in the first row: the quiet agent that was active last takes it.
    const team = await desks(page);
    assert.deepEqual(team.slice(0, 2), ["Wes", "Hal"], "the one cut off before the one at work");
    assert.equal(team.length, 3);
    await page.locator(`.desk[data-name="${team[2]}"][data-quiet="true"]`).waitFor();
    assert.equal(await benched(page).count(), 8);
    await page.locator(".floor-head .all").click();
    await page.waitForURL(`${server.url}floor`);

    // A pinned quiet agent keeps a desk and a row after the human navigates.
    await page.goto(`${server.url}t/Oli`);
    await page.locator(".hostbar").waitFor();
    await page.locator("body").press("p");
    await page.locator('nav .agent-row[data-pinned="true"] .row[data-name="Oli"]').waitFor();
    await page.goto(`${server.url}floor?density=desks`);
    await page.locator('.floor .desk[data-name="Oli"] .pin[aria-pressed="true"]').waitFor();
    await page.reload();
    await page.locator('.floor .desk[data-name="Oli"]').waitFor();
    assert.equal(
      await benched(page).and(page.locator("[data-name='Oli']")).count(),
      0,
      "a pinned agent is not on the bench",
    );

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
    await lone.goto(smallServer.launchAt("/floor"));
    await lone.locator(".score .time-svg").waitFor();
    assert.equal(
      (await lone.locator(".score").boundingBox())!.height,
      crowded,
      "the score keeps its height with forty agents",
    );
    await lone.locator('.floor-view[data-density="desks"]').waitFor();
    assert.equal(await lone.locator(".filter:not([hidden])").count(), 1, "search stays available even in a short list");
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

test("forty agents: archive, next unread, the filter by prefix, and delegated agents that age out without a click", async () => {
  const c = await crowd();
  const server = await serve(c.host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(
      (seen) =>
        localStorage.getItem("apple-pi-seen") ||
        Object.entries(seen).forEach(([key, value]) => localStorage.setItem(key, value)),
      c.seen,
    );
    const page = await context.newPage();
    await page.goto(server.launchAt("/floor"));
    await page.locator(".sec-h", { hasText: "Agents 40" }).waitFor();

    // The filter matches by prefix; a state word matches once it is unambiguous.
    await page.locator("body").press("f");
    await page.locator("nav .filter input:focus").waitFor();
    await page.keyboard.type("work");
    await row(page, "Ada").waitFor({ state: "detached" });
    for (const name of ["Hal", "Juno"]) await row(page, name).waitFor();
    assert.deepEqual(
      (
        await page
          .locator("nav .agents .row.trajectory")
          .evaluateAll((all) => all.map((r) => (r as HTMLElement).dataset.name!))
      ).sort(),
      ["Hal", "Juno", "Kit", "Mira", "Quin", "Rex"],
      "the working agents, and those whose purpose has a word that starts with it",
    );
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

    // Leave takes Ada and her subtree off the rail and the floor; Bea still asks, so she stays.
    await page.goto(`${server.url}floor`);
    await page.locator('.lane[data-name="Ada"]').waitFor();
    await row(page, "Ada").hover();
    await page.locator('nav .agent-row:has(.row[data-name="Ada"]) .row-more').click();
    await page.getByRole("menuitem", { name: /Leave/ }).click();
    await row(page, "Ada").waitFor({ state: "detached" });
    await row(page, "Bea").waitFor();
    assert.equal(await row(page, "Cal").count(), 0);
    await page.locator(".archive-open", { hasText: "Leave 8" }).waitFor();
    assert.equal(
      await page.locator('.lane[data-name="Ada"], .lane[data-name="Dov"]').count(),
      0,
      "archived agents leave the floor",
    );
    await page.locator(".archive-open").click();
    await page.locator("#archive-list .chip", { hasText: "Dov" }).waitFor();
    await page.keyboard.press("Escape");

    // It returns by itself when it works again; the key archives too.
    c.scripts.Dov!.push(say("Two more flags turned up."));
    await send(c.host, "Dov", "Look again.");
    await row(page, "Dov").waitFor();
    await page.goto(`${server.url}agent/Rho`);
    await page.locator(".hostbar").waitFor();
    await page.locator("body").press("d");
    await page.locator(".archive-open", { hasText: "Leave 8" }).waitFor();

    // After two hours, settled delegated agents age out without a click, even if unread.
    // A fork the human made has a longer lifetime.
    const later = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await later.addInitScript(
      ({ seen, louId }) => {
        if (sessionStorage.getItem("visited")) return;
        sessionStorage.setItem("visited", "1");
        Object.entries(seen).forEach(([key, value]) => localStorage.setItem(key, value));
        const now = Date.now.bind(Date);
        Date.now = () => now() + 2 * 60 * 60 * 1000;
        // Leave Lou unread to exercise delegated aging without read receipts.
        const read = JSON.parse(localStorage.getItem("apple-pi-read")!);
        // Lou is deliberately identified below from the host summary.
        delete read[louId];
        localStorage.setItem("apple-pi-read", JSON.stringify(read));
      },
      { seen: c.seen, louId: c.host.state().trajectories.find((t) => t.name === "Lou")!.id },
    );
    const next = await later.newPage();
    await next.goto(server.launch());
    await next.locator(".archive-open").waitFor();
    await next.locator(".archive-open").click();
    await next.locator("#archive-list .chip", { hasText: "Sol" }).waitFor();
    await next.locator("#archive-list .chip", { hasText: "Lou" }).waitFor();
    assert.equal(
      await next.locator("#archive-list .chip", { hasText: "Tam" }).count(),
      0,
      "a fork the human wrote to is not archived after only two hours",
    );
    const lou = c.host.state().trajectories.find((t) => t.name === "Lou")!;
    assert.equal(await row(next, "Lou").count(), 0, "archived worker leaves the working set");
    assert.equal(
      await next.evaluate((id) => JSON.parse(localStorage.getItem("apple-pi-read")!)[id], lou.id),
      undefined,
      "automatic archiving does not acknowledge unread output",
    );
    await next.getByRole("button", { name: "Restore Lou", exact: true }).click();
    await next.locator("#archive-list .chip", { hasText: "Lou" }).waitFor({ state: "detached" });
    await next.keyboard.press("Escape");
    await next.locator("nav .filter input").fill("lou");
    await row(next, "Lou").waitFor();
    assert.equal(await row(next, "Lou").getAttribute("data-fresh"), "true");
    await next.locator("nav .filter input").press("Escape");
    c.scripts.Sol!.push(say("A new preview is ready."));
    await send(c.host, "Sol", "Refresh the preview.");
    await next.locator(".archive-open").click();
    await next.locator("#archive-list .chip", { hasText: "Sol" }).waitFor({ state: "detached" });
  } finally {
    await browser.close();
    await c.host.stop();
    await server.close();
  }
});

test("a long history of tasks: the rail keeps its height, the Tasks page lists what is open, and the machine lists only what is live", async (t) => {
  const m = await backlog();
  const server = await serve(m.host, 0, () => {});
  const browser = await launchBrowser();
  const lineIds = (page: Page) =>
    page.locator(".task-line").evaluateAll((all) => all.map((l) => Number((l as HTMLElement).dataset.id)));
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    const tasks = page.locator('nav .go-to .row[data-place="tasks"]');
    await tasks.locator(".count", { hasText: /^4$/ }).waitFor();
    await tasks.locator(".need-dot").waitFor();
    await page.locator("nav .need", { hasText: "Bea" }).waitFor();
    const railHeight = () => page.locator(".rail-scroll").evaluate((e) => e.scrollHeight);
    // The roster grows in batches as its marker enters the viewport. Measure the same agents both times.
    await row(page, "Fay").waitFor();
    const small = await railHeight();

    await m.grow();
    await tasks.locator(".count", { hasText: /^60$/ }).waitFor();
    assert.equal(await railHeight(), small, "the rail is as tall with 400 tasks as with 4");

    // The Tasks page: sixty open tasks by state, nested by parent, the closed ones one count.
    const rendered = await page.evaluate(async () => {
      const start = performance.now();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }));
      while (document.querySelectorAll(".tasks-page .task-line").length < 60) await new Promise(requestAnimationFrame);
      return {
        ms: Math.round(performance.now() - start),
        page: document.querySelectorAll(".tasks-page *").length,
        all: document.querySelectorAll("*").length,
      };
    });
    t.diagnostic(
      `Tasks page with 400 tasks: ${rendered.ms} ms to render, ${rendered.page} nodes in the page, ${rendered.all} in the document`,
    );
    await page.waitForURL(/\/tasks$/);
    assert.deepEqual(await page.locator(".task-group > .group-h").evaluateAll((all) => all.map((h) => h.textContent)), [
      "in work 20",
      "ready 20",
      "draft 20",
    ]);
    await page.locator(".tasks-page .ended .fold", { hasText: /^▸\s*340 closed$/ }).waitFor();
    assert.equal(await page.locator('.task-line[data-status="closed"]').count(), 0);
    assert.match(
      (await page.locator('.task-line[data-id="3"]').getAttribute("style"))!,
      /2 \* var\(--s4\)/,
      "task 3 is two levels under task 1",
    );
    const views = page.locator('.task-line[data-id="1"] .task-views');
    await views.getByRole("button", { name: "Bundle Sizes" }).waitFor();
    await views.getByRole("button", { name: "3 more task views" }).click();
    await views.getByRole("button", { name: "Design Review" }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator('.task-line[data-id="2"] .need-dot').waitFor();
    assert.ok(
      !/\.(json|html)\b/.test(await page.locator(".tasks-page").innerText()),
      "views are named without their suffix",
    );

    // One field filters by an agent's name and by a view's name.
    await page.keyboard.press("f");
    await page.locator(".tasks-page .filter input:focus").waitFor();
    await page.keyboard.type("fay");
    await page.waitForFunction(() => document.querySelectorAll(".task-line").length === 3);
    assert.deepEqual(await lineIds(page), [5, 11, 17]);
    await page.locator(".tasks-page .filter input").fill("lighth");
    await page.waitForFunction(() => document.querySelectorAll(".task-line").length === 1);
    assert.deepEqual(await lineIds(page), [30]);
    await page.locator(".tasks-page .filter input").press("Escape");
    await page.waitForFunction(() => document.querySelectorAll(".task-line").length === 60);

    // Keys move between tasks; Enter opens one and Escape returns to the same row.
    await page.locator('.task-line[data-id="22"] > .t').focus();
    await page.keyboard.press("j");
    await page.locator('.task-line[data-id="23"][aria-current="true"]').waitFor();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/task\/23$/);
    await page.locator(".task-bar h1").waitFor();
    await page.keyboard.press("Escape");
    await page.waitForURL(/\/tasks\?at=23$/);
    await page.locator('.task-line[data-id="23"][aria-current="true"] > .t:focus').waitFor();
    assert.ok(await inView(page, '.task-line[data-id="23"]'));
    await page.reload();
    await page.locator('.task-line[data-id="23"][aria-current="true"]').waitFor();

    // A task with thirty views: one line of tabs, the rest behind one control, the open one always on the line.
    for (let k = 1; k <= 30; k++) viewFile(m.host.store.task(60).dir, `view-${String(k).padStart(2, "0")}`);
    for (const width of [1440, 420]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${server.url}task/60`);
      const line = page.locator(".task-view .tabs-line");
      await page.locator(".task-view .tabs-more").waitFor();
      assert.equal(await line.evaluate((e) => e.scrollHeight > e.clientHeight), true);
      await page.locator(".task-view .tabs-more").click();
      await page.locator(".tabs-rest button", { hasText: "View 30" }).click();
      await page.waitForURL(/instrument=/);
      await page.waitForFunction(() => {
        const tab = document.querySelector<HTMLElement>('.tabs-line [aria-current="true"]');
        return tab?.textContent === "View 30" && tab.offsetTop < tab.parentElement!.clientHeight;
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // The machine lists only what is live: finished commands and ended terminals are neither listed nor counted there; an
    // ended terminal opens from the palette.
    await m.pile({ terminals: 300, commands: 20_000 });
    await page.goto(server.url);
    await page.locator(".machine").waitFor();
    assert.equal(await page.locator(".machine .proc").count(), 0);
    assert.doesNotMatch(await page.locator(".machine").innerText(), /ended|fixture/);
    await page.keyboard.press("Meta+k");
    await page.fill("dialog.palette input", "fixtures/297");
    await page.locator('dialog.palette [role=option][data-line="term:ended-297"]').click();
    await page.waitForURL(/\/terminal\/ended-297$/);
    await page.locator(".term-bar").waitFor();
  } finally {
    await browser.close();
    await m.host.stop();
    await server.close();
  }
});

async function checkNavigationAboveAgents(page: Page) {
  const navigation = await page.evaluate(() => {
    const box = (e: Element) => e.getBoundingClientRect();
    const agents = box(document.querySelector(".rail .roster")!).top;
    return [
      ...document.querySelectorAll(".rail .row.go, .rail .places > .place-row, .rail .places-list, .rail .places-more"),
    ].map((e) => ({ text: e.textContent, top: box(e).top, bottom: box(e).bottom, agents }));
  });
  for (const [i, { text, top, bottom, agents }] of navigation.entries()) {
    assert.ok(bottom <= agents + 0.5, `${text} ends at ${bottom}, above the agents at ${agents}`);
    const previous = navigation[i - 1];
    if (previous) assert.ok(top >= previous.bottom - 0.5, `${text} starts below ${previous.text}`);
  }
}

async function expandBusyTeams(page: Page) {
  // Explicitly expand all teams before measuring the full tree; scroll to materialize windowed rows.
  for (const name of [
    "Mira",
    "readme-runtime-audit",
    "readme-tools-audit",
    "readme-ui-audit",
    "readme-views-audit",
    "readme-workspace-audit",
    "readme-native-audit",
  ]) {
    const fold = page.locator(`.rollup[data-name="${name}"] .fold`);
    await page.waitForFunction((name) => {
      const rail = document.querySelector(".rail-scroll")!;
      rail.scrollTop = rail.scrollHeight;
      return Boolean(document.querySelector(`.rollup[data-name="${name}"] .fold`));
    }, name);
    if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  }
}

test("a busy rail: eighteen visible agents four deep (three archived), five views and a terminal keep the navigation clear of the agents, cut long names before their counts and scroll to every row", async () => {
  const { host, server, run } = await burst();
  await run();
  const browser = await launchBrowser();
  try {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
    ]) {
      const page = await browser.newPage({ viewport });
      const launch = new URL(server.launch());
      launch.pathname = "/timeline";
      await page.goto(launch.toString());
      await page.locator(".sec-h", { hasText: "Agents 18" }).waitFor();
      await expandBusyTeams(page);
      if (!host.state().terminals.length) {
        await page.getByRole("button", { name: "Open terminal or browser" }).click();
        await page.getByRole("menuitem", { name: "Open terminal", exact: true }).click();
        await page.waitForURL(/\/terminal\//);
        await page.locator('.rail .places-list .pin[aria-label="Pin Claims Board"]').click();
        await page.locator('.rail .places > .place-row .pin[aria-label="Unpin Claims Board"]').waitFor();
      }
      await row(page, "Mira").waitFor();
      await page.locator(".machine .proc.terminal").waitFor();

      await checkNavigationAboveAgents(page);
      assert.equal(
        await page.locator(".rail .places-list > .place-row:visible").count(),
        4,
        "the other four views remain visible despite the busy roster",
      );
      assert.equal(await page.locator(".rail .places-more").count(), 0, "five views fit without any overflow");
      await page.locator(".rail .places > .place-row", { hasText: "Claims Board" }).waitFor();

      await page.waitForFunction(() => {
        const rail = document.querySelector(".rail-scroll")!;
        rail.scrollTop = rail.scrollHeight;
        return document.querySelectorAll(".rail .row.trajectory").length === 18;
      });
      const rows = await page.evaluate(() => {
        const rail = document.querySelector(".rail-scroll")!;
        return {
          scrolls: rail.scrollHeight > rail.clientHeight,
          names: [...rail.querySelectorAll(".row.trajectory")].map((r) => {
            const name = r.querySelector(".who-name")!;
            return {
              name: name.textContent,
              right: name.getBoundingClientRect().right,
              facts: r.querySelector(".cost")!.getBoundingClientRect().left,
              cut: name.scrollWidth > name.clientWidth,
            };
          }),
          unreachable: [...rail.querySelectorAll(".row.go, .row.trajectory, .rollup, .proc")]
            .filter((e) => {
              e.scrollIntoView({ block: "nearest" });
              const [r, b] = [e.getBoundingClientRect(), rail.getBoundingClientRect()];
              return r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5;
            })
            .map((e) => e.textContent),
        };
      });
      assert.ok(rows.scrolls, "the scene is taller than the window");
      for (const { name, right, facts } of rows.names)
        assert.ok(right <= facts + 0.5, `${name} ends at ${right}, before its facts at ${facts}`);
      assert.ok(
        rows.names.some((n) => n.cut),
        "a long name is cut",
      );
      assert.deepEqual(rows.unreachable, [], "every row of the rail is reached by scrolling");

      await page.locator(".rail .places-list .place").first().scrollIntoViewIfNeeded();
      await page.locator(".rail .places-list .place").first().waitFor();
      await page.close();
    }
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
