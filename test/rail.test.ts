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
        [...document.querySelectorAll<HTMLElement>(".strip-marks [data-agent]")].map((el) => el.dataset.agent),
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
    Mira: [...names.map((name) => call("start", { name, message: "Check preview" })), say("Delegated checks")],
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
    await fold.and(page.locator('[aria-expanded="true"]:disabled')).waitFor();
    await checkFoldedRoster(page, ["Mira", ...names]);
    await page.getByRole("button", { name: "Floor", exact: true }).click();
    await fold.and(page.locator('[aria-expanded="false"]')).waitFor();

    // Explicitly archive via the roster filter, then restore one result from searchable history.
    await page.getByRole("searchbox", { name: "Filter agents" }).fill("Alpha");
    await alpha.hover();
    await page.getByRole("button", { name: "More for Alpha" }).click();
    await page.getByRole("menuitem", { name: /Archive/ }).click();
    await page.getByRole("searchbox", { name: "Filter agents" }).fill("");
    await page.locator(".roster .sec-h", { hasText: "Agents 5" }).waitFor();
    await fold.click();
    await checkFoldedRoster(page, ["Mira", ...names.slice(1)]);
    await page.locator(".archive-open", { hasText: "Archive 1" }).click();
    const search = page.getByRole("searchbox", { name: "Search archive" });
    await search.fill("no-match");
    await page.locator("#archive-list .empty", { hasText: "No match" }).waitFor();
    await search.fill("alp");
    await page.getByRole("button", { name: "Restore Alpha" }).click();
    await page.locator("#archive-list .empty", { hasText: "No archived agents" }).waitFor();
    await page.locator(".roster .sec-h", { hasText: "Agents 6" }).waitFor();
    assert.equal(await search.evaluate((el) => el === document.activeElement), true);

    // Quiet chips follow the active rows rather than the raw creation order in either presentation.
    const bravo = host.state().trajectories.find((t) => t.name === "Bravo")!;
    await page.evaluate(({ id, written }) => localStorage.setItem("apple-pi-read", JSON.stringify({ [id]: written })), {
      id: bravo.id,
      written: bravo.written,
    });
    await page.goto(launch.toString());
    await page.locator('.quiet-line [data-agent="Bravo"]').waitFor();
    await checkFoldedRoster(page, ["Mira", "Alpha", "Charlie", "Delta", "Echo", "Bravo"]);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("an open floor archives aged delegated workers without navigation, and new activity brings them back", async () => {
  const scripts = {
    Mira: [call("start", { name: "Alpha", message: "Check preview" }), say("Delegated check")],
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
    await page.goto(server.launch());
    await page.locator(".roster .sec-h", { hasText: "Agents 2" }).waitFor();
    await page.locator('.desk[data-name="Alpha"]').waitFor();
    await page.getByRole("button", { name: "Fold the rail" }).click();
    await expectStrip(page, ["Mira", "Alpha"]);
    await page.clock.fastForward(60 * 60 * 1000 + 60_000);
    await page.locator(".archive-open", { hasText: "Archive 1" }).waitFor({ state: "attached" });
    await page.locator(".roster .sec-h", { hasText: "Agents 1" }).waitFor({ state: "attached" });
    await page.locator('.desk[data-name="Alpha"]').waitFor({ state: "detached" });
    await expectStrip(page, ["Mira"]);
    await send(host, "Alpha", "Check again");
    await settled(host);
    await expectStrip(page, ["Mira", "Alpha"]);
    await page.getByRole("button", { name: "Open the rail" }).click();
    await page.locator(".archive-open", { hasText: "Archive 0" }).waitFor();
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
    await host.call(null, "start", { name: "Kit", message: "Check the preview" });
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
    const archive = page.getByRole("menuitem", { name: /Archive/ });
    assert.equal(await archive.getAttribute("aria-disabled"), "false");
    await archive.click();
    await kit.waitFor({ state: "detached" });
    await page.locator(".archive-open", { hasText: "Archive 1" }).click();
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
