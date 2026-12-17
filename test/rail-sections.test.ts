import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const before = { targetPosition: { x: 30, y: 5 } };

async function openSession(page: Page, kind: "terminal" | "browser") {
  await page.getByRole("button", { name: "Open terminal or browser" }).click();
  await page.getByRole("menuitem", { name: `Open ${kind}`, exact: true }).click();
  await page.waitForURL((url) => url.pathname.startsWith(`/${kind}/`));
  return new URL(page.url()).pathname.split("/").at(-1)!;
}

test("rail sections move with their contents and remember independent folds", async () => {
  const host = await startHost(
    tempDir("rail-sections-state-"),
    tempDir("rail-sections-work-"),
    scriptedProvider({}).faux,
  );
  const dir = join(host.sharedRoot, "instruments");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "report.html"), "<p>Report</p>");
  await host.call("Mira", "send", { request: "human", message: "Publish the report?" });
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(server.launch());
  await openSession(page, "terminal");
  const rail = page.locator(".rail");
  const sections = [
    ["instruments", ".place"],
    ["needs", ".need"],
    ["agents", '.agents [data-walk="Mira"]'],
    ["machine", ".machine .proc.terminal"],
  ] as const;
  const heading = (name: string) => rail.locator(`[data-section="${name}"]`);
  for (const [name, selector] of sections) {
    await rail.locator(selector).waitFor();
    assert.equal(await heading(name).getAttribute("aria-expanded"), "true");
    assert.equal(await heading(name).getAttribute("draggable"), "true");
  }
  await heading("machine").dragTo(heading("instruments"), before);
  const order = () =>
    rail.locator("[data-section]").evaluateAll((buttons) => buttons.map((b) => b.getAttribute("data-section")));
  const moved = ["machine", "instruments", "needs", "agents"];
  assert.deepEqual(await order(), moved);
  const terminal = await rail.locator(".machine .proc.terminal").boundingBox();
  const instruments = await heading("instruments").boundingBox();
  assert.ok(terminal && instruments && terminal.y < instruments.y, "the session moved with Machine");
  for (const [name, selector] of sections) {
    await heading(name).click();
    await rail.locator(selector).waitFor({ state: "hidden" });
    assert.equal(await heading(name).getAttribute("aria-expanded"), "false");
  }
  await page.reload();
  for (const [name] of sections) await heading(name).waitFor();
  assert.deepEqual(await order(), moved);
  for (const [name, selector] of sections) {
    assert.equal(await heading(name).getAttribute("aria-expanded"), "false");
    await heading(name).press("Enter");
    await rail.locator(selector).waitFor();
    assert.equal(await heading(name).getAttribute("aria-expanded"), "true");
  }
});

test("machine sessions reorder across kinds, persist and drag to a split without navigating", async () => {
  const host = await startHost(
    tempDir("rail-sessions-state-"),
    tempDir("rail-sessions-work-"),
    scriptedProvider({}).faux,
  );
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(server.launch());
  const terminal = await openSession(page, "terminal");
  const browser = await openSession(page, "browser");
  await page.getByRole("link", { name: "Nucleus", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.locator("section.nucleus").waitFor();
  assert.equal(await page.getByRole("button", { name: "Floor", exact: true }).count(), 0);
  const row = (kind: string) => page.locator(`.machine .proc.${kind}`);
  const above = async (first: string, last: string) => {
    const top = await row(first).boundingBox();
    const bottom = await row(last).boundingBox();
    assert.ok(top && bottom && top.y < bottom.y, `${first} before ${last}`);
  };
  await above("terminal", "browser");
  await row("browser").dragTo(row("terminal"), before);
  await above("browser", "terminal");
  await page.reload();
  await above("browser", "terminal");
  for (const [kind, id] of [
    ["terminal", terminal],
    ["browser", browser],
  ] as const) {
    await row(kind).dragTo(page.locator("main.main"));
    await page.locator(`.panel .${kind}-view:visible`).waitFor();
    const url = new URL(page.url());
    assert.equal(url.pathname, "/");
    assert.equal(url.searchParams.get("panel"), `${kind}:${id}`);
  }
});

test("navigation, instruments and the Needs you queue follow independent manual orders", async () => {
  const host = await startHost(tempDir("rail-items-state-"), tempDir("rail-items-work-"), scriptedProvider({}).faux);
  const dir = join(host.sharedRoot, "instruments");
  mkdirSync(dir, { recursive: true });
  for (const name of ["report", "notes"]) writeFileSync(join(dir, `${name}.html`), "<p>Report</p>");
  await host.call("Mira", "send", { request: "human", message: "Publish the report?" });
  await host.call("Mira", "send", { request: "human", message: "Update the notes?" });
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(server.launch());
  const rail = page.locator(".rail");
  const groups = [".go-to .row.go", ".places .place", ".need"];
  const firstIds = [];
  for (const group of groups) {
    const items = rail.locator(group);
    const second = await items.nth(1).getAttribute("data-rail-item");
    assert.ok(second);
    await items.nth(1).dragTo(items.first(), before);
    assert.equal(await items.first().getAttribute("data-rail-item"), second);
    firstIds.push(second);
  }
  await page.reload();
  for (const [i, group] of groups.entries())
    assert.equal(await rail.locator(group).first().getAttribute("data-rail-item"), firstIds[i]);
  await rail.locator('[data-section="agents"]').click();
  await page.keyboard.press("f");
  await rail.locator(".filter input:focus").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("n");
  await page.locator("dialog.sheet[open]").getByText("Update the notes?", { exact: true }).waitFor();
});
