import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { maxPreferenceBytes, readDesktopPreferences } from "../src/desktop-preferences.ts";
import { humanToken, launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

async function launch(stateDir: string, cwd: string) {
  const host = await startHost(stateDir, cwd, scriptedProvider({ Mira: [] }).faux);
  const previous = process.env.APPLE_PI_DESKTOP;
  process.env.APPLE_PI_DESKTOP = "1";
  try {
    return { host, server: await serve(host, 0, () => {}) };
  } finally {
    if (previous === undefined) delete process.env.APPLE_PI_DESKTOP;
    else process.env.APPLE_PI_DESKTOP = previous;
  }
}

test("desktop settings follow a workspace across new ports and private browser contexts, not a session or draft", async () => {
  const state = tempDir("desktop-state-");
  const cwd = tempDir("desktop-work-");
  const { host, server } = await launch(state, cwd);
  const file = join(state, "desktop-preferences.json");
  writeFileSync(file, "{");
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const token = await page.evaluate(() => {
    sessionStorage.setItem("apple-pi-draft:agent:Mira", "secret draft");
    localStorage.setItem("other", "unrelated value");
    return sessionStorage.getItem("apple-pi-token");
  });
  assert.ok(token);
  await page.getByLabel("Theme", { exact: true }).selectOption("dark");
  await page.getByRole("radio", { name: "Tokyo Night" }).check();
  await page.getByRole("radio", { name: "Concepts" }).check();
  await page.getByLabel("Sound", { exact: true }).selectOption("arcade");
  await page.getByRole("checkbox").uncheck();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Fold the rail" }).click();
  await until(() => readDesktopPreferences(state)["apple-pi-layout"]?.folded, "desktop write");
  const stored = readFileSync(file, "utf8");
  for (const forbidden of [token, "secret draft", "unrelated value"]) assert.ok(!stored.includes(forbidden));
  await page.close();
  await host.stop();
  await server.close();
  const next = await launch(state, cwd);
  const fresh = await browser.newPage();
  await fresh.goto(next.server.launch());
  await fresh.getByRole("button", { name: "Open the rail" }).click();
  await fresh.getByRole("button", { name: "Settings", exact: true }).click();
  assert.equal(await fresh.locator("html").getAttribute("data-theme"), "dark");
  assert.equal(await fresh.locator("html").getAttribute("data-palette"), "tokyo-night");
  assert.ok(await fresh.getByRole("radio", { name: "Tokyo Night" }).isChecked());
  assert.ok(await fresh.getByRole("radio", { name: "Concepts" }).isChecked());
  assert.equal(await fresh.getByLabel("Sound", { exact: true }).inputValue(), "arcade");
  assert.equal(await fresh.getByRole("checkbox").isChecked(), false);
  assert.equal(await fresh.evaluate(() => sessionStorage.getItem("apple-pi-draft:agent:Mira")), null);
  await fresh.reload();
  await fresh.getByRole("button", { name: "Settings", exact: true }).click();
  await fresh.getByLabel("Theme", { exact: true }).selectOption("system");
  await until(() => readDesktopPreferences(state)["apple-pi-theme"] === "system", "save after reload");
});

test("desktop preference API rejects unknown keys, invalid values and oversized writes", async () => {
  const state = tempDir("desktop-state-");
  const { host, server } = await launch(state, tempDir("desktop-work-"));
  const token = await humanToken(server);
  const save = async (value: unknown) =>
    (
      await fetch(`${server.url}api/desktop-preferences`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify(value),
      })
    ).status;
  const id = host.state().trajectories[0]!.id;
  const patch = {
    "apple-pi-chat-detail": "tools",
    "apple-pi-seen": { [id]: 12 },
    "apple-pi-read": { [id]: 3 },
    "apple-pi-done": { [id]: null },
    "apple-pi-snooze": { [id]: Date.now() },
    "apple-pi-deferred": { "request:12": Date.now() },
  };
  assert.equal(await save(patch), 200);
  for (const value of [
    { "apple-pi-token": "bad" },
    { "apple-pi-draft:agent:Mira": "bad" },
    { "apple-pi-layout": { token: "bad" } },
    { "apple-pi-theme": "bad" },
    { "apple-pi-palette": "bad" },
    { "apple-pi-spell-language": "bad" },
    { "apple-pi-chat-detail": "bad" },
    { "apple-pi-read": { draft: 1 } },
    { "apple-pi-deferred": { "choice:/private/file": 2 } },
  ])
    assert.equal(await save(value), 400);
  assert.equal(await save("a".repeat(maxPreferenceBytes)), 413);
  assert.deepEqual(readDesktopPreferences(state), patch);
  assert.deepEqual(readDesktopPreferences(tempDir("desktop-other-")), {});
});
