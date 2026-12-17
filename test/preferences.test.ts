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
    sessionStorage.setItem("apple-pi-reading-v2", "{");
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

test("settings preview, mute, and theme choices persist in this browser", async () => {
  const host = await startHost(
    tempDir("apple-pi-state-"),
    tempDir("apple-pi-work-"),
    scriptedProvider({ Mira: [] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    const enabled = dialog.getByRole("checkbox");
    const sound = dialog.getByLabel("Sound", { exact: true });
    const theme = dialog.getByLabel("Theme", { exact: true });
    assert.equal(await enabled.isChecked(), true);
    await sound.selectOption("arcade");
    await enabled.uncheck();
    await dialog.getByRole("button", { name: "Preview sound" }).click();
    await theme.selectOption("dark");
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    await dialog.getByRole("button", { name: "Done" }).click();
    await page.reload();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    assert.equal(await enabled.isChecked(), false);
    assert.equal(await sound.inputValue(), "arcade");
    assert.equal(await theme.inputValue(), "dark");
    await theme.selectOption("system");
    assert.equal(await page.locator("html").getAttribute("data-theme"), null);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Agents and tasks" }).click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await dialog.waitFor();
    const bounds = (await dialog.boundingBox())!;
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("palette previews match the workspace and keep text legible in both modes", async () => {
  const host = await startHost(
    tempDir("palette-state-"),
    tempDir("palette-work-"),
    scriptedProvider({ Mira: [] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ colorScheme: "light" });
  await page.addInitScript(() => localStorage.setItem("apple-pi-palette", '"unrecognized"'));
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  assert.ok(await dialog.getByRole("radio", { name: "Apple Pi" }).isChecked());
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const nucleus = page.locator(`section.nucleus[data-mode="${colorScheme}"]`);
    const sceneColors = () =>
      nucleus.evaluate((node) => [
        getComputedStyle(node).backgroundImage,
        getComputedStyle(node.querySelector(".nu-stage")!).color,
        getComputedStyle(node.querySelector(".nu-top")!).color,
      ]);
    const expected = await sceneColors();
    for (const choice of await dialog.locator(".theme-choice").all()) {
      await choice.click();
      assert.deepEqual(await sceneColors(), expected, "Changing palette leaves Nucleus in its own colors");
      const issues = await choice.evaluate((el) => {
        const probe = document.body.appendChild(document.createElement("span"));
        function luminance(role: string) {
          probe.style.color = `var(--${role})`;
          const [r, g, b] = getComputedStyle(probe)
            .color.match(/\d+/g)!
            .map((n) => Number(n) / 255)
            .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05;
        }
        const problems = [];
        const swatch = el.querySelector("rect")!;
        if (getComputedStyle(swatch).fill !== getComputedStyle(document.body).backgroundColor) problems.push("preview");
        for (const bg of ["bg", "bg-2", "bg-3"]) {
          const ground = luminance(bg);
          for (const fg of ["fg", "fg-2", "fg-3", "ink", "ok", "fail", "attn"]) {
            const ratio = luminance(fg) / ground;
            if (Math.max(ratio, 1 / ratio) < 4.5) problems.push(`${fg} on ${bg}`);
          }
        }
        probe.remove();
        return problems;
      });
      assert.deepEqual(issues, [], `${await choice.innerText()} ${colorScheme}: ${issues.join(", ")}`);
    }
  }
  await page.keyboard.press("ArrowRight");
  assert.ok(await dialog.getByRole("radio", { name: "Apple Pi" }).isChecked());
  await page.keyboard.press("Escape");
  await page.locator("button.theme").click();
  assert.equal(await page.locator("html").getAttribute("data-palette"), "apple-pi");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
});
