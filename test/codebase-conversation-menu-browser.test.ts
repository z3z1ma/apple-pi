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
  url.searchParams.set("agent", String(owner));
  await page.goto(url.href);
  const chat = page.frameLocator(".panel iframe.workspace-pane");
  const turn = chat.locator(`article.entry[data-entry="${entry}"]`);
  const opener = turn.getByRole("button", { name: "More actions" });
  const menu = chat.locator("#entry-menu");
  const composer = page.locator(".composer textarea");
  await page.getByRole("button", { name: "Open composer", exact: true }).click();
  await composer.fill("Keep my draft intact");
  await turn.focus();
  await opener.press("Enter");
  const action = "Attach message to Codebase";
  await menu.getByRole("menuitem", { name: action }).click();
  await page.locator(`.composer .refs-row button[data-ref="entry:${owner}/${entry}"]`).waitFor();
  assert.equal(await composer.inputValue(), "Keep my draft intact");
  await menu.waitFor({ state: "hidden" });

  // A selection across entries belongs to neither message. The normal entry menu
  // still opens, but it must not offer to copy that selection as one passage.
  await turn.focus();
  const highlight = (across: boolean) =>
    turn.evaluate((article, across) => {
      const first = article.querySelector(".said p")!.firstChild!;
      const start = across ? document.querySelector(".log .entry.human .said p")!.firstChild! : first;
      const selection = getSelection()!;
      selection.setBaseAndExtent(start, 0, first, 5);
      const rects = selection.getRangeAt(0).getClientRects();
      const rect = rects[rects.length - 1]!;
      first.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: rect.left + 2,
          clientY: rect.top + 2,
        }),
      );
    }, across);
  await highlight(true);
  await menu.waitFor();
  const selected = chat.getByRole("menu", { name: "Selected text" });
  assert.equal(await selected.count(), 0);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await highlight(false);
  await selected.getByRole("menuitem", { name: action }).waitFor();
  // Copy acts on the opening snapshot, not whatever is selected after opening.
  await turn.evaluate(() => getSelection()?.removeAllRanges());
  await selected.getByRole("menuitem", { name: "Copy text" }).click();
  assert.equal(await chat.locator("body").getAttribute("data-copied"), "First");
});
