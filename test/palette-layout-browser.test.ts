import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

test("command palette keeps the keyboard choice in view and exposes record search on touch", async () => {
  const host = await startHost(
    tempDir("palette-state-"),
    tempDir("palette-work-"),
    scriptedProvider({
      Mira: [say("After several attempts we checked all the instruments and the calibration passed.")],
    }).faux,
  );
  await send(host, "Mira", "Run the check.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 320, height: 600 }, hasTouch: true, isMobile: true });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Go to or do anything" }).click();
  const palette = page.getByRole("dialog", { name: "Go to or do anything" });
  const commands = palette.getByRole("combobox", { name: "Go to or do" });
  await commands.press("ArrowUp"); // Wrap from the first choice to the last, which is below the viewport.
  await until(
    () =>
      palette.evaluate((dialog) => {
        const option = dialog.querySelector('[role="option"][aria-selected="true"]')?.getBoundingClientRect();
        const list = dialog.querySelector('[role="listbox"]')?.getBoundingClientRect();
        return Boolean(option && list && option.top >= list.top && option.bottom <= list.bottom);
      }),
    "the selected result scrolls into view",
  );
  const scope = palette.getByRole("button", { name: "Records", exact: true });
  assert.ok((await scope.boundingBox())!.height >= 44);
  await scope.tap();
  const search = palette.getByRole("combobox", { name: "Search every record" });
  assert.ok(await search.evaluate((element) => element === document.activeElement));
  await search.fill("calibration");
  await palette.getByRole("option", { name: /calibration/ }).waitFor();
  const match = palette.locator(".found mark").first();
  assert.ok(
    await match.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const line = node.parentElement!.getBoundingClientRect();
      return box.left >= line.left && box.right <= line.right && node.scrollWidth <= node.clientWidth;
    }),
    "long context cannot push the match out of view",
  );
  await palette.getByRole("button", { name: "Clear search" }).tap();
  assert.equal(await search.inputValue(), "");
  assert.ok(await search.evaluate((element) => element === document.activeElement));
  await palette.getByRole("button", { name: "Close command palette" }).tap();
  await palette.waitFor({ state: "hidden" });
});
