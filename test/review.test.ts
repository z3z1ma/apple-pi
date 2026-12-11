import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  call,
  launchBrowser,
  openTask,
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

const fixtures = join(import.meta.dirname, "fixtures", "views");
const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;

test("a review view: the diff shows the patch's files and line numbers; two comments on picked lines become one draft with readable places and exact references; after Send each is a sent mark carrying its message", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", {
        command: `cp -R ${join(fixtures, "scan")}/. ${dir}/ && mkdir -p ${dir}/instruments && cp ${join(fixtures, "review.json")} ${dir}/instruments/review.json`,
      }),
      // Under node --test, a nested run skips its files unless it leaves the parent's test context.
      call("bash", { command: `cd ${dir} && unset NODE_TEST_CONTEXT && node --test test/scan.test.ts` }),
      say("Ready for review."),
    ],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "create_task", { title: "Review the scan fix", path: dir });
  mkdirSync(dir, { recursive: true });
  await send(host, "Mira", "Run the checks and set up the review.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const messages = () => rows(stateDir, "SELECT sender_id, task_id, body FROM messages WHERE task_id = 1");
  const patch = join(dir, "review", "change.patch");
  const patchLines = readFileSync(patch, "utf8").split("\n");
  const at = (line: string) => patchLines.indexOf(line) + 1;
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
    await page.goto(server.launch());
    await openTask(page, "Review the scan fix");
    await page.locator(".instruments button", { hasText: "review" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const diff = canvas.locator(".rv-diff");
    await diff.locator(".d-file").first().waitFor();

    assert.deepEqual(await diff.locator(".d-file-head .rv-path").allInnerTexts(), [
      "fixtures/117.bin",
      "src/scan.ts",
      "src/tokens.ts",
      "test/scan.test.ts",
    ]);
    await diff.locator(".d-file", { hasText: "fixtures/117.bin" }).getByText("binary").first().waitFor();
    await diff.locator(".d-file-head", { hasText: "src/tokens.ts" }).getByText("renamed from src/token.ts").waitFor();
    const scan = diff.locator('.d-file[data-file="src/scan.ts"]');
    await scan.getByText("@@ -35,19 +35,18 @@").waitFor();
    // The patched file is readable at its path, so the lines the patch leaves out open in place.
    await scan.getByRole("button", { name: "Show 14 unchanged lines" }).click();
    await scan
      .locator(".d-row", { hasText: "function scanWord(buf: Uint8Array, from: number): number {" })
      .first()
      .waitFor();
    assert.equal(await scan.getByText("14 unchanged lines").count(), 0);
    assert.equal(await scan.getByRole("button", { name: "old line 44" }).count(), 1);
    assert.equal(await scan.getByRole("button", { name: "new line 49" }).count(), 1);
    assert.equal(await scan.locator(".rv-note").count(), 2, "the agent's two notes hang under their lines");
    await canvas.locator(".rv-tests-sum", { hasText: "3 passed1 failed" }).waitFor();
    await canvas
      .locator(".rv-output .tool-line", { hasText: "node --test test/scan.test.ts" })
      .getByText("exit 1")
      .waitFor();

    // The file tree drives which file the diff shows, through view state.
    const tree = canvas.locator(".rv-files");
    await tree.getByRole("option", { name: /^tokens\.ts/ }).click();
    await diff.locator(".d-file").first().locator(".rv-path", { hasText: "src/tokens.ts" }).waitFor();
    assert.equal(await diff.locator(".d-file").count(), 1);
    // The diff's keys work with focus still on the tree.
    await page.keyboard.press("j");
    await diff.locator(".rv-picked", { hasText: "src/tokens.ts:3" }).waitFor();
    await page.keyboard.press("Escape");
    await tree.getByRole("option", { name: /^All files/ }).click();
    await scan.waitFor();

    // Lines 41-43 of the new side, by click and shift-click; right-click inside the range preserves it.
    await scan.getByRole("button", { name: "new line 41" }).click();
    await scan.getByRole("button", { name: "new line 43" }).click({ modifiers: ["Shift"] });
    await diff.locator(".rv-picked", { hasText: "src/scan.ts:41–43" }).waitFor();
    const menu = diff.locator(".evidence-menu:popover-open");
    await scan.getByRole("button", { name: "new line 42" }).click({ button: "right" });
    await menu.getByRole("menuitem", { name: /^Comment/ }).waitFor();
    await diff.locator(".rv-picked", { hasText: "src/scan.ts:41–43" }).waitFor();
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await diff.locator(".rv-picked", { hasText: "src/scan.ts:41–43" }).waitFor();
    await scan.getByRole("button", { name: "new line 42" }).focus();
    await page.keyboard.press("Shift+F10");
    await menu.getByRole("menuitem", { name: /^Comment/ }).click();
    await page.keyboard.type("Clamp once at the top of the loop instead?");
    await page.keyboard.press("Enter");
    await scan
      .locator(".rv-mine", { hasText: "Clamp once at the top of the loop instead?" })
      .getByText("draft", { exact: true })
      .waitFor();

    // Switching to split keeps the picked lines.
    await diff.getByRole("radio", { name: "Split" }).click();
    await diff.locator(".rv-picked", { hasText: "src/scan.ts:41–43" }).waitFor();
    assert.equal(
      await scan.locator('.d-row[aria-selected="true"]').count(),
      3,
      "the three picked new-side lines stay picked in split",
    );
    const pair = scan.locator(".d-pair", { has: page.getByRole("button", { name: "new line 41" }) });
    assert.equal(
      await pair.getByRole("button", { name: "old line 42" }).count(),
      1,
      "split pairs a changed line with the removed line most like it, not the first",
    );
    await diff.getByRole("radio", { name: "Unified" }).click();
    assert.equal(
      await scan.locator('.d-row[aria-selected="true"]').count(),
      4,
      "unified shows the picked range with the removed line inside it",
    );
    await diff.getByRole("radio", { name: "Split" }).click();

    await scan.getByRole("button", { name: "old line 17" }).click({ button: "right" });
    await menu.getByRole("menuitem", { name: /^Comment/ }).click();
    await page.keyboard.type("Was end + 1 ever right for an escaped quote?");
    await page.keyboard.press("Meta+Enter");
    const strip = canvas.locator(".rv-strip");
    await strip.getByText("2 comments", { exact: true }).waitFor();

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
    await page.locator(".composer .drafting", { hasText: "draft from review" }).waitFor();
    const rev = revision(patch);
    const first = `file:${patch}@${rev}#L${at("+  while (at < buf.length) {")}-L${at("+      at = Math.min(at + 2, buf.length);")}`;
    const second = `file:${patch}@${rev}#L${at('-      tokens.push(token("string", at, end));')}-L${at('-      tokens.push(token("string", at, end));')}`;
    const view = join(dir, "instruments", "review.json");
    const text = await field.inputValue();
    assert.equal(
      text,
      [
        "Review: 2 comments",
        "1. src/scan.ts:41–43\n> +  while (at < buf.length) {\n>      if (buf[at] === BACKSLASH) {\n> -      at += 2;\n> +      at = Math.min(at + 2, buf.length);\nClamp once at the top of the loop instead?",
        '2. src/scan.ts:17 (old)\n> -      tokens.push(token("string", at, end));\nWas end + 1 ever right for an escaped quote?',
      ].join("\n\n"),
      "the human's words carry readable places, no paths or hashes",
    );
    assert.deepEqual(
      await page
        .locator(".composer .refs-row .ref")
        .evaluateAll((chips) => chips.map((c) => c.getAttribute("data-ref"))),
      [first, second, `file:${view}@${revision(view)}`],
    );
    await page.waitForTimeout(300);
    assert.deepEqual(messages(), [], "a draft records nothing before Send");

    await page.locator(".composer .send").click();
    await until(() => messages().length === 1, "the human's message");
    assert.deepEqual(messages(), [
      [null, 1, `${text}\n\nReferences:\n- ${first}\n- ${second}\n- file:${view}@${revision(view)}`],
    ]);
    const id = rows(stateDir, "SELECT id FROM messages WHERE task_id = 1")[0]![0];

    // Each sent comment is now a solid mark at its lines carrying the message; the strip has no drafts left.
    await strip.getByText("no comments").waitFor();
    assert.equal(await strip.getByRole("button", { name: "Draft review" }).isDisabled(), true);
    await strip.getByRole("button", { name: `sent · m${id}` }).waitFor();
    const sent = scan.locator(".rv-sent");
    await sent.first().waitFor();
    assert.deepEqual(await sent.locator(".rv-seal").allInnerTexts(), [`sent · m${id}`, `sent · m${id}`]);
    await sent.getByText("Clamp once at the top of the loop instead?").waitFor();
    await sent.getByText("Was end + 1 ever right for an escaped quote?").waitFor();
    assert.equal(await scan.locator(".rv-mine").count(), 0);
    assert.equal(await scan.locator(".d-file-head .rv-count.sent").innerText(), "2");
    await sent.first().locator(".rv-seal").click();
    await page.locator(".panel").getByText("Clamp once at the top of the loop instead?").first().waitFor();

    // The agent replies under the human's comment by naming the exact reference that comment carried.
    const spec = JSON.parse(readFileSync(view, "utf8"));
    spec.elements.diff.props.annotations.push({
      re: first,
      author: "Mira",
      text: "Yes: one clamp at the loop head covers both branches.",
    });
    writeFileSync(view, JSON.stringify(spec));
    await sent
      .filter({ hasText: "Clamp once at the top of the loop instead?" })
      .locator(".rv-note", { hasText: "one clamp at the loop head" })
      .waitFor();

    // A comment written after Send is a new draft.
    await scan.getByRole("button", { name: "new line 49" }).click();
    await page.keyboard.press("c");
    await page.keyboard.type("And this return?");
    await page.keyboard.press("Enter");
    await strip.getByText("1 comment", { exact: true }).waitFor();

    // Viewed folds a file and the tree shows it; a new revision of the patch clears the mark.
    const bin = diff.locator('.d-file[data-file="fixtures/117.bin"]');
    await bin.getByRole("checkbox", { name: "viewed" }).check();
    await bin.getByRole("button", { name: "Open fixtures/117.bin" }).waitFor();
    await tree.locator(".rv-file[data-viewed]", { hasText: "117.bin" }).getByText("viewed").waitFor();
    // A viewed mark survives a reload.
    await page.reload();
    await bin.getByRole("button", { name: "Open fixtures/117.bin" }).waitFor();
    assert.equal(await bin.getByRole("checkbox", { name: "viewed" }).isChecked(), true);
    // A change under instruments/ is a host change, at which the view reads its files again.
    appendFileSync(patch, "\n");
    mkdirSync(join(dir, "instruments", "data"), { recursive: true });
    await bin.getByRole("button", { name: "Fold fixtures/117.bin" }).waitFor();
    assert.equal(await bin.getByRole("checkbox", { name: "viewed" }).isChecked(), false);
    assert.equal(await tree.locator(".rv-file[data-viewed]").count(), 0);
    assert.equal(messages().length, 1, "viewed marks record nothing");

    // Below the medium width the diff offers no split.
    await page.setViewportSize({ width: 420, height: 900 });
    await diff.getByRole("radio", { name: "Unified" }).waitFor({ state: "detached" });
    assert.equal(await diff.evaluate((e) => e.classList.contains("d-split")), false);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("two texts compared, an image region and a filtered log: each comment travels as an exact reference and comes back as a sent mark", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: `cp -R ${join(fixtures, "scan")}/. ${dir}/` }), say("Ready.")],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "create_task", { title: "Compare the answers", path: dir });
  mkdirSync(dir, { recursive: true });
  await send(host, "Mira", "Set it up.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const messages = () => rows(stateDir, "SELECT id, body FROM messages WHERE task_id = 1");
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(server.launch());
    await openTask(page, "Compare the answers");
    await page.locator(".instruments button", { hasText: "compare" }).click();
    const canvas = page.locator(".instrument .authored .canvas");

    // Prose compared by word: the changed words are marked on both sides, and each side's lines are their own.
    const prose = canvas.locator(".rv-diff.prose");
    await prose.locator(".d-file-head", { hasText: "answer-ada.md" }).waitFor();
    await prose.getByRole("radio", { name: "Split" }).click();
    const changed = prose.locator(".d-pair", { has: page.getByRole("button", { name: "new line 3" }) });
    assert.ok((await changed.locator('.d-row[data-kind="+"] .chg').allInnerTexts()).includes("examined"));
    assert.ok((await changed.locator('.d-row[data-kind="-"] .chg').allInnerTexts()).includes("seen"));
    const newCode = changed.locator('.d-row[data-kind="+"] .d-code');
    await newCode.evaluate((element) => {
      const chosen = getSelection()!;
      const range = document.createRange();
      range.selectNodeContents(element);
      chosen.removeAllRanges();
      chosen.addRange(range);
    });
    await newCode.click({ button: "right", position: { x: 10, y: 8 } });
    await prose
      .locator(".evidence-menu:popover-open")
      .getByRole("menuitem", { name: /^Comment/ })
      .click();
    await page.keyboard.type("Ada names the token.");
    await page.keyboard.press("Enter");
    await prose.getByRole("button", { name: "old line 7" }).click();
    await page.keyboard.press("c");
    await page.keyboard.type("Kit stops short here.");
    await page.keyboard.press("Enter");

    // Two versions of a file compared by line pair a changed line with the removed line most like it.
    const code = canvas.locator(".rv-diff").nth(1);
    await code.getByRole("radio", { name: "Split" }).click();
    const pair = code.locator(".d-pair", { has: page.getByRole("button", { name: "new line 41" }) });
    assert.equal(await pair.getByRole("button", { name: "old line 42" }).count(), 1);

    // A region dragged on an image, in image pixels.
    const layer = canvas.locator(".rv-image .rv-layer");
    await layer.scrollIntoViewIfNeeded();
    await canvas.locator(".rv-image .rv-fact", { hasText: "640×240" }).waitFor();
    const box = (await layer.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.125, box.y + box.height * 0.25);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.375, box.y + box.height * 0.75, { steps: 5 });
    await page.mouse.up();
    const region = await canvas.locator(".rv-image .rv-picked").innerText();
    const rect = /^review\/after\.svg (\d+)×(\d+) at (\d+),(\d+)$/.exec(region)!.slice(1).map(Number);
    for (const [got, want] of [
      [rect[0], 160],
      [rect[1], 120],
      [rect[2], 80],
      [rect[3], 60],
    ] as const)
      assert.ok(Math.abs(got! - want) <= 2, `${region} is near 160×120 at 80,60`);
    await page.keyboard.press("c");
    await page.keyboard.type("The quote sits inside the token now.");
    await page.keyboard.press("Enter");
    await canvas.locator(".rv-image .rv-region.draft").waitFor();

    // A log filtered through view state: matching lines keep their numbers, and the gaps between them are counted.
    const log = canvas.locator(".rv-code");
    await log.getByText("3 of 60 match /not ok/", { exact: true }).waitFor();
    assert.deepEqual(await log.locator(".d-ln").allInnerTexts(), ["14", "15", "37"]);
    assert.deepEqual(await log.locator(".d-gap").allInnerTexts(), [
      "13 hidden lines",
      "21 hidden lines",
      "23 hidden lines",
    ]);
    await canvas.getByLabel("Show lines matching").fill("fixture 15\\d");
    await log.getByText("9 of 60 match").waitFor();
    await canvas.getByLabel("Show lines matching").fill("not ok");
    await log.getByRole("button", { name: "line 37" }).click({ button: "right" });
    await log
      .locator(".evidence-menu:popover-open")
      .getByRole("menuitem", { name: /^Comment/ })
      .click();
    await page.keyboard.type("Fixture 137 again.");
    await page.keyboard.press("Enter");
    // follow: the growing file is read again and its new matching line shows.
    appendFileSync(join(dir, "instruments", "logs", "run.log"), "not ok 61 - fixture 161: expected 4, got 3\n");
    await log.getByText("4 of 61 match /not ok/", { exact: true }).waitFor();

    const strip = canvas.locator(".rv-strip");
    await strip.getByText("4 comments", { exact: true }).waitFor();
    await strip.getByRole("button", { name: "Draft review" }).click();
    await page.locator(".composer .drafting", { hasText: "Compare" }).waitFor();
    const text = await page.locator(".composer textarea").inputValue();
    assert.ok(!text.includes("sha256:") && !text.includes(dir), "the human's words carry no paths or hashes");
    for (const label of [
      "1. review/answer-ada.md:3",
      "2. review/answer-kit.md:7",
      `3. ${region}`,
      "4. instruments/logs/run.log:37",
    ])
      assert.ok(text.includes(label), label);
    const refs = await page
      .locator(".composer .refs-row .ref")
      .evaluateAll((chips) => chips.map((c) => c.getAttribute("data-ref")!));
    const ada = join(dir, "review", "answer-ada.md");
    const kit = join(dir, "review", "answer-kit.md");
    const svg = join(dir, "review", "after.svg");
    assert.deepEqual(refs.slice(0, 3), [
      `file:${ada}@${revision(ada)}#L3-L3`,
      `file:${kit}@${revision(kit)}#L7-L7`,
      `file:${svg}@${revision(svg)}#rect=${[rect[2], rect[3], rect[0], rect[1]].join(",")}`,
    ]);
    assert.match(
      refs[3]!,
      new RegExp(`^file:${join(dir, "instruments", "logs", "run.log")}@sha256:[0-9a-f]{64}#L37-L37$`),
    );
    await page.locator(".composer .send").click();
    await until(() => messages().length === 1, "the review");
    const [id, body] = messages()[0]!;
    for (const ref of refs) assert.ok(body.includes(`- ${ref}`), ref);

    await prose
      .locator(".rv-sent", { hasText: "Ada names the token." })
      .getByRole("button", { name: `sent · m${id}` })
      .waitFor();
    await prose.locator(".rv-sent", { hasText: "Kit stops short here." }).waitFor();
    await canvas.locator(".rv-image .rv-region.sent", { hasText: `m${id}` }).waitFor();
    await canvas.locator(".rv-image .rv-sent", { hasText: "The quote sits inside the token now." }).waitFor();
    await strip.getByText("no comments").waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
