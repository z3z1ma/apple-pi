import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, openTask, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("reference faces keep file tails, revisions and fragments visible, with exact targets in detail", async () => {
  const work = tempDir("reference-polish-work-");
  const host = await startHost(tempDir("reference-polish-state-"), work, scriptedProvider({}).faux);
  const paths = ["implementation", "verification"].map((name) => join(work, "nested", name, "result.ts"));
  for (const path of paths) {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "first line\nsecond line\nthird line\n");
  }
  const refs = paths.map((path, i) => `file:${path}@sha256:${i}123456789abcdef#L2-L3`);
  const urls = ["first-review", "second-review"].map(
    (name) =>
      `https://review.example.org/projects/a-very-long-project/repository/a-very-long-repository/pulls/${name}#comment-42`,
  );
  await host.call(null, "task_create", {
    title: "Review evidence",
    body: `Compare ${refs[0]} and ${refs[1]}.`,
  });
  for (const value of [...refs, ...urls])
    await host.call(null, "link", { from: "task:1", relation: "cites", to: value });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await openTask(page, "Review evidence");
    const side = page.locator(".task-links");
    const chips = refs.map((ref) => side.locator(`button.ref[data-ref="${ref}"]`));
    for (const [i, chip] of chips.entries()) {
      await chip.waitFor();
      assert.equal(await chip.getAttribute("title"), refs[i]);
      const label = await chip.innerText();
      assert.match(label, new RegExp(`${i ? "verification" : "implementation"}/result\\.ts`));
      assert.match(label, new RegExp(`@${i}123`));
      assert.match(label, /lines 2-3/);
      assert.ok(!label.includes(work));
    }
    await chips[0]!.focus();
    const preview = page.locator(".ref-preview:popover-open");
    assert.equal(await preview.locator(".ref-target").innerText(), refs[0]);
    await preview.getByText("second line", { exact: true }).waitFor();
    await chips[0]!.blur();
    await chips[1]!.hover();
    await preview.getByText(refs[1]!, { exact: true }).waitFor();
    for (const [i, url] of urls.entries()) {
      const link = side.locator(`a[href="${url}"]`);
      assert.equal(await link.getAttribute("title"), url);
      assert.match(await link.innerText(), /review\.example\.org/);
      assert.match(await link.innerText(), new RegExp(`${i ? "second" : "first"}-review#comment-42`));
    }
    await page.setViewportSize({ width: 390, height: 900 });
    for (const target of await side.locator(".ref").all()) {
      assert.ok(await target.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "the chip's face is not clipped");
    }
    assert.ok(await page.locator(".task-view").evaluate((el) => el.scrollWidth <= el.clientWidth));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
