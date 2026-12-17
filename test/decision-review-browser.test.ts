import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

const manifest = {
  title: "Launch settings",
  fields: [
    { kind: "number", id: "percent", label: "Traffic", min: 0, max: 100 },
    {
      kind: "choice",
      id: "region",
      label: "Region",
      options: [
        { label: "West", value: "eu-west-1" },
        { label: "East", value: "us-east-1" },
      ],
    },
    { kind: "text", id: "reason", label: "Condition" },
  ],
  presentations: [
    { title: "Planner", html: `<button onclick="decision.propose({percent:25,region:'eu-west-1'})">Suggest</button>` },
  ],
};

async function planner() {
  const work = tempDir("review-work-");
  const path = join(work, "decision.json");
  writeFileSync(path, JSON.stringify(manifest));
  const host = await startHost(tempDir("review-state-"), work, scriptedProvider({ Mira: [] }).faux);
  await host.call("Mira", "elicit", { path });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 375, height: 760 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.locator("nav .need", { hasText: manifest.title }).waitFor({ state: "attached" });
  await page.keyboard.press("n");
  const sheet = page.getByRole("dialog", { name: "Needs you" });
  const traffic = sheet.getByRole("spinbutton", { name: "Traffic" });
  const condition = sheet.getByRole("textbox", { name: "Condition", exact: true });
  await traffic.fill("10");
  await sheet.getByRole("radio", { name: "East" }).check();
  await condition.fill("Stop on regression");
  return { host, page, sheet, traffic, condition };
}

test("a proposal is compared, merged as a draft, edited and explicitly confirmed outside the sandbox", async () => {
  const { host, page, sheet, traffic, condition } = await planner();
  const frame = sheet.locator('iframe[title="Planner"]').contentFrame();
  await frame.getByRole("button", { name: "Suggest" }).click();
  const compare = sheet.getByRole("button", { name: "Compare proposal" });
  await compare.waitFor();
  assert.equal(await traffic.inputValue(), "10");
  assert.equal(await page.locator("dialog.decision-review").count(), 0);
  await compare.click();
  const changes = page.getByRole("dialog", { name: "Compare proposal" });
  assert.match(await changes.innerText(), /us-east-1[\s\S]*eu-west-1/);
  assert.ok(await changes.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press("Escape");
  await changes.waitFor({ state: "hidden" });
  assert.equal(await traffic.inputValue(), "10");
  await compare.click();
  // A later message must not replace the snapshot a human is now considering.
  await frame.locator("body").evaluate(() => {
    (window as unknown as { decision: { propose: (answer: object) => void } }).decision.propose({ percent: 90 });
  });
  await changes.getByRole("button", { name: "Use draft" }).click();
  assert.equal(await traffic.inputValue(), "25");
  assert.equal(await condition.inputValue(), "Stop on regression");
  assert.equal(host.store.elicitations.get(1).answer, null);
  await traffic.fill("101");
  assert.equal(await traffic.evaluate((el) => (el as HTMLInputElement).validity.rangeOverflow), true);
  await traffic.fill("12.5");
  const review = sheet.getByRole("button", { name: "Review answer" });
  await review.click();
  const confirmation = page.getByRole("dialog", { name: "Review answer" });
  assert.match(await confirmation.innerText(), /12\.5[\s\S]*"eu-west-1"[\s\S]*"Stop on regression"/);
  await confirmation.getByRole("button", { name: "Back to editing" }).click();
  assert.equal(host.store.elicitations.get(1).answer, null);
  await review.click();
  await confirmation.getByRole("button", { name: "Submit answer" }).click();
  await until(() => host.store.elicitations.get(1).status === "answered", "reviewed values recorded");
  assert.deepEqual(host.store.elicitations.get(1).answer, {
    percent: 12.5,
    region: "eu-west-1",
    reason: "Stop on regression",
  });
});

test("a live revision closes stale confirmation and never inherits a previous answer or notes", async () => {
  const { host, page, sheet, traffic } = await planner();
  await sheet.locator(".elicit-rationale > summary").click();
  await sheet.getByRole("textbox", { name: "Why this decision?" }).fill("For the first revision only");
  await sheet.getByRole("button", { name: "Review answer" }).click();
  const confirmation = page.getByRole("dialog", { name: "Review answer" });
  await confirmation.getByText("For the first revision only").waitFor();
  await host.call("Mira", "elicit", {
    revise: 1,
    revision: 1,
    reason: "Changed units",
    title: "Traffic in requests per second",
    fields: [manifest.fields[0]],
  });
  await confirmation.waitFor({ state: "hidden" });
  await sheet.getByRole("heading", { name: "Traffic in requests per second" }).waitFor();
  assert.equal(await traffic.inputValue(), "");
  await traffic.fill("5");
  await sheet.getByRole("button", { name: "Review answer" }).click();
  assert.doesNotMatch(await confirmation.innerText(), /For the first revision only/);
  await confirmation.getByRole("button", { name: "Submit answer" }).click();
  await until(() => host.store.elicitations.get(1).status === "answered", "revised answer recorded");
  assert.deepEqual(host.store.elicitations.get(1).answer, { percent: 5 });
});

test("the narrow decision page keeps navigation in place and focuses the receipt after submission", async () => {
  const host = await startHost(tempDir("review-state-"), tempDir("review-work-"), scriptedProvider({ Mira: [] }).faux);
  await host.call("Mira", "elicit", { path: join(import.meta.dirname, "../examples/decisions/rollout/decision.json") });
  const server = await serve(host, 0, () => {});
  const page = await (
    await launchBrowser()
  ).newPage({ viewport: { width: 320, height: 568 }, hasTouch: true, reducedMotion: "reduce" });
  page.setDefaultTimeout(10000);
  await page.goto(server.launchAt("/decisions/1"));
  await page.locator(".decision-studio iframe").contentFrame().getByText("Propose settings").tap();
  const tap = (name: string) => page.getByRole("button", { name, exact: true }).tap();
  await tap("Compare proposal");
  await tap("Use draft");
  await page.locator(".elicit-draft-heading").waitFor();
  assert.deepEqual(await page.evaluate(() => [scrollX, scrollY, document.documentElement.scrollWidth]), [0, 0, 320]);
  await tap("Review answer");
  await tap("Submit answer");
  const receipt = page.locator(".decision-receipt:focus");
  await receipt.waitFor();
  assert.ok(
    await receipt.evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight;
    }),
  );
  assert.equal(await page.locator(".decision-studio iframe").count(), 0);
});
