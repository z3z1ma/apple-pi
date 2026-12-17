import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send as tell, serve, settled, startHost, tempDir } from "./harness.ts";

test("the unpaired Codebase composer distinguishes draft context from delivery and exposes the keyboard picker", async () => {
  const cwd = tempDir("codebase-composer-work-");
  writeFileSync(join(cwd, "README.md"), "Working notes\n");
  const host = await startHost(
    tempDir("codebase-composer-state-"),
    cwd,
    scriptedProvider({ Mira: [say("Ready.")], Kit: [say("I have an update.")] }).faux,
  );
  await tell(host, "Mira", "Stand by.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.getByRole("region", { name: "Go to" }).getByRole("button", { name: "Codebase", exact: true }).click();
  const composer = page.getByRole("form", { name: "Codebase composer" });
  const draft = composer.getByRole("textbox", { name: "Codebase draft" });
  const unaddressed = composer.getByText("No recipient yet", { exact: true });
  const mention = composer.getByRole("button", { name: "Mention an agent, task, or file" });
  const send = composer.locator("button.send");
  const advance = composer.getByRole("button", { name: "Send and next" });
  await page.getByRole("button", { name: "Open composer", exact: true }).click();
  await unaddressed.waitFor();
  // Let Kit become unread in Codebase instead of being marked seen by the initial Floor desk.
  await host.call(null, "spawn", { name: "Kit", message: "Stand by." });
  await settled(host);
  assert.equal(await draft.getAttribute("placeholder"), "Write a draft…");
  assert.equal(await composer.locator(".refs-row").count(), 0, "nothing in the editor is attached by default");
  assert.ok(await send.isDisabled(), "an unaddressed draft cannot send");
  assert.equal(await advance.count(), 0, "unaddressed drafts do not offer a next destination");
  await page.getByRole("button", { name: "Choose chat beside editor" }).click();
  await page.getByRole("option", { name: "Mira", exact: true }).click();
  await composer.locator('.recipient[data-name="Mira"]').waitFor();
  assert.equal(await advance.count(), 0, "an empty addressed draft does not offer to send and advance");
  await page.goBack();
  await unaddressed.waitFor();
  await draft.evaluate((input) => input.blur());
  const idleField = await draft.boundingBox();
  const panel = page.getByRole("region", { name: "Writing panel" });
  const frame = () => panel.evaluate((element) => getComputedStyle(element).borderColor);
  const border = await frame();
  await draft.focus();
  assert.equal(await frame(), border, "focusing the draft leaves the surrounding frame unchanged");
  assert.equal(await draft.evaluate((element) => getComputedStyle(element).outlineStyle), "none");
  const focusedField = await draft.boundingBox();
  assert.ok(idleField && focusedField && focusedField.height > idleField.height);

  await draft.fill("Look at the notes");
  await mention.click();
  assert.ok(await draft.evaluate((node) => node === document.activeElement));
  await draft.press("R");
  const file = page.getByRole("option", { name: /README\.md/ });
  await file.waitFor();
  await file.click();
  await composer.locator(".refs-row button.ref[data-ref*='README.md@sha256:']").waitFor();
  assert.equal((await draft.inputValue()).trim(), "Look at the notes");
  await unaddressed.waitFor();
  assert.ok(await send.isDisabled(), "context alone does not address the draft");

  await page.setViewportSize({ width: 320, height: 560 });
  const mentionTarget = await mention.boundingBox();
  assert.ok(mentionTarget && mentionTarget.width >= 44 && mentionTarget.height >= 44);
  await mention.tap();
  await draft.press("M");
  await page.getByRole("option", { name: /Mira/ }).waitFor();
  await draft.press("Enter");
  await composer.locator('.recipient[data-name="Mira"]').waitFor();
  await unaddressed.waitFor({ state: "hidden" });
  assert.equal(await send.innerText(), "Send to Mira");
  assert.ok(await send.isEnabled());
  assert.ok(await advance.isEnabled(), "an addressed draft can send and advance to unread Kit");
  assert.equal(await advance.innerText(), "", "only the icon is visible at narrow widths");
  const [advanceTarget, sendTarget, tools] = await Promise.all([
    advance.boundingBox(),
    send.boundingBox(),
    composer.locator(".composer-tools").boundingBox(),
  ]);
  assert.ok(advanceTarget && sendTarget && tools);
  assert.ok(advanceTarget.width >= 44 && advanceTarget.height >= 44);
  assert.ok(advanceTarget.x >= tools.x + tools.width && sendTarget.x >= advanceTarget.x + advanceTarget.width);
  assert.match(await draft.inputValue(), /^Look at the notes @Mira\s$/);
  assert.ok(await composer.evaluate((node) => node.scrollWidth <= node.clientWidth));
});
