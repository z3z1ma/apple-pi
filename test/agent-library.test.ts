import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, serve, settled, startHost, tempDir } from "./harness.ts";

test("agent history distinguishes archive from retirement, and retired records open by id even when their name is reused", async () => {
  const { faux } = scriptedProvider({ Kit: [say("Old Kit's report."), say("New Kit here.")] });
  const host = await startHost(tempDir("library-state-"), tempDir("library-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "start", { name: "Kit", message: "Preview inspection" });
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
    await host.call(null, "start", { name: "Kit", message: "Different job" });
    await settled(host);
    await page.getByRole("button", { name: "Floor", exact: true }).click();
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
