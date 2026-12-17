import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, serve, settled, startHost, tempDir } from "./harness.ts";

test("floor rows keep agent state and latest work in a narrow touch viewport", async () => {
  const agent = "performance-review-sweep";
  const latest = "A useful reply for the floor.";
  const host = await startHost(
    tempDir("floor-state-"),
    tempDir("floor-work-"),
    scriptedProvider({ [agent]: [say(latest)] }).faux,
  );
  await host.call(null, "spawn", { name: agent, message: "Check the report." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 320, height: 840 }, hasTouch: true, isMobile: true });
  await page.goto(server.launchAt("/floor"));
  const density = page.getByRole("group", { name: "Density" });
  const rows = density.getByRole("button", { name: "Rows" });
  await rows.click();
  await page.waitForURL(/density=rows/);
  const lane = page.locator(`.lane[data-name="${agent}"]`);
  const status = lane.locator(".word");
  const preview = lane.getByText(latest, { exact: true });
  await preview.waitFor();
  const statusBox = await status.boundingBox();
  const previewBox = await preview.boundingBox();
  assert.ok(statusBox && previewBox && previewBox.y > statusBox.y, "work gets its own line below the state");
  assert.ok(await lane.evaluate((el) => el.scrollWidth <= el.clientWidth), "no row content spills off-screen");

  await page.keyboard.press("v");
  await page.waitForURL(/density=desks/);
  const pin = page.locator(`.desk[data-name="${agent}"] .pin`);
  await pin.waitFor();
  assert.equal(await pin.evaluate((el) => getComputedStyle(el).opacity), "1", "touch users can find the pin");
});
