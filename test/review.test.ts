import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, until } from "./harness.ts";

const fixtures = join(import.meta.dirname, "fixtures", "views");
const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;

test("a review view: the diff shows the patch's files and line numbers; two comments on picked lines become one draft with exact references, recorded only by Send", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", { command: `cp -R ${join(fixtures, "scan")}/. ${dir}/ && mkdir -p ${dir}/instruments && cp ${join(fixtures, "review.json")} ${dir}/instruments/review.json` }),
      // Under node --test, a nested run skips its files unless it leaves the parent's test context.
      call("bash", { command: `cd ${dir} && unset NODE_TEST_CONTEXT && node --test test/scan.test.ts` }),
      say("Ready for review."),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "create_task", { goal: "Review the scan fix", path: dir });
  mkdirSync(dir, { recursive: true });
  await send(host, "Mira", "Run the checks and set up the review.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const messages = () => rows(stateDir, "SELECT sender_id, task_id, body FROM messages WHERE task_id = 1");
  const patch = join(dir, "review", "change.patch");
  const patchLines = readFileSync(patch, "utf8").split("\n");
  const at = (line: string) => patchLines.indexOf(line) + 1;
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(server.launch());
    await page.locator("nav button.task", { hasText: "Review the scan fix" }).click();
    await page.locator(".instruments button", { hasText: "review.json" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const diff = canvas.locator(".rv-diff");
    await diff.locator(".d-file").first().waitFor();

    assert.deepEqual(await diff.locator(".d-file-head .rv-path").allInnerTexts(), ["fixtures/117.bin", "src/scan.ts", "src/tokens.ts", "test/scan.test.ts"]);
    await diff.locator(".d-file", { hasText: "fixtures/117.bin" }).getByText("binary").first().waitFor();
    await diff.locator(".d-file-head", { hasText: "src/tokens.ts" }).getByText("renamed from src/token.ts").waitFor();
    const scan = diff.locator('.d-file[data-file="src/scan.ts"]');
    await scan.getByText("@@ -35,19 +35,18 @@").waitFor();
    await scan.getByText("14 unchanged lines").waitFor();
    assert.equal(await scan.getByRole("button", { name: "old line 44" }).count(), 1);
    assert.equal(await scan.getByRole("button", { name: "new line 49" }).count(), 1);
    assert.equal(await scan.locator(".rv-note").count(), 2, "the agent's two notes hang under their lines");
    await canvas.locator(".rv-tests-sum", { hasText: "3 passed1 failed" }).waitFor();
    await canvas.locator(".rv-output .tool-line", { hasText: "node --test test/scan.test.ts" }).getByText("exit 1").waitFor();

    // The file tree drives which file the diff shows, through view state.
    const tree = canvas.locator(".rv-files");
    await tree.getByRole("option", { name: /^tokens\.ts/ }).click();
    await diff.locator(".d-file").first().locator(".rv-path", { hasText: "src/tokens.ts" }).waitFor();
    assert.equal(await diff.locator(".d-file").count(), 1);
    await tree.getByRole("option", { name: /^All files/ }).click();
    await scan.waitFor();

    // Lines 41-43 of the new side, by click and shift-click; c opens the editor and Enter saves.
    await scan.getByRole("button", { name: "new line 41" }).click();
    await scan.getByRole("button", { name: "new line 43" }).click({ modifiers: ["Shift"] });
    await diff.locator(".rv-picked", { hasText: "src/scan.ts:41–43" }).waitFor();
    await page.keyboard.press("c");
    await page.keyboard.type("Clamp once at the top of the loop instead?");
    await page.keyboard.press("Enter");
    await scan.locator(".rv-mine", { hasText: "Clamp once at the top of the loop instead?" }).getByText("draft · not sent").waitFor();

    // Switching to split keeps the picked lines.
    await diff.getByRole("radio", { name: "Split" }).click();
    await diff.locator(".rv-picked", { hasText: "src/scan.ts:41–43" }).waitFor();
    assert.equal(await scan.locator('.d-row[aria-selected="true"]').count(), 3, "the three picked new-side lines stay picked in split");
    await diff.getByRole("radio", { name: "Unified" }).click();
    assert.equal(await scan.locator('.d-row[aria-selected="true"]').count(), 4, "unified shows the picked range with the removed line inside it");
    await diff.getByRole("radio", { name: "Split" }).click();

    await scan.getByRole("button", { name: "old line 17" }).click();
    await diff.getByRole("button", { name: /^Comment/ }).click();
    await page.keyboard.type("Was end + 1 ever right for an escaped quote?");
    await page.keyboard.press("Meta+Enter");
    const strip = canvas.locator(".rv-strip");
    await strip.getByText("2 comments · drafts, not sent").waitFor();

    // Keys move between hunks and files; the strip jumps back to a comment's lines.
    await page.keyboard.press("j");
    await diff.locator(".rv-picked", { hasText: "src/scan.ts:38 (old)" }).waitFor();
    await page.keyboard.press("j");
    await diff.locator(".rv-picked", { hasText: "src/tokens.ts:3" }).waitFor();
    await page.keyboard.press("k");
    await diff.locator(".rv-picked", { hasText: "src/scan.ts:38 (old)" }).waitFor();
    await page.keyboard.press("n");
    await diff.locator(".rv-picked", { hasText: "src/tokens.ts:3" }).waitFor();
    await strip.getByRole("button", { name: /^src\/scan\.ts:41–43/ }).click();
    await diff.locator(".rv-picked", { hasText: "src/scan.ts:41–43" }).waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(messages(), [], "comments record nothing");

    await strip.getByRole("button", { name: "Draft review" }).click();
    const field = page.locator(".composer textarea");
    await page.locator(".composer .drafting", { hasText: "draft from agent-made review.json" }).waitFor();
    const rev = revision(patch);
    const first = `file:${patch}@${rev}#L${at("+  while (at < buf.length) {")}-L${at("+      at = Math.min(at + 2, buf.length);")}`;
    const second = `file:${patch}@${rev}#L${at('-      tokens.push(token("string", at, end));')}-L${at('-      tokens.push(token("string", at, end));')}`;
    const text = await field.inputValue();
    assert.equal(
      text,
      [
        "Review: 2 comments",
        `1. src/scan.ts:41–43 ${first}\n> +  while (at < buf.length) {\n>      if (buf[at] === BACKSLASH) {\n> -      at += 2;\n> +      at = Math.min(at + 2, buf.length);\nClamp once at the top of the loop instead?`,
        `2. src/scan.ts:17 (old) ${second}\n> -      tokens.push(token("string", at, end));\nWas end + 1 ever right for an escaped quote?`,
      ].join("\n\n"),
    );
    await page.waitForTimeout(300);
    assert.deepEqual(messages(), [], "a draft records nothing before Send");

    await page.locator(".composer .send").click();
    await until(() => messages().length === 1, "the human's message");
    const view = join(dir, "instruments", "review.json");
    assert.deepEqual(messages(), [[null, 1, `${text}\n\nReferences:\n- file:${view}@${revision(view)}`]]);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
