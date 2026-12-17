import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

test("Codebase questions follow saved code across the tree, editor and agent records", async () => {
  const cwd = tempDir("codebase-questions-");
  const path = "src/example.txt";
  mkdirSync(join(cwd, "src"));
  const text = "alpha\nbeta\n";
  writeFileSync(join(cwd, path), text);
  const host = await startHost(
    tempDir("codebase-questions-state-"),
    cwd,
    scriptedProvider({
      Mira: [say("Ready.")],
      Kit: [say("Fresh answer.")],
      "Side-*": [say("Beta is the second value.")],
    }).faux,
  );
  await send(host, "Mira", "Review this project.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    page.setDefaultTimeout(5000);
    const url = new URL(server.launch());
    url.pathname = "/files";
    await page.goto(url.href);
    const row = (name: string) => page.locator(`.codebase-tree [data-item-path="${name}"][data-type="item"]`);
    const folder = row("src/");
    const ask = page.getByRole("dialog", { name: "Ask about code" });
    const badge = (name: string) => row(name).locator('[data-item-section="decoration"] > span');
    await folder.hover();
    await badge("src/").click();
    await ask.getByText("src/", { exact: true }).waitFor();
    assert.equal(await row(path).count(), 0);
    await page.keyboard.press("Escape");
    await folder.click();
    await row(path).click();
    await page.getByRole("textbox", { name: path }).waitFor();
    await page.locator('.codebase-editor [data-line="2"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Ask about Line…", exact: true }).click();
    await ask.getByText("beta", { exact: true }).waitFor();
    const button = ask.getByRole("button", { name: "Ask in Side-Thread" });
    assert.ok(await button.isDisabled());
    await ask.getByRole("textbox", { name: "Question" }).fill("Why beta?");
    const response = page.waitForResponse((r) => r.url().endsWith("/api/tools/fork"));
    await button.click();
    const post = await response;
    assert.equal(post.status(), 200, await post.text());
    const params = post.request().postDataJSON();
    assert.equal(params.from, host.state().trajectories.find((t) => t.name === "Mira")!.id);
    assert.equal(params.sideThread, true);
    assert.deepEqual(params.refs, [
      `file:${join(host.cwd, path)}@sha256:${createHash("sha256").update(text).digest("hex")}#L2-L2`,
    ]);
    await page
      .frameLocator(".panel iframe.workspace-pane")
      .getByText("Beta is the second value.", { exact: true })
      .first()
      .waitFor();
    await badge("src/").filter({ hasText: "? 1" }).waitFor();
    const inline = page.locator(".code-line-question");
    await inline.getByText("Beta is the second value.", { exact: true }).waitFor();
    await page.locator('.codebase-editor [data-line="1"]').click({ position: { x: 18, y: 8 } });
    await page.locator('.codebase-editor [data-line="1"][data-editor-active-line]').waitFor();
    await page.keyboard.press("x");
    await page.getByRole("tabpanel").getByText("Unsaved", { exact: true }).waitFor();
    await inline.waitFor({ state: "hidden" });
    await page.keyboard.press("ControlOrMeta+z");
    await inline.click();
    await page.reload();
    await page.getByRole("button", { name: "Ask · 1", exact: true }).click();
    await ask.getByText("Why beta?", { exact: true }).waitFor();
    await ask.getByText("Beta is the second value.", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await badge("src/").click();
    await ask.getByText("Why beta?", { exact: true }).click();
    await ask.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).searchParams.get("file"), path);
    writeFileSync(join(cwd, path), "unrelated replacement\n");
    await page.locator('.codebase-editor [data-line="1"]').filter({ hasText: "unrelated replacement" }).waitFor();
    await inline.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Ask · 1", exact: true }).click();
    await ask.getByText(/different revision/).waitFor();
    await ask.getByRole("button", { name: "Use context from" }).click();
    await ask.getByRole("button", { name: "New agent", exact: true }).click();
    await ask.getByRole("textbox", { name: "Question" }).fill("What changed?");
    await ask.getByRole("button", { name: "Ask new agent" }).click();
    await page
      .frameLocator(".panel iframe.workspace-pane")
      .getByText("Fresh answer.", { exact: true })
      .first()
      .waitFor();
    await page.reload();
    await page.getByRole("button", { name: "Ask · 2", exact: true }).click();
    await ask.getByText("What changed?", { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
});
