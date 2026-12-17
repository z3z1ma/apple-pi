import assert from "node:assert/strict";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("the hover card previews live briefings and the reader keeps its place outside the conversation", async () => {
  const host = await startHost(
    tempDir("brief-state-"),
    tempDir("brief-work-"),
    scriptedProvider({ Mira: [], Kit: [] }).faux,
  );
  await host.call(null, "spawn", { name: "Kit", message: "" });
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(7000);
  await page.goto(server.launchAt("/agent/Kit"));
  const location = page.url().split("#")[0];
  const row = page.locator('nav .trajectory[data-name="Mira"]');
  const card = page.locator('.agent-card:popover-open[data-name="Mira"]');
  await row.hover();
  await card.waitFor();
  assert.equal(await card.locator(".brief-preview").count(), 0);
  const path = join(host.agentsRoot, host.store.trajectory("Mira")!.id, "briefing.md");
  writeFileSync(
    path,
    "## Search rollout\n\n**Staging verified.** All twelve checks passed, including the new relevance tests. Waiting for support to confirm coverage before the next rollout.\n\n- Keep traffic at 5%.\n- [Notes](https://example.org)\n- ![Chart](https://example.org/example.png)",
  );
  const preview = card.getByRole("button", { name: "Read Mira’s brief" });
  await preview.waitFor();
  assert.match(await preview.innerText(), /Staging verified/);
  assert.doesNotMatch(await preview.innerText(), /https:|\*\*/);
  await preview.click();
  const reader = page.getByRole("dialog", { name: "Mira · Briefing" });
  await reader.locator("strong").getByText("Staging verified.").waitFor();
  assert.equal(await reader.locator("a,img,iframe").count(), 0);
  assert.ok(await reader.locator("time").getAttribute("datetime"));
  assert.equal(await card.count(), 0);
  writeFileSync(path, "**Now live.**");
  await reader.getByText("Now live.").waitFor();
  await page.keyboard.press("Escape");
  await reader.waitFor({ state: "hidden" });
  assert.equal(page.url().split("#")[0], location);
  await row.click();
  const head = page.locator(".record-head");
  await head.locator(".mark").click();
  await reader.waitFor();
  await page.keyboard.press("Escape");
  await reader.waitFor({ state: "hidden" });
  assert.equal(await head.getByText("Brief", { exact: true }).count(), 0);
  await page.setViewportSize({ width: 320, height: 560 });
  const button = head.getByRole("button", { name: "Mira", exact: true });
  await button.focus();
  await button.press("Enter");
  await reader.waitFor();
  writeFileSync(
    path,
    "## Evidence\n\n" + "- Another test passed.\n".repeat(90) + "\n```\n" + "x".repeat(400) + "\n```",
  );
  await reader.getByText("Evidence", { exact: true }).waitFor();
  assert.ok(
    await reader.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight),
  );
  assert.ok(await reader.locator("article").evaluate((el) => el.scrollHeight > el.clientHeight));
  await reader.getByRole("button", { name: "Close" }).click();
  await reader.waitFor({ state: "hidden" });
  assert.ok(await button.evaluate((el) => el === document.activeElement));
  await button.click();
  unlinkSync(path);
  await reader.getByText("This briefing is no longer available.").waitFor();
  await reader.getByRole("button", { name: "Close" }).click();
  await button.waitFor({ state: "hidden" });
});
