import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { paths } from "../src/ui/route.ts";
import { network } from "./network-fixture.ts";
import { until } from "./harness.ts";

const inner = (href: string) => new URL(new URL(href).searchParams.get("remote")!, href);

test("Shift-click opens an owned peer beside the current workspace with independent history and drafts", async (t) => {
  const { page, row, id } = await network(t);
  const main = page.frameLocator("main iframe[data-network=devbox]");
  const side = page.frameLocator(".panel iframe[data-network-split]");
  const textarea = "form.composer textarea";
  await page.locator(row).click();
  await main.locator(textarea).fill("Keep this in the main record");
  await page.locator(row).focus();
  await page.keyboard.press("F6");
  await main.locator(".log:focus").waitFor();
  await page.keyboard.press("F6");
  await main.locator(`${textarea}:focus`).waitFor();
  await page.keyboard.press("F6");
  await page.locator(`${row}:focus`).waitFor();
  const original = page.url();
  await page.locator(row).click({ modifiers: ["Shift"] });
  await side.locator(".log").getByText("Devbox record").waitFor();
  assert.equal(await side.locator(textarea).inputValue(), "");
  await side.locator(textarea).fill("Different split draft");
  await page.keyboard.press("F6");
  await page.getByRole("tab", { name: "Mira on devbox" }).and(page.locator(":focus")).waitFor();
  const split = page.url();
  assert.equal(new URL(split).searchParams.get("panel"), `route:${paths.remote(`devbox/${id}`)}`);
  await page.locator(".panel .network-bar").getByText("Workspace").click();
  await side.locator("section.nucleus").waitFor();
  assert.equal(new URL(page.url()).pathname, new URL(original).pathname);
  await page.goBack();
  await side.locator(".log").getByText("Devbox record").waitFor();
  assert.equal(page.url(), split);
  assert.equal(await side.locator(textarea).inputValue(), "Different split draft");
  await page.goBack();
  await page.locator(".panel").waitFor({ state: "detached" });
  assert.equal(page.url(), original);
  await page.goForward();
  await side.locator(".log").getByText("Devbox record").waitFor();
  assert.equal(await main.locator(textarea).inputValue(), "Keep this in the main record");
  assert.equal(await side.locator(textarea).inputValue(), "Different split draft");
});

test("remote file previews replace history; pairing belongs to the remote URL through Back, Forward and reload", async (t) => {
  const { page, frame, remote, local, id } = await network(t);
  await page.setViewportSize({ width: 2048, height: 980 });
  const file = "remote notes.txt";
  writeFileSync(join(remote.host.cwd, file), "Devbox file\n");
  writeFileSync(join(local.host.cwd, file), "Laptop file\n");
  await page.getByRole("button", { name: "Open devbox", exact: true }).click();
  await frame.getByRole("region", { name: "Go to" }).getByRole("button", { name: "Codebase", exact: true }).click();
  await frame.locator(`.codebase-tree [data-type=item][data-item-path="${file}"]`).click();
  const line = frame.locator('.codebase-editor [data-line="1"]');
  await line.filter({ hasText: "Devbox file" }).waitFor();
  const preview = page.url();
  assert.equal(inner(preview).pathname, paths.codebase);
  assert.equal(inner(preview).searchParams.get("file"), file);
  await frame.getByRole("button", { name: "Choose chat beside editor" }).click();
  await frame.getByRole("option", { name: "Mira", exact: true }).click();
  const side = frame.frameLocator(".panel iframe.workspace-pane");
  const record = side.locator(".log").getByText("Devbox record");
  await record.waitFor();
  const paired = page.url();
  assert.equal(new URL(paired).searchParams.get("panel"), null);
  assert.equal(inner(paired).searchParams.get("panel"), `agent:${id}`);
  await page.goBack();
  await frame.locator(".panel").waitFor({ state: "detached" });
  assert.equal(page.url(), preview);
  await page.goBack();
  await frame.locator("section.nucleus").waitFor();
  await page.goForward();
  await line.waitFor();
  await page.goForward();
  await record.waitFor();
  assert.equal(page.url(), paired);
  await page.reload();
  await record.waitFor();
  assert.equal(await line.textContent(), "Devbox file");
});

test("a remote deep link cannot retarget a UUID, and reconnect restores the original selection", async (t) => {
  const { page, frame, id } = await network(t);
  const address = `devbox/${id}`;
  await page.goto(new URL(paths.remote(address, paths.trajectory("Mira")), page.url()).href);
  await page.getByText("Invalid workspace link.").waitFor();
  assert.equal(await page.locator(".network-window:not([hidden])").count(), 0);
  let fail = true;
  await page.route("**/api/network/owner/devbox/api/session", (route) =>
    fail ? route.fulfill({ status: 503 }) : route.continue(),
  );
  const href = new URL(paths.remote(address), page.url()).href;
  await page.goto(href);
  await frame.getByText("Cannot open devbox.").waitFor();
  fail = false;
  await frame.getByRole("button", { name: "Retry" }).click();
  await frame.locator(".log").getByText("Devbox record").waitFor();
  assert.equal(page.url(), href);
  assert.equal(await frame.locator("body").evaluate(() => location.pathname), paths.trajectory(id));
});

test("closing a remote editor split retains its unsaved buffer and saves only on the selected peer", async (t) => {
  const { page, remote, local } = await network(t);
  await page.setViewportSize({ width: 2400, height: 980 });
  const file = "work.txt";
  const here = join(local.host.cwd, file);
  const there = join(remote.host.cwd, file);
  writeFileSync(here, "Laptop file\n");
  writeFileSync(there, "Devbox file\n");
  const url = new URL(page.url());
  url.searchParams.set("panel", `route:${paths.remote("devbox", `/files?file=${file}`)}`);
  await page.goto(url.href);
  const side = page.frameLocator(".panel iframe[data-network-split]");
  const editor = side.getByRole("textbox", { name: file, exact: true });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("Peer draft");
  await side.locator('.codebase-editor [data-line="1"]').filter({ hasText: "Peer draft" }).waitFor();
  await page.getByRole("button", { name: "Close Workspace on devbox tab" }).click();
  await page.locator(".panel").waitFor({ state: "detached" });
  assert.equal(readFileSync(there, "utf8"), "Devbox file\n");
  await page.goBack();
  await side.locator('.codebase-editor [data-line="1"]').filter({ hasText: "Peer draft" }).waitFor();
  await editor.press("ControlOrMeta+s");
  await until(() => readFileSync(there, "utf8").trim() === "Peer draft", "remote split save");
  assert.equal(readFileSync(here, "utf8"), "Laptop file\n");
});

test("a browser opened in an owned peer's split stays on that peer through promotion and reload", async (t) => {
  const { page, frame, remote, local } = await network(t);
  await page.setViewportSize({ width: 2048, height: 980 });
  await page.getByRole("button", { name: "Open devbox", exact: true }).click();
  await frame.getByRole("button", { name: "Open terminal or browser" }).click();
  await frame.getByRole("menuitem", { name: "Open browser" }).click({ modifiers: ["Shift"] });
  await frame.locator(".panel .browser-viewport canvas[data-viewport-width]").waitFor({ state: "attached" });
  const [tab] = remote.host.browsers.list();
  assert.ok(tab);
  assert.deepEqual(local.host.browsers.list(), []);
  assert.equal(inner(page.url()).searchParams.get("panel"), `browser:${tab.id}`);
  await frame.locator(".machine .proc.browser").click();
  await frame.getByText("This browser is already open in the main view.").waitFor();
  assert.equal(inner(page.url()).pathname, paths.browser(tab.id));
  await page.reload();
  await frame.locator("main .browser-viewport canvas[data-viewport-width]").waitFor({ state: "attached" });
  assert.equal(await frame.locator(".browser-view").count(), 1);
  assert.deepEqual(local.host.browsers.list(), []);
});

test("double-clicking an owned peer agent centers it in that machine's Nucleus", async (t) => {
  const { page, frame, row, id } = await network(t);
  await page.locator(row).dblclick({ delay: 50 });
  await frame.locator("section.nucleus canvas").first().waitFor();
  assert.equal(inner(page.url()).pathname, paths.nucleus(id));
});
