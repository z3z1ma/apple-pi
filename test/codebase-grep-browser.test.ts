import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

test(
  "Codebase Search in Files opens a ripgrep match at its line and column, including in a virtualized file",
  { skip: spawnSync("rg", ["--version"]).status !== 0 && "ripgrep not on PATH" },
  async () => {
    const cwd = tempDir("codebase-grep-browser-work-");
    mkdirSync(join(cwd, "src"));
    const target = "src/catalog.txt";
    const lineNumber = 2237;
    const rows = Array.from({ length: 2500 }, (_, i) => `Entry ${i + 1}`);
    rows[lineNumber - 1] = "😀 pre RareToken suffix";
    writeFileSync(join(cwd, target), `${rows.join("\n")}\n`);
    writeFileSync(join(cwd, "classic.txt"), "\uFEFFzero\rone\ntwo\rx ClassicMarker\r");
    const host = await startHost(tempDir("codebase-grep-browser-state-"), cwd, scriptedProvider({}).faux);
    const server = await serve(host, 0, () => {});
    const browser = await launchBrowser();
    const page = await browser.newPage({ viewport: { width: 1460, height: 900 } });
    page.setDefaultTimeout(8000);
    await page.goto(server.launch());
    await page.getByRole("button", { name: "Codebase", exact: true }).click();
    await page.getByRole("button", { name: /Search text/ }).waitFor();
    await page.keyboard.press("ControlOrMeta+Shift+f");
    const finder = page.getByRole("dialog", { name: "Search in Files" });
    const query = finder.getByRole("combobox");
    await finder.getByText("Type to search file contents", { exact: true }).waitFor();
    const emptySize = await finder.boundingBox();
    await query.fill("RareT.ken");
    await finder.getByText("No matches", { exact: true }).waitFor();
    await finder.getByRole("button", { name: "Use regular expression" }).click();
    const hit = finder.getByRole("option").first();
    await hit.waitFor();
    assert.match((await hit.textContent()) ?? "", /catalog\.txt/);
    assert.match((await hit.textContent()) ?? "", /2237/);
    assert.match((await hit.locator("mark").first().textContent()) ?? "", /RareToken/);
    assert.deepEqual(await finder.boundingBox(), emptySize, "results do not move or resize the finder");
    await finder
      .getByRole("complementary", { name: "Match preview" })
      .locator("mark", { hasText: "RareToken" })
      .waitFor();

    await finder.getByRole("button", { name: /File names/ }).click();
    const files = page.getByRole("dialog", { name: "Find file" });
    const fileQuery = files.getByRole("combobox");
    await until(
      () => fileQuery.evaluate((element) => element === document.activeElement),
      "scope change focuses the field",
    );
    await fileQuery.fill("classic");
    await files.getByRole("option", { name: "classic.txt" }).waitFor();
    await page.keyboard.press("ControlOrMeta+Shift+f");
    await hit.waitFor();
    assert.equal(await query.inputValue(), "RareT.ken", "the content query survives a scope switch");
    assert.equal(
      await finder.getByRole("button", { name: "Use regular expression" }).getAttribute("aria-pressed"),
      "true",
    );
    await query.fill("[");
    await finder.getByRole("status").filter({ hasText: "Invalid regular expression" }).waitFor();
    await query.fill("RareT.ken");
    await hit.waitFor();
    await query.press("Enter");
    await finder.waitFor({ state: "hidden" });
    const pane = page.getByRole("tabpanel", { name: target });
    const line = pane.locator(`.codebase-editor [data-line="${lineNumber}"]`);
    await until(async () => (await line.getAttribute("data-editor-active-line")) !== null, "caret reaches grep line");
    await page.keyboard.insertText("^");
    await until(
      async () => (await line.textContent()) === "😀 pre ^RareToken suffix",
      "caret starts at the matching UTF-16 column",
    );
    await page.keyboard.press("ControlOrMeta+Shift+f");
    await query.fill("ClassicMarker");
    await hit.waitFor();
    assert.match((await hit.textContent()) ?? "", /classic\.txt:2:/);
    await query.press("Enter");
    const classic = page.getByRole("tabpanel", { name: "classic.txt" }).locator('.codebase-editor [data-line="4"]');
    await until(
      async () => (await classic.getAttribute("data-editor-active-line")) !== null,
      "bare CR lines map to the editor",
    );
    await page.keyboard.insertText("^");
    await until(
      async () => (await classic.textContent())?.trimEnd() === "x ^ClassicMarker",
      "bare CR file caret column",
    );
  },
);
