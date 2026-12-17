import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "playwright-core";
import {
  call,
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

async function expectStrip(page: Page, names: string[]) {
  await page.waitForFunction(
    (expected) =>
      JSON.stringify(
        [...document.querySelectorAll<HTMLElement>(".rail-strip .agents [data-walk]")].map((el) => el.dataset.agent),
      ) === JSON.stringify(expected),
    names,
  );
}

async function checkFoldedRoster(page: Page, names: string[]) {
  await page.getByRole("button", { name: "Fold the rail" }).click();
  await expectStrip(page, names);
  await page.getByRole("button", { name: "Open the rail" }).click();
}

test("large rail branches fold, preserve explicit choices and reveal current ancestry; archive is searchable and restorable", async () => {
  const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"];
  const scripts = Object.fromEntries(names.map((name) => [name, [say(`${name} report`)]]));
  const provider = scriptedProvider({
    ...scripts,
    Mira: [...names.map((name) => call("spawn", { name, message: "Check preview" })), say("Delegated checks")],
  });
  const host = await startHost(tempDir("rail-state-"), tempDir("rail-work-"), provider.faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Check the preview");
    await until(() => host.state().trajectories.length === 6, "five descendants");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const launch = new URL(server.launch());
    launch.pathname = "/timeline"; // No floor desks silently mark the fixture read before the initial assertion.
    await page.goto(launch.toString());
    const fold = page.locator('.rollup[data-name="Mira"] .fold');
    const alpha = page.locator('.agents [data-name="Alpha"]');
    await fold.and(page.locator('[aria-expanded="false"]')).waitFor();
    assert.match((await fold.getAttribute("aria-label")) ?? "", /5 agents.*[1-9]\d* new/);
    assert.equal(await alpha.count(), 0);
    await checkFoldedRoster(page, ["Mira"]);
    await fold.click();
    await alpha.waitFor();
    await checkFoldedRoster(page, ["Mira", ...names]);
    await page.reload();
    await alpha.waitFor();
    await fold.click();
    await page.getByRole("searchbox", { name: "Filter agents" }).fill("Alpha");
    await checkFoldedRoster(page, ["Alpha"]);
    await alpha.click();
    await page.getByRole("searchbox", { name: "Filter agents" }).fill("");
    await fold.and(page.locator('[aria-expanded="true"]:enabled')).waitFor();
    await checkFoldedRoster(page, ["Mira", ...names]);
    await fold.click();
    await alpha.waitFor({ state: "detached" });
    assert.equal(new URL(page.url()).pathname, "/agent/Alpha");
    await page.reload();
    await fold.and(page.locator('[aria-expanded="false"]')).waitFor();
    await page.getByRole("button", { name: "Nucleus", exact: true }).click();
    await fold.and(page.locator('[aria-expanded="false"]')).waitFor();

    // Explicitly archive via the roster filter, then restore one result from searchable history.
    await page.getByRole("searchbox", { name: "Filter agents" }).fill("Alpha");
    await alpha.hover();
    await page.getByRole("button", { name: "More for Alpha" }).click();
    await page.getByRole("menuitem", { name: /Leave/ }).click();
    await page.getByRole("searchbox", { name: "Filter agents" }).fill("");
    await page.locator(".roster .sec-h", { hasText: "Agents 5" }).waitFor();
    await fold.click();
    await checkFoldedRoster(page, ["Mira", ...names.slice(1)]);
    await page.locator(".archive-open", { hasText: "Leave 1" }).click();
    const search = page.getByRole("searchbox", { name: "Search agents on leave" });
    await search.fill("no-match");
    await page.locator("#archive-list .empty", { hasText: "No match" }).waitFor();
    await search.fill("alp on leave");
    await page.getByRole("button", { name: "Restore Alpha" }).click();
    await page.locator("#archive-list .empty", { hasText: "No agents on leave" }).waitFor();
    await page.locator(".roster .sec-h", { hasText: "Agents 6" }).waitFor();
    assert.equal(await search.evaluate((el) => el === document.activeElement), true);

    // Quiet chips follow the active rows rather than the raw creation order in either presentation.
    const bravo = host.state().trajectories.find((t) => t.name === "Bravo")!;
    await page.evaluate(({ id, written }) => localStorage.setItem("apple-pi-read", JSON.stringify({ [id]: written })), {
      id: bravo.id,
      written: bravo.written,
    });
    // Reuse the tab session, not the one-time launch code.
    await page.goto(new URL("/timeline", launch).toString());
    await page.locator('.quiet-line [data-agent="Bravo"]').waitFor();
    await checkFoldedRoster(page, ["Mira", "Alpha", "Charlie", "Delta", "Echo", "Bravo"]);
    await page.locator('.quiet-line [data-agent="Bravo"]').dblclick({ delay: 40 });
    await page.waitForURL((url) => url.pathname === `/nucleus/${bravo.id}`);
    await page.goBack();
    await page.waitForURL(/\/timeline$/);
    await page.locator('.quiet-line [data-agent="Bravo"]').dragTo(page.locator(".roster-tools"));
    await page.locator('.agents [data-walk="Bravo"][data-depth="0"]').waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("an open floor archives aged delegated workers without navigation, and new activity brings them back", async () => {
  const scripts = {
    Mira: [call("spawn", { name: "Alpha", message: "Check preview" }), say("Delegated check")],
    Alpha: [say("Report ready"), say("Fresh report")],
  };
  const host = await startHost(
    tempDir("rail-clock-state-"),
    tempDir("rail-clock-work-"),
    scriptedProvider(scripts).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Check the preview");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.clock.install();
    await page.goto(server.launchAt("/floor"));
    await page.locator(".roster .sec-h", { hasText: "Agents 2" }).waitFor();
    await page.locator('.desk[data-name="Alpha"]').waitFor();
    await page.getByRole("button", { name: "Fold the rail" }).click();
    await expectStrip(page, ["Mira", "Alpha"]);
    await page.clock.fastForward(60 * 60 * 1000 + 60_000);
    await page.locator(".archive-open", { hasText: "Leave 1" }).waitFor({ state: "attached" });
    await page.locator(".roster .sec-h", { hasText: "Agents 1" }).waitFor({ state: "attached" });
    await page.locator('.desk[data-name="Alpha"]').waitFor({ state: "detached" });
    await expectStrip(page, ["Mira"]);
    await send(host, "Alpha", "Check again");
    await settled(host);
    await expectStrip(page, ["Mira", "Alpha"]);
    await page.getByRole("button", { name: "Open the rail" }).click();
    await page.locator(".archive-open", { hasText: "Leave 0" }).waitFor();
    await page.locator(".roster .sec-h", { hasText: "Agents 2" }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("manual archive hides a stopped agent with queued messages without retiring or resuming it", async () => {
  const host = await startHost(
    tempDir("rail-held-state-"),
    tempDir("rail-held-work-"),
    scriptedProvider({ Kit: [say("Ready.")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Kit", message: "Check the preview" });
    await settled(host);
    await host.stopTrajectory("Kit");
    await host.call("Mira", "send", { to: ["Kit"], wake: true, message: "Pending while held." });
    const original = host.state().trajectories.find((t) => t.name === "Kit")!;
    assert.equal(original.held, true);
    assert.equal(original.pending, 1);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    const kit = page.locator('.agents [data-agent="Kit"]');
    await kit.hover();
    await page.getByRole("button", { name: "More for Kit" }).click();
    const archive = page.getByRole("menuitem", { name: /Leave/ });
    assert.equal(await archive.getAttribute("aria-disabled"), "false");
    await archive.click();
    await kit.waitFor({ state: "detached" });
    await page.locator(".archive-open", { hasText: "Leave 1" }).click();
    await page.getByRole("button", { name: "Restore Kit" }).click();
    await kit.waitFor();
    const restored = host.state().trajectories.find((t) => t.name === "Kit")!;
    assert.equal(restored.id, original.id);
    assert.equal(restored.held, true);
    assert.equal(restored.pending, 1);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("rail destinations split without navigating the current page, including on the folded rail", async () => {
  const host = await startHost(tempDir("rail-split-state-"), tempDir("rail-split-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    const nav = page.getByRole("region", { name: "Go to" });
    const assertSplit = async (selector: string) => {
      await page.frameLocator(".panel iframe.workspace-pane:visible").locator(selector).waitFor();
      assert.equal(new URL(page.url()).pathname, "/");
    };
    await nav.getByRole("button", { name: "Open Tasks in split" }).click();
    await assertSplit(".tasks-page");
    await page.getByRole("button", { name: "Fold the rail" }).click();
    await nav.getByRole("button", { name: "Split right" }).click();
    const palette = page.getByRole("dialog", { name: "Split right" });
    await palette.getByRole("combobox").fill("Floor");
    await palette.locator("[data-line=floor]").click();
    await assertSplit(".floor-view");
    await page.locator("main section.nucleus").waitFor();
    await palette.waitFor({ state: "hidden" });
    await nav.getByRole("button", { name: "Time", exact: true }).click({ modifiers: ["Shift"] });
    await assertSplit(".timeline-view");
    await nav.getByRole("button", { name: "Observations", exact: true }).click({ button: "right" });
    await nav.getByRole("menuitem", { name: "Open in split" }).click();
    await assertSplit(".observations-page");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the compact sidebar keeps navigation and live machine actions without widening the rail", async () => {
  const host = await startHost(
    tempDir("compact-rail-state-"),
    tempDir("compact-rail-work-"),
    scriptedProvider({ Mira: [call("monitor", { command: "sleep 60" }), say("Monitoring.")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Start a monitor");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(server.launch());
    const rail = page.getByRole("navigation", { name: "Places", exact: true });
    const nav = rail.getByRole("region", { name: "Go to" });
    const baseDestinations = ["Nucleus", "Time", "Tasks", "Observations", "Git changes"];
    const command = rail.locator('.proc.command[title="sleep 60"]');
    await command.waitFor();
    const destinations = await nav
      .locator(".row.go")
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("title")!));
    assert.ok(!destinations.includes("Floor"));
    assert.ok(baseDestinations.every((name) => destinations.includes(name)));
    const expanded = (await rail.boundingBox())!.width;
    const fold = page.getByRole("button", { name: "Fold the rail" });
    await fold.press("Enter");
    const open = page.getByRole("button", { name: "Open the rail" });
    assert.equal(await open.getAttribute("aria-expanded"), "false");
    assert.ok(await open.evaluate((element) => element === document.activeElement), "folding keeps keyboard focus");
    const shortcuts = rail.getByRole("button", { name: "Keyboard shortcuts" });
    await shortcuts.click();
    const sheet = page.getByRole("dialog", { name: "Keys" });
    await sheet.getByRole("button", { name: /Close/ }).click();
    await sheet.waitFor({ state: "hidden" });
    assert.ok(await shortcuts.evaluate((element) => element === document.activeElement), "the sheet restores focus");
    for (const name of destinations) await nav.getByRole("button", { name, exact: name !== "Tasks" }).waitFor();
    assert.ok((await rail.boundingBox())!.width < expanded / 3, "the sidebar stays compact");

    const nucleus = nav.getByRole("button", { name: "Nucleus", exact: true });
    await nav.getByRole("button", { name: "Time", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/timeline");
    await nucleus.click();
    await page.waitForURL(/\/nucleus/);
    assert.equal(await nucleus.getAttribute("aria-current"), "true");

    await rail.getByRole("button", { name: "Start an agent", exact: true }).waitFor();
    await rail.getByRole("button", { name: "Settings", exact: true }).waitFor();
    await rail.getByRole("button", { name: /^Leave/ }).click();
    await rail.getByRole("searchbox", { name: "Search agents on leave" }).waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("f");
    const filter = rail.getByRole("searchbox", { name: "Filter agents" });
    await filter.fill("Mira");
    await rail.locator('.agents [data-walk="Mira"]').waitFor();
    await rail.getByRole("button", { name: "Clear agent filter" }).click();
    assert.equal(await filter.inputValue(), "");
    assert.ok(await filter.evaluate((element) => element === document.activeElement));
    await filter.fill("Mira");
    await filter.press("Escape");
    await filter.waitFor({ state: "hidden" });

    await command.getByRole("button", { name: /Cancel command/ }).click();
    await until(() => host.state().commands.length === 0, "monitor cancelled from compact sidebar");
    await rail.getByRole("button", { name: "Open terminal or browser" }).click();
    await rail.getByRole("menuitem", { name: "Open terminal", exact: true }).click();
    await page.waitForURL(/\/terminal\//);
    const terminalPath = new URL(page.url()).pathname;
    await nucleus.click();
    const terminal = rail.getByRole("button", { name: /^Terminal:/ });
    await terminal.click();
    await page.waitForURL((url) => url.pathname === terminalPath);
    assert.equal(await terminal.getAttribute("aria-current"), "true");
    await terminal.click({ button: "right" });
    await rail.getByRole("menuitem", { name: /Open in split/ }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Open the rail" }).waitFor();

    // The mobile drawer is the full rail, even when desktop is set to compact.
    await page.setViewportSize({ width: 480, height: 720 });
    await page.getByRole("button", { name: "Agents and tasks" }).click();
    await nav.getByRole("button", { name: "Nucleus", exact: true }).waitFor();
    await terminal.waitFor();
    await filter.waitFor();
    assert.ok((await rail.boundingBox())!.width > 200);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("rail drags open a split, persist sibling order, and spare a lifted fork from retirement", async () => {
  const provider = scriptedProvider({
    Mira: [
      call("fork", () => ({ name: "Kid", from: "Mira", entry: host.entries("Mira").at(-1)!.entry.id, message: "go" })),
      call("spawn", { name: "Pal", message: "go" }),
      say("done"),
    ],
    Kid: [say("fork report")],
    Pal: [say("pal report")],
  });
  const host = await startHost(tempDir("rail-drag-state-"), tempDir("rail-drag-work-"), provider.faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Begin");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(5000);
    const launch = new URL(server.launch());
    launch.pathname = "/timeline";
    await page.goto(launch.toString());
    const row = (name: string) => page.locator(`.agents [data-walk="${name}"]`);
    const kid = row("Kid");
    const pal = row("Pal");
    const mira = row("Mira");
    const names = () =>
      page.locator(".agents [data-walk]").evaluateAll((els) => els.map((el) => el.getAttribute("data-walk")));
    await pal.dragTo(kid, { targetPosition: { x: 30, y: 5 } });
    await page.reload();
    await kid.waitFor();
    assert.deepEqual(await names(), ["Mira", "Pal", "Kid"]);
    await kid.dragTo(page.locator("main.main"));
    assert.equal(new URL(page.url()).searchParams.get("panel"), "agent:Kid");
    await page.frameLocator("iframe.workspace-pane").locator(".log").waitFor();
    assert.equal(new URL(page.url()).pathname, "/timeline");
    await kid.dragTo(page.locator(".roster-tools"));
    await page.locator('.agents [data-walk="Kid"][data-depth="0"]').waitFor();
    await kid.click({ button: "right" });
    await page.getByRole("menuitem", { name: /Retire/ }).waitFor();
    assert.equal(await page.getByRole("menuitem", { name: /Nest under|Lift to/ }).count(), 0);
    await page.keyboard.press("Escape");
    assert.equal(await kid.locator(".from").count(), 0);
    assert.equal(await kid.getAttribute("data-fork"), "false");
    await kid.dragTo(mira, { targetPosition: { x: 30, y: 5 } });
    await page.waitForSelector('.agents > :first-child [data-walk="Kid"][data-depth="0"]');
    assert.equal(host.state().trajectories.find((t) => t.name === "Kid")?.parent, null);
    assert.equal(host.store.trajectory("Kid")!.parent_id, host.store.trajectory("Mira")!.id);
    const inherited = host.entries("Kid")[0]!.entry.id;
    assert.equal(host.store.entryOwner(`Kid/${inherited}`, true)?.trajectory, "Kid");
    assert.ok(!host.store.score({}, 100, 1).edges.some((edge) => edge.to === "Kid"));
    await mira.click({ button: "right" });
    await page.getByRole("menuitem", { name: /Retire/ }).click();
    const confirm = page.locator("dialog.confirm");
    assert.doesNotMatch(await confirm.innerText(), /Kid|lifted/i);
    await confirm.getByRole("button", { name: "Retire", exact: true }).click();
    await until(() => host.state().trajectories.length === 1, "only lifted agent left");
    assert.equal(host.state().trajectories[0]?.name, "Kid");
    await mira.waitFor({ state: "detached" });
    assert.equal(await kid.locator(".from").count(), 0);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("double-clicking a rail agent centers its identity in Nucleus without a detour in Back history", async () => {
  const host = await startHost(tempDir("rail-focus-"), tempDir("rail-work-"), scriptedProvider({}).faux);
  await host.call(null, "spawn", { name: "Sol", message: "" });
  const sol = host.state().trajectories.find((t) => t.name === "Sol")!;
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  await page.goto(server.launchAt("/timeline"));
  const row = page.locator('.agents [data-walk="Sol"]');
  await row.dblclick({ delay: 50 });
  await page.waitForURL((url) => url.pathname === `/nucleus/${sol.id}`);
  await page.locator("section.nucleus canvas").first().waitFor();
  await page.locator('.composer .recipient[data-name="Sol"]').waitFor();
  await page.goBack();
  await page.waitForURL(/\/timeline$/);
  await page.getByRole("button", { name: "Fold the rail" }).click();
  await row.click();
  await page.waitForURL(/\/agent\/Sol$/);
  await row.dblclick();
  await page.waitForURL((url) => url.pathname === `/nucleus/${sol.id}`);
  await page.goBack();
  await page.waitForURL(/\/agent\/Sol$/);
});
