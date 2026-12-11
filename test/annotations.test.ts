import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import {
  annotationText,
  imageFragment,
  imagePoint,
  regionBetween,
  regionReference,
} from "../src/ui/annotation-model.ts";
import {
  call,
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;

test("annotation text keeps its exact target and quoted words; image regions use natural pixels", () => {
  assert.equal(
    annotationText({ reference: "entry:Mira/abc#stdout:L2-L3", label: "output", quote: "hello\nworld" }, " why? "),
    "Comment on output (entry:Mira/abc#stdout:L2-L3)\n> hello\n> world\nwhy?",
  );
  const a = imagePoint(25, 50, 100, 100, 400, 200);
  const b = imagePoint(75, -10, 100, 100, 400, 200);
  assert.deepEqual(a, [100, 100]);
  assert.deepEqual(b, [300, 0]);
  const region = regionBetween(a, b);
  assert.deepEqual(region, [100, 0, 200, 100]);
  assert.equal(regionReference("file:/image@sha256:abc", region), "file:/image@sha256:abc#rect=100,0,200,100");
  const record = regionReference("entry:Mira/abc#image=2", region);
  assert.equal(record, "entry:Mira/abc#image=2&rect=100,0,200,100");
  assert.deepEqual(imageFragment(record), { image: "2", attachment: null, region });
});

async function comment(page: Page, words: string) {
  const dialog = page.locator(".annotation-dialog[open]");
  await dialog.locator("textarea").fill(words);
  await dialog.getByRole("button", { name: /^Add to draft/ }).click();
  await dialog.waitFor({ state: "detached" });
}

test("prose, stdout, file lines and an image region accumulate cited comments in the current unsent draft", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const notes = join(work, "notes.txt");
  const pic = join(work, "shape.svg");
  writeFileSync(notes, "one\ntwo\nthree\n");
  writeFileSync(
    pic,
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>',
  );
  const host = await startHost(
    stateDir,
    work,
    scriptedProvider({
      Mira: [call("bash", { command: "printf 'alpha\\nbeta\\n'" }), say("A precise conclusion."), say("Seen.")],
    }).faux,
  );
  await send(host, "Mira", "Go.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    const origin = new URL(server.url).origin;
    const agent = `${origin}/agent/Mira`;
    const field = page.locator("form.composer textarea");
    const messages = () => rows(stateDir, "SELECT body FROM messages").length;
    const before = messages();
    await page.goto(agent);
    await field.fill("Start with this.");
    const prose = page.locator(".log .said p", { hasText: "A precise conclusion." });
    const entry = await prose.evaluate((p) => p.closest<HTMLElement>("article")!.dataset.entry!);
    await prose.evaluate((p) => {
      const range = document.createRange();
      range.selectNodeContents(p);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      dispatchEvent(new PointerEvent("pointerup"));
    });
    await page.locator(".quote-tools").getByRole("button", { name: "Comment" }).waitFor();
    await prose.click({ button: "right", position: { x: 10, y: 8 } });
    await page
      .locator(".evidence-menu:popover-open")
      .getByRole("menuitem", { name: /^Comment/ })
      .click();
    await comment(page, "Explain the conclusion.");
    const proseRef = `entry:Mira/${entry}`;
    await page.locator(`.composer .ref[data-ref="${proseRef}"]`).waitFor();
    assert.match(
      await field.inputValue(),
      /Start with this\.\n\nComment on .*\n> A precise conclusion\.\nExplain the conclusion\./,
    );
    const result = host.entries("Mira").find(({ entry }) => (entry as any).message?.role === "toolResult")!.entry.id;
    const outputRef = `entry:Mira/${result}#stdout:L1-L2`;
    await page.goto(`${agent}?entry=${result}&line=stdout:1-2`);
    await page.locator("article.has-lines .entry-actions").getByRole("button", { name: "Comment" }).click();
    await comment(page, "Compare these lines.");
    await page.locator(`.composer .ref[data-ref="${outputRef}"]`).waitFor();
    const fileRef = `file:${notes}@${revision(notes)}#L2-L3`;
    await page.goto(`${agent}?panel=${encodeURIComponent(fileRef)}`);
    await page.locator('.file-view .line[data-line="3"] pre').click({ button: "right" });
    await page
      .locator(".evidence-menu:popover-open")
      .getByRole("menuitem", { name: /^Comment/ })
      .click();
    await comment(page, "Check these words.");
    await page.locator(`.composer .ref[data-ref="${fileRef}"]`).waitFor();
    const imageRef = `file:${pic}@${revision(pic)}`;
    await page.goto(`${agent}?panel=${encodeURIComponent(imageRef)}`);
    const image = page.locator(".evidence .annotation-image-stage img");
    await image.waitFor();
    await image.evaluate((img) => (img as HTMLImageElement).decode());
    const box = (await image.boundingBox())!;
    await page.mouse.move(box.x + box.width / 4, box.y + box.height / 4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.up();
    await page.locator(".evidence .annotation-image-actions").getByRole("button", { name: "Comment" }).click();
    await comment(page, "Check the color here.");
    const regionRef = `${imageRef}#rect=50,25,50,25`;
    await page.locator(`.composer .ref[data-ref="${regionRef}"]`).waitFor();
    assert.equal(messages(), before, "saving comments does not send anything");
    await page.locator("form.composer button.send").click();
    await until(() => messages() > before, "explicit send");
    const body = rows(stateDir, "SELECT body FROM messages ORDER BY id DESC LIMIT 1")[0]?.[0] as string;
    for (const ref of [proseRef, outputRef, fileRef, regionRef]) assert.ok(body.includes(ref));
    for (const text of [
      "Explain the conclusion.",
      "Compare these lines.",
      "Check these words.",
      "Check the color here.",
    ])
      assert.ok(body.includes(text));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("ordinary record pictures and message attachment images are independently addressable", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const host = await startHost(stateDir, work, scriptedProvider({ Mira: [say("Seen.")] }).faux);
  const image = host.store.putAttachment({
    name: "pixel.png",
    mimeType: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  });
  await host.call(null, "send", { to: ["Mira"], message: "Look at this", attachments: [image.id] });
  await settled(host);
  const delivered = host
    .entries("Mira")
    .find(({ entry }) => entry.type === "custom_message" && entry.customType === "human")!.entry;
  assert.equal(delivered.type, "custom_message");
  const blocks = delivered.content as { type: string }[];
  const index = blocks.findIndex((b) => b.type === "image");
  assert.ok(index >= 0);
  const messageId = rows(stateDir, "SELECT id FROM messages WHERE body = 'Look at this'")[0]![0];
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    const agent = `${new URL(server.url).origin}/agent/Mira`;
    await page.goto(agent);
    await page.locator(".log .picture").first().click();
    await page.locator(".picture-dialog[open]").getByRole("button", { name: "Comment" }).click();
    await comment(page, "Inspect this image.");
    const entry = `entry:Mira/${delivered.id}#image=${index}`;
    const chip = page.locator(`.composer .ref[data-ref="${entry}"]`);
    await chip.waitFor();
    const field = page.locator(".composer textarea");
    assert.match(await field.inputValue(), /Inspect this image/);
    await chip.click();
    await page.locator(".evidence .annotation-image-stage img").waitFor();
    assert.match(await field.inputValue(), /Inspect this image/);
    const ref = `message:${messageId}#attachment=${image.id}`;
    await page.goto(`${agent}?panel=${encodeURIComponent(ref)}`);
    await field.waitFor();
    assert.match(await field.inputValue(), /Inspect this image/);
    await page.locator(".evidence .annotation-image-actions").getByRole("button", { name: "Comment" }).click();
    await comment(page, "Inspect the original attachment.");
    await page.locator(`.composer .ref[data-ref="${ref}"]`).waitFor();
    assert.match(
      await page.locator(".composer textarea").inputValue(),
      /Inspect this image\.[\s\S]*Inspect the original attachment\./,
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
