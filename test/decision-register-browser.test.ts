import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("workspace decisions search old advice, link to a named revision and dismiss only the live revision", async () => {
  const host = await startHost(
    tempDir("register-state-"),
    tempDir("register-work-"),
    scriptedProvider({ Mira: [] }).faux,
  );
  const fields = [{ id: "why", label: "Explain your plan", kind: "text" }];
  await host.call("Mira", "elicit", { title: "Original plan", fields });
  await host.call("Mira", "send", { to: ["decision:1"], revision: 1, message: "Check the water table." });
  await host.call("Mira", "elicit", {
    title: "Revised plan",
    fields,
    revise: 1,
    revision: 1,
    reason: "More evidence available.",
  });
  await host.call("Mira", "elicit", { title: "Related proposal", fields, refs: ["decision:1@1"] });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(6000);
  const reads: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/decisions/")) reads.push(req.url());
  });
  await page.goto(server.launch());
  await page
    .getByRole("navigation", { name: "Places" })
    .getByRole("button", { name: "Decisions", exact: true })
    .click();
  const list = page.locator(".decisions-page");
  await list.getByText("Related proposal").waitFor();
  const search = list.getByLabel("Search decisions");
  await search.fill("water table");
  await list.getByText("1–1 of 1").waitFor();
  assert.equal(reads.length, 0, "the register reads headers only");
  const row = list.getByRole("button", { name: /Revised plan/ });
  assert.match(await row.innerText(), /Revision 2/);
  assert.match(await row.innerText(), /1 contribution/);
  await row.click();
  await page.waitForURL(/\/decisions\/1$/);
  const detail = page.locator(".decision-page");
  await detail.getByText("More evidence available.").waitFor();
  await detail.getByRole("button", { name: /01 Explain your plan/ }).click();
  assert.equal(await detail.locator(".decision-field:focus").count(), 1);
  await detail.getByText("← Decisions").click();
  assert.equal(await search.inputValue(), "water table");
  await list.getByRole("button", { name: "Clear filters" }).click();
  await list.getByText("Related proposal").click();
  await detail.locator('[data-ref="decision:1@1"]').click();
  await page.waitForURL(/\/decisions\/1@1$/);
  await page.reload();
  await detail.getByText("Superseded · read only").waitFor();
  await detail.getByText(/You followed a link to revision 1/).waitFor();
  assert.equal(await detail.locator(".voice-past[open] .elicit-form").count(), 0);
  await page.setViewportSize({ width: 360, height: 740 });
  assert.equal(await detail.locator(".decision-desk").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("nav .need", { hasText: "Revised plan" }).click();
  const dismiss = page.waitForRequest((req) => req.url().endsWith("/api/needs/dismiss"));
  await page.getByRole("dialog", { name: "Needs you" }).getByRole("button", { name: "Dismiss", exact: true }).click();
  assert.deepEqual((await dismiss).postDataJSON(), { key: "elicitation:1", revision: 2 });
  await page.locator("nav .need", { hasText: "Revised plan" }).waitFor({ state: "detached" });
  assert.equal(host.store.elicitations.get(1).status, "cancelled");
});
