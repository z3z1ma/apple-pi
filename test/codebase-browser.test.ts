import { detailButton, showDetail } from "./record-detail.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Locator, Page } from "playwright-core";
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

async function editorLine(page: Page, line: number, text: string) {
  const row = page.locator(`.codebase-editor [data-line="${line}"]`);
  await until(
    async () => (await row.count()) === 1 && (await row.textContent()) === text,
    `editor line ${line}: ${text}`,
  );
  return row;
}

async function checkShortFileSurface(page: Page) {
  await until(
    () =>
      page.locator(".codebase-editor diffs-container").evaluate((host) => {
        const root = host.shadowRoot!;
        const editor = host.closest(".codebase-editor")!;
        const canvas = getComputedStyle(document.body).backgroundColor;
        const surfaces = [
          editor,
          host,
          root.querySelector("pre"),
          root.querySelector("code"),
          root.querySelector("[data-gutter]"),
        ];
        return surfaces.every((surface) => surface && getComputedStyle(surface).backgroundColor === canvas);
      }),
    "the short file, gutter and unused editor space share the page ground",
  );
}

async function replaceText(page: Page, editor: Locator, text: string) {
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

test("Codebase is a separate place with lazy tree navigation, preview and pinned tabs, retained drafts and exact references", async () => {
  const cwd = tempDir("codebase-browser-work-");
  mkdirSync(join(cwd, "src", "deep"), { recursive: true });
  writeFileSync(join(cwd, "src", "deep", "notes.txt"), "first line\nsecond line\nthird line\n");
  writeFileSync(join(cwd, "other.txt"), "other file\n");
  writeFileSync(join(cwd, "README.md"), "read me\n");
  const state = tempDir("codebase-browser-state-");
  const host = await startHost(
    state,
    cwd,
    scriptedProvider({
      Mira: [say("Ready to review."), say("I reviewed the handoff.")],
      Kit: [say("Waiting for a handoff.")],
    }).faux,
  );
  await send(host, "Mira", "Review files with me.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1740, height: 1000 }, colorScheme: "dark" });
    await page.addInitScript(() => localStorage.setItem("apple-pi-theme", "light"));
    page.setDefaultTimeout(8000);
    const directoryReads: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/codebase/entries") directoryReads.push(url.searchParams.get("path") ?? "");
    });
    await page.goto(server.launchAt("/floor"));
    const floor = page.locator(".floor-view");
    await floor.waitFor();
    await floor.locator('[data-name="Mira"]').waitFor();
    assert.equal(directoryReads.length, 0, "the original Floor does not mount the file explorer");
    const goTo = page.getByRole("region", { name: "Go to" });
    const files = goTo.getByRole("button", { name: "Codebase", exact: true });
    await files.click();
    await page.waitForURL((url) => url.pathname === "/files");
    const codebase = page.getByRole("region", { name: "Codebase", exact: true });
    const tree = codebase.locator(".codebase-tree");
    const item = (path: string) => tree.locator(`[data-type="item"][data-item-path="${path}"]`);
    await item("src/").waitFor();
    const surface = tree.locator("file-tree-container");
    const theme = page.getByRole("button", { name: "Light or dark" });
    const checkTreeTheme = async (scheme: string, background: string) => {
      const style = await surface.evaluate((element) => {
        const { colorScheme, backgroundColor } = getComputedStyle(element);
        return { colorScheme, backgroundColor };
      });
      assert.deepEqual(style, { colorScheme: scheme, backgroundColor: background });
    };
    await checkTreeTheme("light", "rgb(250, 250, 250)");
    await page.emulateMedia({ colorScheme: "light" });
    await theme.click();
    await checkTreeTheme("dark", "rgb(20, 20, 20)");
    await theme.click();
    assert.ok(directoryReads.includes(""));
    assert.deepEqual(new Set(directoryReads), new Set([""]), "only the root was read initially");
    assert.equal(await item("src/deep/").count(), 0);
    await item("src/").click();
    await item("src/deep/").waitFor();
    assert.ok(directoryReads.includes("src"));
    assert.ok(!directoryReads.includes("src/deep"));
    await item("src/deep/").click();
    const path = "src/deep/notes.txt";
    await item(path).click();
    assert.ok(directoryReads.includes("src/deep"));
    await editorLine(page, 2, "second line");
    await checkShortFileSurface(page);
    await theme.click();
    await checkTreeTheme("dark", "rgb(20, 20, 20)");
    await checkShortFileSurface(page);
    await theme.click();
    const toggle = codebase.getByRole("button", { name: "File explorer" });
    assert.equal(await codebase.locator(".split-fold").count(), 0, "no floating pane-fold button");
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    const paneRegion = codebase.getByRole("region", { name: "File buffers" });
    const splitWidth = (await paneRegion.boundingBox())!.width;
    await toggle.click();
    await tree.waitFor({ state: "hidden" });
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.ok((await paneRegion.boundingBox())!.width > splitWidth);
    await editorLine(page, 2, "second line");
    await toggle.click();
    await item(path).waitFor(); // Folding does not throw away expanded folders.
    const tabs = codebase.getByRole("tablist", { name: "Open files" });
    const tab = (name: string) => tabs.getByRole("tab", { name, exact: true });
    await item("other.txt").click();
    await editorLine(page, 1, "other file");
    await tab("notes.txt").waitFor({ state: "hidden" });
    await item(path).dblclick();
    await editorLine(page, 1, "first line");
    const pane = codebase.getByRole("tabpanel");
    assert.equal(await pane.getByRole("button", { name: "Keep tab", exact: true }).count(), 0);
    await item("README.md").click();
    await tab("notes.txt").waitFor();
    await tab("other.txt").waitFor({ state: "hidden" });
    await item("src/").click();
    await item(path).waitFor({ state: "hidden" });
    await toggle.click();
    await tab("notes.txt").focus();
    await page.keyboard.press("Shift+F10");
    await codebase.getByRole("menu", { name: path }).getByRole("menuitem", { name: "Reveal in Files" }).click();
    await item(path).waitFor();
    assert.equal(
      await tab("README.md").getAttribute("aria-selected"),
      "true",
      "reveal does not replace the active buffer",
    );
    await tab("notes.txt").click();
    const editor = pane.getByRole("textbox", { name: path });
    const draft = "human edited line\nsecond line\nthird line\n";
    await replaceText(page, editor, draft);
    await pane.getByText("Unsaved", { exact: true }).waitFor();
    assert.equal(readFileSync(join(cwd, path), "utf8"), "first line\nsecond line\nthird line\n");
    assert.ok(await pane.getByRole("button", { name: "Discuss", exact: true }).isDisabled());
    await pane.getByRole("button", { name: "File actions" }).click();
    const fileActions = pane.getByRole("menu", { name: path });
    await fileActions.waitFor();
    assert.equal(await fileActions.getByRole("menuitem", { name: "Copy saved file reference" }).count(), 0);
    await page.keyboard.press("Escape");
    await tab("notes.txt").press("Delete");
    await codebase.getByText("Discard unsaved changes to notes.txt?").waitFor();
    await codebase.getByRole("button", { name: "Cancel", exact: true }).click();
    await pane.getByText("Unsaved", { exact: true }).waitFor();
    await goTo.getByRole("button", { name: "Nucleus", exact: true }).click();
    await page.locator("section.nucleus").waitFor();
    await files.click();
    await editorLine(page, 1, "human edited line");
    await pane.getByText("Unsaved", { exact: true }).waitFor();
    await pane.getByRole("button", { name: "Save", exact: true }).click();
    await pane.getByText("Saved", { exact: true }).waitFor();
    assert.equal(readFileSync(join(cwd, path), "utf8"), draft);

    await page.keyboard.press("ControlOrMeta+p");
    const quick = page.getByRole("dialog", { name: "Find file" });
    const query = quick.getByRole("combobox", { name: "Find a file" });
    const recent = quick.getByRole("listbox", { name: "Recently opened files" });
    assert.match((await recent.getByRole("option").first().textContent()) ?? "", /notes\.txt/);
    await query.fill("otxt !notes");
    const match = quick.getByRole("option", { name: "other.txt", exact: true });
    await match.waitFor();
    assert.ok((await match.locator("mark").count()) > 0, "the finder highlights the characters that matched");
    await quick.getByRole("complementary", { name: "File preview" }).getByText("other file", { exact: true }).waitFor();
    await query.press("Enter");
    await quick.waitFor({ state: "hidden" });
    await editorLine(page, 1, "other file");
    assert.equal(await tab("other.txt").getAttribute("aria-selected"), "true");
    await until(
      () => page.evaluate(() => !!document.activeElement?.closest(".codebase-editor")),
      "quick open focuses the chosen editor",
    );
    await tab("notes.txt").click();

    // Selecting an agent opens their normal chat while leaving the file editor and composer in place.
    const chooseMira = codebase.getByRole("option", { name: "Mira", exact: true });
    const localDraft = page.locator(".composer textarea");
    await page.getByRole("button", { name: "Open composer", exact: true }).click();
    await localDraft.fill("An unaddressed workspace draft");
    const beforePair = page.url();
    await codebase.getByRole("button", { name: "Choose chat beside editor" }).click();
    await chooseMira.click();
    await page.waitForURL((url) => url.pathname === "/files" && url.searchParams.get("panel") === "agent:Mira");
    const side = page.frameLocator(".panel iframe.workspace-pane");
    const ready = side.locator(".log .said", { hasText: "Ready to review." });
    await ready.waitFor();
    assert.equal(await localDraft.inputValue(), "", "the paired draft is independent of the unaddressed draft");
    await page.goBack();
    assert.equal(page.url(), beforePair, "Back reverses pairing and side selection in one step");
    await until(
      async () => (await localDraft.inputValue()) === "An unaddressed workspace draft",
      "unaddressed draft restored",
    );
    await codebase.getByRole("button", { name: "Choose chat beside editor" }).click();
    await chooseMira.click();
    await ready.waitFor();
    await editorLine(page, 1, "human edited line");
    const ref = `file:${join(host.cwd, path)}@sha256:${createHash("sha256").update(draft).digest("hex")}`;
    const chip = (value: string) => page.locator(`.composer .refs-row button.ref[data-ref="${value}"]`);
    await pane.getByRole("button", { name: "Discuss", exact: true }).click();
    await chip(ref).waitFor();
    assert.ok(
      await localDraft.evaluate((input) => input === document.activeElement),
      "Discuss places focus in the actual draft",
    );
    assert.ok((await localDraft.getAttribute("placeholder"))?.includes("Mira"));
    const line = await editorLine(page, 2, "second line");
    await line.click({ position: { x: 25, y: 5 } });
    await until(async () => (await line.getAttribute("data-editor-active-line")) !== null, "caret on second line");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("ControlOrMeta+Shift+Enter");
    await chip(`${ref}#L2-L2`).waitFor();
    await localDraft.fill("Could you review this handoff?");
    await host.call(null, "spawn", { name: "Kit", message: "Stand by to help." });
    await settled(host);
    const chooseKit = codebase.getByRole("option", { name: "Kit", exact: true });
    await until(() => page.getByRole("button", { name: "Send and next", exact: true }).isVisible(), "Kit available");
    await page.getByRole("button", { name: "Send and next", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/files" && url.searchParams.get("panel") === "agent:Kit");
    await editorLine(page, 1, "human edited line");
    assert.ok((await localDraft.getAttribute("placeholder"))?.includes("Kit"));
    await localDraft.fill("Kit's unsent draft");
    await codebase.getByRole("button", { name: "Choose chat beside editor" }).click();
    await chooseMira.click();
    assert.equal(await localDraft.inputValue(), "", "a teammate's draft is not carried to another recipient");
    const log = side.getByRole("region", { name: "Mira record" });
    await log.getByText("I reviewed the handoff.", { exact: true }).waitFor();
    await log.getByText("Could you review this handoff?", { exact: true }).waitFor();
    await log.locator(`[data-ref="${ref}#L2-L2"]`).first().waitFor();
    const detail = detailButton(side);
    assert.equal(await detail.getAttribute("value"), "conversation");
    await showDetail(side, "full");
    const activity = log.locator(".entry.setup details").first();
    await activity.waitFor();
    assert.equal(await activity.getAttribute("open"), null, "routine setup is folded, not removed");
    assert.deepEqual(
      rows(
        state,
        "SELECT t.name, m.body FROM messages m JOIN deliveries d ON d.message_id=m.id JOIN trajectories t ON t.id=d.trajectory_id WHERE m.body LIKE 'Could you review this handoff?%'",
      ),
      [["Mira", `Could you review this handoff?\n\nReferences:\n- ${ref}\n- ${ref}#L2-L2`]],
    );
    await codebase.getByRole("button", { name: "Choose chat beside editor" }).click();
    await chooseKit.click();
    assert.equal(await localDraft.inputValue(), "Kit's unsent draft");
    await page.reload();
    await codebase.waitFor();
    await editorLine(page, 1, "human edited line");
    assert.equal(new URL(page.url()).pathname, "/files", "direct navigation and reload keep Codebase selected");
    assert.equal(new URL(page.url()).searchParams.get("file"), path);
    await files.waitFor();
    assert.equal(await files.getAttribute("aria-current"), "true");
  } finally {
    await browser.close();
  }
});

test("Codebase follows agent changes for clean buffers and preserves conflicting drafts until explicitly resolved", async () => {
  const cwd = tempDir("codebase-conflict-work-");
  const path = "message.txt";
  const file = join(cwd, path);
  writeFileSync(file, "original\n");
  const { faux } = scriptedProvider({
    Mira: [
      say("Ready."),
      call("bash", { command: "printf 'agent clean\\n' > message.txt" }),
      say("First change."),
      call("bash", { command: "printf 'agent conflict\\n' > replacement.txt && mv replacement.txt message.txt" }),
      say("Second change."),
    ],
  });
  const host = await startHost(tempDir("codebase-conflict-state-"), cwd, faux);
  await send(host, "Mira", "Ready?");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    await page.goto(server.launch());
    await page.getByRole("button", { name: "Codebase", exact: true }).click();
    const codebase = page.getByRole("region", { name: "Codebase", exact: true });
    await codebase.locator(`[data-type="item"][data-item-path="${path}"]`).click();
    await editorLine(page, 1, "original");
    const pane = codebase.getByRole("tabpanel");
    await send(host, "Mira", "Make a clean change.");
    await settled(host);
    assert.equal(readFileSync(file, "utf8"), "agent clean\n");
    await editorLine(page, 1, "agent clean");
    await pane.getByText("Saved", { exact: true }).waitFor();
    const receipt = pane.getByText("Updated from disk", { exact: true });
    await receipt.waitFor();
    await pane.getByRole("button", { name: "Review update" }).click();
    await pane.locator('[data-line-type="change-deletion"]', { hasText: "original" }).waitFor();
    await pane.locator('[data-line-type="change-addition"]', { hasText: "agent clean" }).waitFor();
    await pane.getByRole("button", { name: "Dismiss" }).click();
    await receipt.waitFor({ state: "hidden" });
    await pane.getByRole("button", { name: "Edit", exact: true }).click();
    const draft = "my unsaved edit\n";
    await replaceText(page, pane.getByRole("textbox", { name: path }), draft);
    await pane.getByText("Unsaved", { exact: true }).waitFor();
    await send(host, "Mira", "Make a conflicting change.");
    await settled(host);
    assert.equal(readFileSync(file, "utf8"), "agent conflict\n");
    const conflict = pane.getByRole("alert");
    await conflict.getByText("File changed on disk. Your draft is kept.").waitFor();
    await editorLine(page, 1, "my unsaved edit");
    assert.ok(await pane.getByRole("button", { name: "Save", exact: true }).isDisabled());
    assert.ok(await pane.getByRole("button", { name: "Discuss", exact: true }).isDisabled());
    await conflict.getByRole("button", { name: "Compare", exact: true }).click();
    await pane.locator('[data-line-type="change-deletion"]', { hasText: "agent conflict" }).waitFor();
    await pane.locator('[data-line-type="change-addition"]', { hasText: "my unsaved edit" }).waitFor();
    await conflict.getByRole("button", { name: "Keep draft", exact: true }).click();
    await conflict.waitFor({ state: "hidden" });
    await pane.getByRole("button", { name: "Edit", exact: true }).click();
    await editorLine(page, 1, "my unsaved edit");
    assert.equal(readFileSync(file, "utf8"), "agent conflict\n", "resolving a conflict is not itself a write");
    await pane.getByRole("button", { name: "Save", exact: true }).click();
    await pane.getByText("Saved", { exact: true }).waitFor();
    assert.equal(readFileSync(file, "utf8"), draft);
  } finally {
    await browser.close();
  }
});

test("Codebase opens, pins and reopens a file from the empty editor", async () => {
  const cwd = tempDir("codebase-reopen-work-");
  writeFileSync(join(cwd, "notes.txt"), "one\r\ntwo\rthree\n");
  const host = await startHost(tempDir("codebase-reopen-state-"), cwd, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Codebase", exact: true }).click();
  const empty = page.getByRole("region", { name: "Open a file", exact: true });
  await empty.getByRole("button", { name: /Open file/ }).click();
  const finder = page.getByRole("dialog", { name: "Find file" });
  const query = finder.getByRole("combobox");
  await query.fill("none");
  await finder.getByText("No matching files").waitFor();
  await finder.getByRole("button", { name: "Clear" }).click();
  assert.equal(await query.inputValue(), "");
  assert.equal(await query.evaluate((field) => field === document.activeElement), true);
  await finder.getByRole("option", { name: "notes.txt" }).waitFor();
  await finder.getByRole("complementary", { name: "File preview" }).getByText("three", { exact: true }).waitFor();
  await query.press("Escape");
  await page.locator('[data-item-path="notes.txt"]').click();
  const pane = page.getByRole("tabpanel", { name: "notes.txt" });
  await pane.getByText("3 lines", { exact: true }).waitFor();
  await pane.getByRole("button", { name: "Keep preview" }).click();
  assert.equal(await page.locator(".codebase-tab[data-preview]").count(), 0);
  await page.getByRole("button", { name: "Close notes.txt" }).click();
  await empty.getByRole("button", { name: "Reopen notes.txt" }).click();
  await pane.getByRole("textbox", { name: "notes.txt" }).waitFor();
  assert.equal(await page.locator(".codebase-tab[data-preview]").count(), 0);
});
