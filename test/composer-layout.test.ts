import assert from "node:assert/strict";
import { test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { launchBrowser, say, scriptedProvider, serve, settled, startHost, tempDir } from "./harness.ts";

async function checkPicker(page: Page, composer: Locator) {
  const field = composer.getByRole("textbox", { name: "Message draft" });
  await page.setViewportSize({ width: 420, height: 440 });
  await composer.getByRole("button", { name: "Mention an agent, task, or file" }).click();
  const picker = page.getByRole("listbox", { name: "Mention" });
  await picker.waitFor();
  const popup = await picker.boundingBox();
  assert.ok(popup && popup.x >= 0 && popup.y >= 0 && popup.x + popup.width <= 420 && popup.y + popup.height <= 440);
  assert.equal(await field.getAttribute("aria-controls"), await picker.getAttribute("id"));
  const active = await field.getAttribute("aria-activedescendant");
  assert.ok(active && (await picker.locator(`[id="${active}"]`).getAttribute("aria-selected")) === "true");
  await field.press("Escape");
  await picker.waitFor({ state: "hidden" });
  assert.ok(await field.evaluate((element) => document.activeElement === element));
  await field.press("Backspace");
  await page.setViewportSize({ width: 420, height: 900 });
}

test("the composer keeps the writing surface and the grouped send controls usable at both desktop and narrow widths", async () => {
  const host = await startHost(
    tempDir("composer-layout-state-"),
    tempDir("composer-layout-work-"),
    scriptedProvider({ Mira: [], Sol: [say("A review is ready.")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await page.goto(server.launch());
  await page.locator(".hostbar").waitFor();
  await page.goto(new URL("/agent/Mira", server.url).href);
  const composer = page.locator("form.composer");
  const field = composer.locator("textarea");
  const toolbar = composer.locator(".composer-toolbar");
  await field.fill("Review the evidence and note any uncertainty.\n\nKeep the existing draft intact.");
  await host.call(null, "spawn", { name: "Sol", message: "Review the brief." });
  await settled(host);
  const send = composer.locator("button.send");
  const next = composer.getByRole("button", { name: "Send and next" });
  const attach = composer.getByRole("button", { name: "Add attachments" });
  const park = composer.getByRole("button", { name: "Park prompt" });
  await next.waitFor();
  for (const width of [1440, 420]) {
    await page.setViewportSize({ width, height: 900 });
    const [box, words, tools, primary, secondary] = await Promise.all([
      composer.boundingBox(),
      field.boundingBox(),
      toolbar.boundingBox(),
      send.boundingBox(),
      next.boundingBox(),
    ]);
    assert.ok(box && words && tools && primary && secondary);
    const watermark = page.locator(".chat-watermark");
    const frame = await page.locator(".log-frame").boundingBox();
    const mark = await watermark.boundingBox();
    assert.ok(frame && mark);
    assert.ok(Math.abs(mark.x + mark.width / 2 - (frame.x + frame.width / 2)) <= 1);
    assert.ok(Math.abs(mark.y + mark.height / 2 - (frame.y + frame.height / 2)) <= 1);
    assert.ok(mark.width <= frame.width && mark.height <= frame.height);
    assert.equal(await watermark.getAttribute("aria-hidden"), "true");
    assert.equal(await watermark.evaluate((element) => getComputedStyle(element).pointerEvents), "none");
    assert.equal(await watermark.innerHTML(), await page.locator(".brand-glyph").innerHTML());
    assert.ok(words.width >= box.width - 4, "writing field uses the full width of the composer");
    assert.ok(tools.y >= words.y + words.height - 1, "actions sit below the words");
    assert.ok(primary.x >= secondary.x + secondary.width - 1, "primary Send follows the secondary action");
    assert.ok(primary.x + primary.width <= box.x + box.width + 1);
    assert.ok((await attach.isVisible()) && (await park.isVisible()));
    assert.ok(
      await composer.evaluate((element) => element.scrollWidth <= element.clientWidth),
      "no horizontal overflow",
    );
  }
  const original = await field.inputValue();
  const compact = (await field.boundingBox())!;
  await composer.getByRole("button", { name: "Expand draft" }).click();
  assert.ok((await field.boundingBox())!.height > compact.height);
  assert.ok(await field.evaluate((area) => area === document.activeElement));
  await field.press("Escape");
  assert.equal((await field.boundingBox())!.height, compact.height);
  assert.equal(await field.inputValue(), original);
  await checkPicker(page, composer);
  await composer
    .locator('input[type="file"]')
    .setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Reference notes") });
  await composer.locator(".composer-attachment", { hasText: "notes.txt" }).waitFor();
  await park.click();
  await composer.getByRole("button", { name: "Prompt stash" }).click();
  await composer.locator(".parked-prompt").getByText("To: Mira").waitFor();
  await composer.getByRole("button", { name: "Restore as addressed" }).click();
  assert.match(await field.inputValue(), /Keep the existing draft intact/);
  await composer.locator(".composer-attachment", { hasText: "notes.txt" }).waitFor();
  assert.equal(await send.innerText(), "Send to Mira");
  await page.goto(new URL("/floor", server.url).href);
  const draft = page.getByRole("textbox", { name: "Message draft" });
  await draft.fill("Review this draft.");
  await page.locator("form.composer .new-recipient").click();
  await page.locator("form.composer .starts").waitFor();
  assert.equal(await draft.inputValue(), "Review this draft.");
  assert.ok(await draft.evaluate((area) => area === document.activeElement));
  await page.getByRole("button", { name: "Do not start a new agent" }).click();
  await draft.fill("");
});
