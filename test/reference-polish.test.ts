import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  call,
  launchBrowser,
  openTask,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
} from "./harness.ts";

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

test("decision evidence shows a task brief, message text and current file excerpt without navigation", async () => {
  const work = tempDir("chip-work-");
  const path = join(work, "reconnect.md");
  writeFileSync(path, "# Reconnect notes\n\nReplay the missing replies.");
  const spec = {
    title: "Release decision",
    refs: ["task:1", "message:1", `file:${path}`],
    fields: [{ kind: "text", id: "why", label: "Why" }],
  };
  const host = await startHost(
    tempDir("chip-state-"),
    work,
    scriptedProvider({ Mira: [call("elicit", spec), say("Waiting")] }).faux,
  );
  await host.call(null, "task_create", { title: "Slack continuity", body: "Keep conversation history intact." });
  await send(host, "Mira", "Check for duplicates before rollout.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator("nav .need", { hasText: spec.title }).click();
    const sheet = page.locator("dialog.sheet[open]");
    await sheet.getByRole("heading", { name: spec.title }).waitFor();
    const chips = sheet.locator(".refs .ref");
    const faces = await chips.evaluateAll((nodes) =>
      nodes.map((node) => ({
        kind: node.querySelector(".ref-mark")?.getAttribute("data-kind"),
        top: node.getBoundingClientRect().top,
        width: node.getBoundingClientRect().width,
      })),
    );
    assert.deepEqual(
      faces.map((face) => face.kind),
      ["task", "message", "file"],
    );
    assert.equal(new Set(faces.map((face) => face.top)).size, 1, "evidence fits on one row, not in a panel column");
    assert.ok(faces[1]!.width < faces[2]!.width, "chips size to their content");

    assert.match(await chips.first().innerText(), /Slack continuity/);
    const preview = sheet.locator(".ref-preview:popover-open");
    await chips.first().hover();
    await preview.getByText("Keep conversation history intact.").waitFor();
    await chips.nth(1).hover();
    await preview.getByText(/Check for duplicates/).waitFor();
    await chips.last().focus();
    await preview.getByText(/Replay the missing replies/).waitFor();
    await chips.last().press("Escape");
    await preview.waitFor({ state: "hidden" });
    assert.ok(await sheet.isVisible());
    writeFileSync(path, "Updated reconnect plan.");
    await chips.last().hover();
    await preview.getByText("Updated reconnect plan.").waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
