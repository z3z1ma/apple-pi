import assert from "node:assert/strict";
import { test } from "node:test";
import { booleanMap, decodePreference, layoutPreference, numberMap, stringList } from "../src/ui/preferences.ts";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("presentation preference decoding accepts its existing values and defaults invalid data", () => {
  assert.deepEqual(decodePreference('{"rail":320,"folded":true}', layoutPreference, {}), { rail: 320, folded: true });
  assert.deepEqual(decodePreference('{"Mira":3}', numberMap, {}), { Mira: 3 });
  assert.deepEqual(decodePreference('{"Mira":false}', booleanMap, {}), { Mira: false });
  assert.deepEqual(decodePreference('["Mira"]', stringList, []), ["Mira"]);
  for (const raw of [null, "{", "null", "[]", '{"Mira":"3"}'])
    assert.deepEqual(decodePreference(raw, numberMap, {}), {});
  assert.deepEqual(decodePreference('{"folded":"false"}', layoutPreference, {}), {});
  assert.deepEqual(decodePreference("[42]", stringList, []), []);
});

test("malformed browser presentation preferences do not prevent opening a workspace or restoring a draft", async () => {
  const { faux } = scriptedProvider({ Mira: [] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await page.addInitScript(() => {
    localStorage.setItem("apple-pi-layout", "{");
    localStorage.setItem("apple-pi-seen", "null");
    localStorage.setItem("apple-pi-read", "[]");
    localStorage.setItem("apple-pi-pins", "{}");
    localStorage.setItem("apple-pi-done", '{"Mira":false}');
    localStorage.setItem("apple-pi-folds", "{");
    localStorage.setItem("apple-pi-recent", "{");
    sessionStorage.setItem("apple-pi-reading", "{");
    sessionStorage.setItem("apple-pi-folds", "null");
    sessionStorage.setItem("apple-pi-draft:agent:Mira", JSON.stringify({ text: "Keep my draft" }));
  });
  await page.goto(server.launch());
  await page.locator(".hostbar .brand").waitFor();
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const composer = page.locator("form.composer textarea");
  await page.waitForFunction(
    () => document.querySelector<HTMLTextAreaElement>("form.composer textarea")?.value === "Keep my draft",
  );
  assert.equal(await composer.inputValue(), "Keep my draft");
  assert.equal(
    await page.evaluate(() => localStorage.getItem("apple-pi-layout")),
    "{",
    "reads do not rewrite preferences",
  );
  assert.ok(await page.evaluate(() => sessionStorage.getItem("apple-pi-token")), "sign-in remains independent");
});
