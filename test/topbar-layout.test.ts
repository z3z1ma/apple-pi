import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

test("host controls fit and stay available when the bar compacts", async () => {
  const host = await startHost(
    tempDir("apple-pi-state-"),
    tempDir("apple-pi-work-"),
    scriptedProvider({ Mira: [say("Here.")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  await send(host, "Mira", "Hello");
  await settled(host);
  host.setBashBudget(500);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  await page.locator(".hostbar .bash-meter").waitFor();
  for (const width of [1440, 1241, 1120, 1101, 1024, 851, 760, 480, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const control of await page
      .locator(".hostbar > :is(button, a), .hostbar .group > button, .stop-all button")
      .all()) {
      if (!(await control.isVisible())) continue;
      const box = (await control.boundingBox())!;
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1, `control fits ${width}: ${JSON.stringify(box)}`);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const plate = page.locator(".hostbar .host-plate");
  await plate.click();
  await page.locator(".host-tools button", { hasText: "Bash" }).click();
  const budget = page.locator("#bash-budget:popover-open");
  await budget.getByRole("spinbutton", { name: "Exact budget" }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#bash-budget").waitFor({ state: "hidden" });
  if (!(await page.locator("#host-facts").isVisible())) await plate.click();
  await page.locator(".host-tools button", { hasText: "Usage history" }).click();
  await page.getByRole("dialog", { name: "Usage history" }).getByRole("rowheader", { name: "Mira" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Usage history" }).waitFor({ state: "hidden" });
  await page.locator("#host-facts").waitFor({ state: "hidden" });
  await plate.click();
  await page.locator(".host-tools button", { hasText: "Checkpoint" }).click();
  await page.locator("dialog.checkpoint[open]").waitFor();
});
