import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import type { Locator, Page } from "playwright-core";
import { launchBrowser, say, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
const GREEN_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNg+M/wHwAEAQH/cetH5QAAAABJRU5ErkJggg==";
const file = (name: string, png = GREEN_PNG) => ({ name, mimeType: "image/png", buffer: Buffer.from(png, "base64") });

async function pasteImage(input: Locator, name: string) {
  await input.evaluate(
    (element, { png, name }) => {
      const transfer = new DataTransfer();
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      transfer.items.add(new File([bytes], name, { type: "image/png" }));
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    },
    { png: PNG, name },
  );
}

async function loadedImage(page: Page, selector: string) {
  await page.waitForFunction(
    (selector) =>
      Array.from(document.querySelectorAll<HTMLImageElement>(selector)).some(
        (img) => img.complete && img.naturalWidth > 0,
      ),
    selector,
  );
}

test("the composer attaches pasted and picked images to existing and new agent messages", async () => {
  const { faux, requests } = scriptedProvider({ Mira: [say("Image received.")], Ada: [say("Image only received.")] });
  const host = await startHost(tempDir("attachments-state-"), tempDir("attachments-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const composer = page.locator("form.composer");
  const input = composer.locator("textarea");
  const send = composer.locator("button.send");
  const picker = composer.locator('input[name="attachments"]');
  const drafts = composer.locator(".composer-attachments");
  const log = page.locator(".log");
  await input.fill("Look at this image.");
  await pasteImage(input, "pasted.png");
  await drafts.getByRole("button", { name: "Remove pasted.png" }).waitFor();
  await loadedImage(page, ".composer-attachments img");

  // The visible control opens the native picker. The test supplies the selected file in place of the OS dialog.
  const choosing = page.waitForEvent("filechooser");
  await composer.getByRole("button", { name: "Add attachments" }).click();
  const chooser = await choosing;
  await chooser.setFiles(file("discard.png"));
  const discard = drafts.getByRole("button", { name: "Remove discard.png" });
  await discard.click();
  await discard.waitFor({ state: "detached" });
  await drafts.getByRole("button", { name: "Remove pasted.png" }).waitFor();

  // A refused upload must not replace an already uploaded draft attachment or its words.
  await page.route("**/api/attachments", async (route) => {
    await route.fulfill({ status: 409, json: { error: "Attachment upload refused for test." } });
  });
  await picker.setInputFiles(file("refused.png"));
  await drafts.getByRole("alert").getByText("Attachment upload refused for test.").waitFor();
  assert.equal(await input.inputValue(), "Look at this image.");
  await drafts.getByRole("button", { name: "Remove pasted.png" }).waitFor();
  assert.equal(await drafts.getByRole("button", { name: "Remove refused.png" }).count(), 0);
  await drafts.getByRole("button", { name: "Dismiss" }).click();
  await drafts.getByRole("alert").waitFor({ state: "detached" });
  await page.unroute("**/api/attachments");

  // A reload in the same tab restores the staged attachment and loads its stored bytes again.
  await page.reload();
  await drafts.getByRole("button", { name: "Remove pasted.png" }).waitFor();
  await loadedImage(page, ".composer-attachments img");
  assert.equal(await input.inputValue(), "Look at this image.");

  // The send operation is refused once; the pending words and attachment must survive for retry.
  await page.route("**/api/tools/send", async (route) => {
    const body = route.request().postDataJSON();
    assert.equal(body.message, "Look at this image.");
    assert.equal(body.attachments.length, 1);
    assert.equal(typeof body.attachments[0], "string");
    await route.fulfill({ status: 409, json: { error: "Attachment send refused for test." } });
  });
  await send.click();
  await page.getByRole("alert").getByText("Attachment send refused for test.").waitFor();
  assert.equal(await input.inputValue(), "Look at this image.");
  await drafts.getByRole("button", { name: "Remove pasted.png" }).waitFor();
  await page.unroute("**/api/tools/send");
  await page.locator(".refusal").getByRole("button", { name: "Dismiss" }).click();
  await send.click();
  await log.getByText("Image received.", { exact: true }).waitFor();
  await log.getByText("Look at this image.", { exact: true }).waitFor();
  await loadedImage(page, ".log img");
  await drafts.getByRole("button", { name: "Remove pasted.png" }).waitFor({ state: "detached" });
  assert.equal(await input.inputValue(), "");

  const images = (name: string) =>
    requests[name]![0]!.flatMap((message) =>
      message.role === "user" && Array.isArray(message.content)
        ? message.content.filter((part) => part.type === "image")
        : [],
    );
  assert.deepEqual(images("Mira"), [{ type: "image", mimeType: "image/png", data: PNG }]);

  // The new-agent path can start from an attachment without any prose.
  await page.getByRole("button", { name: "Start an agent" }).click();
  await composer.locator(".starts .addr").click();
  await page.fill("#new-agent input[name=name]", "Ada");
  assert.equal(await input.inputValue(), "");
  await picker.setInputFiles(file("only.png"));
  await drafts.getByRole("button", { name: "Remove only.png" }).waitFor();
  await send.click();
  await page.locator(".recorded button[data-agent=Ada]").click();
  await log.getByText("Image only received.", { exact: true }).waitFor();
  await loadedImage(page, ".log img");
  assert.deepEqual(images("Ada"), [{ type: "image", mimeType: "image/png", data: GREEN_PNG }]);
});

test("a file upload survives navigation away from its composer and can be downloaded from the record", async () => {
  const { faux } = scriptedProvider({ Mira: [say("File received.")] });
  const host = await startHost(tempDir("attachments-state-"), tempDir("attachments-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(server.launch());
  const mira = page.locator('nav button.trajectory[data-name="Mira"]');
  await mira.click();
  const composer = page.locator("form.composer");
  const name = "sample data.bin";
  const bytes = Buffer.from([0, 1, 128, 255, 10, 65]);
  await composer.locator("textarea").fill("Review this file.");

  // Hold the upload request while the terminal page unmounts the composer entirely.
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/attachments", async (route) => {
    entered.resolve();
    await release.promise;
    await route.continue();
  });
  try {
    await composer
      .locator('input[name="attachments"]')
      .setInputFiles({ name, mimeType: "application/octet-stream", buffer: bytes });
    await entered.promise;
    await composer.getByRole("status").getByText("Adding attachments…").waitFor();
    assert.equal(await composer.locator("button.send").isDisabled(), true);
    await page.getByRole("button", { name: "Open terminal or browser" }).click();
    await page.getByRole("menuitem", { name: "Open terminal", exact: true }).click();
    await composer.waitFor({ state: "detached" });
    const uploaded = page.waitForResponse(
      (response) => response.url().endsWith("/api/attachments") && response.request().method() === "POST",
    );
    release.resolve();
    assert.ok((await uploaded).ok());
  } finally {
    release.resolve();
  }
  await page.unroute("**/api/attachments");
  await mira.click();
  await composer.getByRole("button", { name: `Remove ${name}` }).waitFor();
  assert.equal(await composer.locator("textarea").inputValue(), "Review this file.");
  await composer.locator("button.send").click();
  const log = page.locator(".log");
  await log.getByText("File received.", { exact: true }).waitFor();
  const download = page.waitForEvent("download");
  await log.locator(".sent-attachment-file").getByRole("button", { name, exact: true }).click();
  const saved = await download;
  assert.equal(saved.suggestedFilename(), name);
  assert.deepEqual(readFileSync(await saved.path()), bytes);
});
