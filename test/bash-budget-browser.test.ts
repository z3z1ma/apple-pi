import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

test("the Bash capacity slider and exact field stage an adjustable budget, including zero", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  host.setBashBudget(8);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  const meter = page.getByRole("button", { name: "Bash 0 of 8 reserved, 0 queued" });
  const popover = page.locator("#bash-budget");
  const slider = popover.getByRole("slider", { name: "Adjust capacity" });
  const exact = popover.getByRole("spinbutton", { name: "Exact budget" });
  const set = popover.getByRole("button", { name: "Set" });
  await meter.click();
  await until(async () => (await exact.inputValue()) === "8", "field initialized from current budget");
  assert.equal(await slider.inputValue(), "8");
  const narrow = popover.getByRole("button", { name: "Narrow Bash capacity range" });
  const widen = popover.getByRole("button", { name: "Widen Bash capacity range" });
  assert.equal(await narrow.isDisabled(), true, "cannot narrow below the draft target");
  const initialScale = Number(await slider.getAttribute("max"));
  await widen.click();
  await until(async () => Number(await slider.getAttribute("max")) === initialScale * 10, "wider scale");
  assert.equal(await exact.inputValue(), "8", "zoom leaves the draft unchanged");
  await narrow.click();
  await until(async () => Number(await slider.getAttribute("max")) === initialScale, "restored scale");
  assert.equal(await exact.inputValue(), "8");

  await slider.press("Home");
  assert.equal(await exact.inputValue(), "0");
  assert.equal(host.state().bash.total, 8, "slider edits are staged");
  await slider.press("ArrowRight");
  assert.equal(await exact.inputValue(), "1");
  await slider.press("Home");
  await set.click();
  await until(() => host.state().bash.total === 0, "zero budget applied");
  await popover.waitFor({ state: "hidden" });
  const paused = page.getByRole("button", { name: "Bash 0 of 0 reserved, 0 queued" });
  await paused.click();
  await until(async () => (await exact.inputValue()) === "0", "reopened at zero");
  await exact.fill("123.4567");
  await until(
    async () => Number(await slider.getAttribute("max")) >= 123.4567,
    "exact values may extend the slider scale",
  );
  await set.click();
  await until(() => host.state().bash.total === 123.4567, "fractional budget applied exactly");
  await popover.waitFor({ state: "hidden" });

  host.setBashBudget(6.25);
  await page.getByRole("button", { name: "Bash 0 of 6.25 reserved, 0 queued" }).click();
  await until(async () => (await exact.inputValue()) === "6.25", "reopening reads the live host budget");
  await exact.fill("12.5");
  await page.keyboard.press("Escape");
  assert.equal(host.state().bash.total, 6.25, "dismissed edits are not applied");
});
