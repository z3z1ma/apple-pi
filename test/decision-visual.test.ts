import assert from "node:assert/strict";
import { test } from "node:test";
import { validateElicitationSpec } from "../src/core/elicitation.ts";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const visual = {
  title: "Simulate load",
  html: `<button onclick="this.textContent='Loaded'">Try it</button><input aria-label="Load" type="range" style="width:100%">`,
};
const options = [
  { label: "Fast", value: "fast", visual },
  { label: "Slow", value: "slow", visual: { title: "Timeline", html: "<p>Five seconds</p>" } },
];
const field = { id: "plan", label: "Choose plan", kind: "choice", options };
const spec = { title: "Compare plans", visual, fields: [field] };

test("decision previews require bounded, self-contained visual specifications", () => {
  for (const kind of ["choice", "multi_choice", "ranked_choice"]) {
    validateElicitationSpec({ ...spec, fields: [{ ...field, kind }] });
  }
  for (const bad of [
    { ...visual, title: " " },
    { html: "x" },
    { ...visual, html: "\n" },
    { ...visual, html: "x".repeat(64001) },
    { ...visual, direct: true },
  ]) {
    assert.throws(() => validateElicitationSpec({ ...spec, visual: bad }));
    assert.throws(() =>
      validateElicitationSpec({ ...spec, fields: [{ ...field, options: [{ ...options[0], visual: bad }] }] }),
    );
  }
  const fields = Array.from({ length: 8 }, (_, i) => ({ ...field, id: `plan${i}` }));
  validateElicitationSpec({ title: spec.title, fields });
  assert.throws(() => validateElicitationSpec({ ...spec, fields }), /16 visuals/);
});

test("agent previews are interactive but isolated from answer controls and host state", async () => {
  const host = await startHost(tempDir("visual-state-"), tempDir("visual-work-"), scriptedProvider({ Mira: [] }).faux);
  await host.call("Mira", "elicit", spec);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(10000);
  await page.goto(server.launch());
  await page.locator("nav .need", { hasText: spec.title }).waitFor({ state: "attached" });
  await page.keyboard.press("n");
  const sheet = page.getByRole("dialog", { name: "Needs you" });
  const frame = sheet.locator('iframe[title="Fast · Simulate load"]');
  const preview = frame.contentFrame();
  await preview.getByRole("button", { name: "Try it" }).waitFor();
  assert.ok(
    await preview
      .getByRole("slider")
      .evaluate((el) => el.getBoundingClientRect().right <= document.body.getBoundingClientRect().right),
    "full-width controls respect the preview gutter",
  );
  await preview.getByRole("button", { name: "Try it" }).press("Space");
  await preview.getByRole("button", { name: "Loaded" }).waitFor();
  assert.equal(await sheet.locator(".decision-visual iframe").count(), 3);
  assert.equal(await frame.getAttribute("sandbox"), "allow-scripts");
  assert.equal(await preview.locator("body").evaluate(() => window.origin), "null");
  const view = await preview
    .locator("body")
    .evaluate(() => (window as unknown as { applePi: { view: unknown } }).applePi.view);
  assert.equal(view, null, "preview has no workspace view identity");
  assert.equal(await sheet.getByRole("radio", { name: "Fast" }).isChecked(), false);
  assert.ok(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const tile = sheet.locator(".decision-visual", { hasText: "Fast · Simulate load" });
  const original = await frame.boundingBox();
  await tile.getByRole("button", { name: "Enlarge" }).click();
  const enlarged = await frame.boundingBox();
  assert.ok(original && enlarged && enlarged.height > original.height);
  await tile.getByRole("button", { name: "Hide" }).click();
  assert.equal(await frame.isVisible(), false);
  await tile.getByRole("button", { name: "Show" }).click();
  await sheet.getByRole("radio", { name: "Slow" }).check();
  await sheet.getByRole("button", { name: /Open workspace/ }).click();
  const desk = page.locator("dialog.decision-workspace[open]");
  await desk.waitFor();
  assert.ok(await desk.getByRole("radio", { name: "Slow" }).isChecked());
  await page.keyboard.press("Escape");
  // Native Escape clears [open] before React unmounts the second set of previews.
  await sheet.locator(".decision-workspace .decision-desk").waitFor({ state: "detached" });
  await preview.getByRole("button", { name: "Loaded" }).waitFor();
  await tile.getByRole("button", { name: /Reset/ }).click();
  await preview.getByRole("button", { name: "Try it" }).waitFor();
  assert.equal(host.store.elicitations.get(1).status, "pending");
  await sheet.getByRole("button", { name: "Submit answer" }).click();
  await sheet.getByRole("status").filter({ hasText: "answer recorded" }).waitFor();
  assert.deepEqual(host.store.elicitations.get(1).answer, { plan: "slow" });
});
