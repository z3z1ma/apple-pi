import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, serve, settled, startHost, tempDir } from "./harness.ts";

test("agent history distinguishes archive from retirement, and retired records open by id even when their name is reused", async () => {
  const { faux } = scriptedProvider({ Kit: [say("Old Kit's report."), say("New Kit here.")] });
  const host = await startHost(tempDir("library-state-"), tempDir("library-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Kit", message: "Preview inspection" });
    await settled(host);
    const old = host.store.trajectory("Kit")!;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const launch = new URL(server.launch());
    launch.pathname = "/timeline";
    await page.goto(launch.toString());
    const kit = page.locator('.agents [data-agent="Kit"]');
    await kit.hover();
    const card = page.locator(".agent-card:popover-open");
    await card.getByRole("button", { name: "Write to Kit" }).waitFor();
    assert.equal(await card.getByRole("button", { name: "Record" }).count(), 0);
    await card.getByRole("button", { name: "Leave", exact: true }).click();
    await card.waitFor({ state: "hidden" });
    await page.locator(".archive-open", { hasText: "Leave 1" }).click();
    const archive = page.getByRole("region", { name: "Agents on leave" });
    const archiveRow = archive.locator(".archive-item", { hasText: "Kit" });
    await archiveRow.getByRole("button", { name: "Restore Kit" }).waitFor();
    await archiveRow.getByRole("button", { name: "Retire" }).click();
    const confirm = page.locator("dialog.confirm", { hasText: "Retire Kit?" });
    await confirm.getByRole("button", { name: "Retire", exact: true }).click();
    await page.waitForURL(`${server.url}agent/${old.id}`);
    await page.getByText("Old Kit's report.").waitFor();
    await host.call(null, "spawn", { name: "Kit", message: "Different job" });
    await settled(host);
    await page.getByRole("button", { name: "Nucleus", exact: true }).click();
    await page.evaluate(() => document.documentElement.style.setProperty("--rail", "256px"));
    const footer = page.locator(".rail > .keys");
    const footerBox = (await footer.boundingBox())!;
    for (const selector of [".archive-open", ".retired-open", ".settings-open", ".key-hint"]) {
      const button = (await footer.locator(selector).first().boundingBox())!;
      assert.ok(
        button.x >= footerBox.x && button.x + button.width <= footerBox.x + footerBox.width - 32,
        `${selector} fits in the footer`,
      );
      assert.ok(button.y + button.height <= footerBox.y + footerBox.height, `${selector} is not clipped`);
    }
    await page.locator(".retired-open").click();
    const retired = page.getByRole("region", { name: "Retired agents" });
    const row = retired.locator(".retired-item", { hasText: "Kit" });
    await row.getByText("Preview inspection").waitFor();
    await retired.getByRole("button", { name: /Leave/ }).click();
    await archive.getByText("No agents on leave").waitFor();
    await archive.getByRole("button", { name: "Retired", exact: true }).click();
    await row.getByText("Preview inspection").waitFor();
    assert.equal(await retired.getByRole("button", { name: /Restore/ }).count(), 0);
    const search = retired.getByRole("searchbox", { name: "Search retired agents" });
    await search.fill("not found");
    await retired.getByText("No match", { exact: true }).waitFor();
    await search.fill("inspection");
    await row.getByRole("button", { name: "Kit" }).click();
    await page.waitForURL(`${server.url}agent/${old.id}`);
    await page.getByText("Old Kit's report.").waitFor();
    assert.equal(await page.locator(".record-head .btn.stop").count(), 0);
    assert.notEqual(host.store.trajectory("Kit")!.id, old.id);
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});

test("retired history browses bounded recent pages and searches beyond them", async () => {
  const host = await startHost(
    tempDir("library-pages-state-"),
    tempDir("library-pages-work-"),
    scriptedProvider({}).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const names = Array.from({ length: 52 }, (_, i) => `Library${String(i).padStart(2, "0")}`);
    for (const name of names) {
      host.store.addTrajectory(
        { name, id: randomUUID(), cwd: host.cwd, started_by: null },
        { base_seq: -1, messages: [], origin: "start", note: null },
      );
    }
    await host.call(null, "retire", { names });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".retired-open").click();
    const retired = page.getByRole("region", { name: "Retired agents" });
    const entries = retired.locator(".retired-item");
    await retired.getByText("1–50 retired · newest first").waitFor();
    assert.equal(await entries.count(), 50);
    await retired.getByRole("button", { name: "Older" }).click();
    await retired.getByText("51–52 retired · newest first").waitFor();
    assert.equal(await entries.count(), 2);
    const olderName = await entries.first().locator(".chip").innerText();
    await retired.getByRole("button", { name: "Newer" }).click();
    await retired.getByText("1–50 retired · newest first").waitFor();
    const search = retired.getByRole("searchbox", { name: "Search retired agents" });
    await search.fill(olderName.trim());
    await retired.getByRole("button", { name: olderName.trim() }).waitFor();
    assert.equal(await entries.count(), 1);
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});

test("Leave cleanup previews all matches, rejects stale batches, and runs automatically only after opt-in", async () => {
  const host = await startHost(tempDir("cleanup-state-"), tempDir("cleanup-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const db = new DatabaseSync(join(host.stateDir, "workspace.db"));
  try {
    for (const [name, days] of [
      ["Old", 35],
      ["Older", 40],
      ["Recent", 3],
    ] as const) {
      host.store.addTrajectory(
        { name, id: randomUUID(), cwd: host.cwd, started_by: null },
        { base_seq: -1, messages: [], origin: "start", note: null },
      );
      const at = new Date(Date.now() - 86400000 * days).toISOString();
      db.prepare("UPDATE trajectories SET created_at=?, idle_since=? WHERE name=?").run(at, at, name);
    }
    db.prepare("UPDATE trajectories SET held=1 WHERE name='Recent'").run();
    const recent = host.store.trajectory("Recent")!;
    host.store.addFact(recent.id, "An agent ended its run.", { wake: true });
    await host.call("Mira", "send", { to: ["Recent"], wake: true, message: "Queued while stopped" });
    const interrupted = host.store.trajectory("Older")!;
    host.store.addFact(interrupted.id, "Host restarted.", { kind: "interruption" });
    assert.ok(host.state().trajectories.find((t) => t.id === interrupted.id)?.interrupted);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript((marks) => localStorage.setItem("apple-pi-done", JSON.stringify(marks)), {
      [recent.id]: 0,
      [interrupted.id]: 0,
    });
    page.setDefaultTimeout(7000);
    await page.clock.install();
    await page.goto(server.launch());
    const open = page.locator(".archive-open");
    const cleanup = page.locator(".leave-cleanup");
    const confirm = page.locator("dialog.confirm");
    const retire = cleanup.getByRole("button", { name: "Retire 2…" });
    await open.click();
    await cleanup.getByText(/Auto off/).click();
    await page.getByRole("searchbox", { name: "Search agents on leave" }).fill("Recent");
    await cleanup.getByText("Inactive for less than the threshold · 1").click();
    assert.match(await cleanup.innerText(), /Recent/);
    await retire.click();
    assert.match(await confirm.innerText(), /Eligible now \(2\): Older, Old/);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await page.clock.fastForward(61000);
    assert.ok(host.store.trajectory("Old"));
    if (!(await cleanup.isVisible())) await open.click();
    await retire.click();
    const original = host.store.trajectory("Old")!.idle_since;
    const change = db.prepare("UPDATE trajectories SET idle_since=? WHERE name='Old'");
    change.run(new Date().toISOString());
    const response = () => page.waitForResponse((r) => r.url().endsWith("/api/retire-batch"));
    const stale = response();
    await confirm.getByText("Retire", { exact: true }).click();
    assert.equal((await stale).status(), 409);
    assert.ok(host.store.trajectory("Older"));
    change.run(original);
    if (!(await cleanup.isVisible())) await open.click();
    await retire.click();
    const manual = response();
    await confirm.getByText("Retire", { exact: true }).click();
    assert.equal((await manual).status(), 200);
    assert.equal(host.store.trajectory("Old"), undefined);
    assert.equal(host.store.trajectory("Older"), undefined);
    if (!(await cleanup.isVisible())) await open.click();
    await cleanup.getByRole("spinbutton").fill("2");
    await cleanup.getByText("Enable automatic retirement…").click();
    await confirm.getByText("Enable", { exact: true }).click();
    await page.waitForFunction(() =>
      Object.keys(localStorage).some((k) => k.includes("retire-inactive") && localStorage[k] === "48"),
    );
    // Simulate an existing authorization created before stopped agents could qualify.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.endsWith(":idle"))!;
      localStorage.setItem(key.slice(0, -":idle".length), localStorage[key]);
      localStorage.removeItem(key);
    });
    await page.reload();
    await open.click();
    await cleanup.getByText(/Auto after 2 days/).click();
    await cleanup.getByText(/current automatic rule skips stopped, interrupted and waiting agents/).waitFor();
    await page.clock.fastForward(61000);
    assert.ok(host.store.trajectory("Recent"));
    await cleanup.getByText("Update automatic retirement…").click();
    await confirm.getByText("Enable", { exact: true }).click();
    await page.waitForFunction(() =>
      Object.keys(localStorage).some((k) => k.endsWith(":idle") && localStorage[k] === "48"),
    );
    await page.reload();
    await open.click();
    await cleanup.getByText(/Auto after 2 days/).click();
    await cleanup.getByRole("button", { name: "Retire 1…" }).waitFor();
    await page.keyboard.press("Escape");
    const automatic = response();
    await page.clock.fastForward(61000);
    assert.equal((await automatic).status(), 200);
    assert.equal(host.store.trajectory("Recent"), undefined);
    const mira = host.store.trajectory("Mira")!;
    const bounces = host.store.pendingDeliveries(mira.id).filter((m) => m.body.startsWith("Delivery failed:"));
    assert.equal(bounces.length, 1);
    assert.equal(bounces[0]!.wake, 0);
    assert.match(bounces[0]!.body, /Recent retired before receiving queued mail \(message IDs: \d+\)/);
    await open.click();
    await cleanup.getByText("Turn off").click();
    await cleanup.getByText(/Auto off/).waitFor();
  } finally {
    db.close();
    await browser.close();
    await server.close();
    await host.stop();
  }
});
