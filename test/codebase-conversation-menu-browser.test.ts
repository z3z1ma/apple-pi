import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, rows, say, scriptedProvider, serve, settled, startHost, tempDir } from "./harness.ts";

const answer = "First highlighted words\n\nSecond paragraph with [external link](https://example.com).";

test("Codebase conversation actions attach the exact entry and copy only an owned highlight", async () => {
  const state = tempDir("codebase-conversation-state-");
  const host = await startHost(
    state,
    tempDir("codebase-conversation-work-"),
    scriptedProvider({ Mira: [say(answer)] }).faux,
  );
  await host.call(null, "send", { to: ["Mira"], message: "Please review." });
  await settled(host);
  const record = rows(
    state,
    "SELECT trajectory_id, id FROM entries WHERE role = 'assistant' ORDER BY seq DESC LIMIT 1",
  )[0];
  assert.ok(record);
  const [owner, entry] = record;
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (text: string) => {
        document.body.dataset.copied = text;
      },
    });
  });
  const url = new URL(server.launch());
  url.pathname = "/files";
  url.searchParams.set("panel", "agent:Mira");
  await page.goto(url.href);
  const turn = page.locator(".side-conversation-turn", { hasText: "First highlighted words" });
  const opener = turn.getByRole("button", { name: /Message actions for entry/ });
  const menu = turn.getByRole("menu", { name: /Message #/ });
  const composer = page.locator(".composer textarea");
  await page.getByRole("button", { name: "Open composer", exact: true }).click();
  await composer.fill("Keep my draft intact");
  await opener.press("Enter");
  const attach = menu.getByRole("menuitem", { name: "Attach message to draft" });
  await attach.waitFor();
  assert.ok(await attach.evaluate((el) => document.activeElement === el));
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.ok(await opener.evaluate((el) => document.activeElement === el));
  await opener.press("Shift+F10");
  await attach.click();
  await page.locator(`.composer .refs-row button[data-ref="entry:${owner}/${entry}"]`).waitFor();
  assert.equal(await composer.inputValue(), "Keep my draft intact");
  await menu.waitFor({ state: "hidden" });
  await opener.focus();

  const scopes = await turn.evaluate((article) => {
    const [first, second] = article.querySelectorAll<HTMLParagraphElement>(".side-message-body .said p");
    const a = first!.firstChild!;
    const b = second!.firstChild!;
    const selection = getSelection()!;
    const link = article.querySelector(".side-message-body a")!;
    const range = document.createRange();
    range.setStart(a, 1);
    range.setEnd(a, 5);
    const rect = range.getBoundingClientRect();
    const x = rect.left + 2;
    const y = rect.top + 2;
    const opens = (el: Element, clientX: number, clientY: number) =>
      !el.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY,
        }),
      );
    selection.removeAllRanges();
    const noSelection = opens(first!, x, y);
    selection.setBaseAndExtent(a, 0, b, 6);
    const blank = opens(first!, first!.getBoundingClientRect().right - 3, y);
    selection.setBaseAndExtent(a, 0, link.firstChild!, 4);
    const linkBox = link.getBoundingClientRect();
    const onLink = opens(link, linkBox.left + 2, linkBox.top + 2);
    selection.setBaseAndExtent(document.querySelector(".side-conversation-turn .said p")!.firstChild!, 0, b, 6);
    const crossesTurns = opens(first!, x, y);
    selection.setBaseAndExtent(a, 0, a, 5);
    return { noSelection, blank, onLink, crossesTurns, x, y };
  });
  const { x, y, ...native } = scopes;
  assert.deepEqual(native, { noSelection: false, blank: false, onLink: false, crossesTurns: false });
  await page.mouse.click(x, y, { button: "right" });
  const copy = menu.getByRole("menuitem", { name: "Copy selected text" });
  await copy.waitFor();
  assert.ok(await copy.evaluate((el) => document.activeElement === el));
  await page.keyboard.press("ArrowDown");
  assert.ok(await attach.evaluate((el) => document.activeElement === el));
  // Copy acts on the opening snapshot, not whatever is selected after opening.
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await copy.click();
  assert.equal(await page.locator("body").getAttribute("data-copied"), "First");
});
