import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

test("perspectives compare partial proposals, invite, reply with a snapshot and keep earlier advice read-only", async () => {
  const host = await startHost(
    tempDir("voices-state-"),
    tempDir("voices-work-"),
    scriptedProvider({ Mira: [], Kit: [say("I will check the evidence.")] }).faux,
  );
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call(null, "task_create", { title: "Pilot readiness review" });
  await host.call("Kit", "observe", { body: "The overnight pilot passed all checks." });
  const fields = [
    { kind: "number", id: "hours", label: "Hours" },
    { kind: "boolean", id: "automatic", label: "Automatic" },
  ];
  await host.call("Mira", "elicit", { title: "Original schedule", fields });
  await host.call("Kit", "send", {
    to: ["decision:1"],
    revision: 1,
    message: "Wait for the pilot",
    answer: { hours: 0, automatic: false },
  });
  await host.call("Mira", "send", {
    to: ["decision:1"],
    revision: 1,
    message: "We have enough data",
    answer: { hours: 12, automatic: true },
  });
  const server = await serve(host, 0, () => {});
  const page = await (
    await launchBrowser()
  ).newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.locator("nav .need", { hasText: "Original schedule" }).waitFor({ state: "attached" });
  await page.keyboard.press("n");
  const sheet = page.getByRole("dialog", { name: "Needs you" });
  const voices = sheet.locator(".decision-voices");
  const entry = voices.locator(".voice-entry").first();
  await voices.getByRole("combobox", { name: "Compare suggestions" }).selectOption("automatic");
  assert.equal(await entry.locator(".voice-position").innerText(), "No");
  await voices.getByText("Hide advice").click();
  assert.equal(await voices.locator(".voice-entry").count(), 0);
  await voices.getByText("Show advice").click();
  await entry.locator("summary").first().click();
  const hours = sheet.getByRole("spinbutton", { name: "Hours" });
  await hours.fill("8");
  await entry.getByText("Review proposal").click();
  const review = page.locator("dialog.decision-review");
  await review.getByText("Keep current draft").click();
  assert.equal(await hours.inputValue(), "8");
  await entry.getByText("Reply", { exact: true }).click();
  await entry.getByLabel(/Reply to Kit/).fill("Start at eight hours.");
  const search = entry.getByRole("combobox", { name: "Search evidence" });
  await search.tap();
  await entry.getByRole("option", { name: /overnight pilot/ }).waitFor();
  await search.fill("pilot");
  await entry.getByRole("option", { name: /overnight pilot/ }).waitFor();
  await search.press("ArrowDown");
  await search.press("Enter");
  await entry.getByRole("button", { name: "Remove observation:1" }).waitFor();
  await search.fill("pilot");
  await entry.getByRole("option", { name: /Pilot readiness/ }).tap();
  await entry.getByRole("button", { name: "Remove task:1" }).tap();
  await search.fill("https://example.org/pilot");
  await search.press("Enter");
  await search.fill("nopezz");
  await entry.getByText(/No matches/).waitFor();
  await search.press("Escape");
  assert.equal(await search.getAttribute("aria-expanded"), "false");
  await entry.getByText("Reply", { exact: true }).click();
  await entry.getByText("Reply", { exact: true }).click();
  await entry.getByRole("button", { name: "Remove observation:1" }).waitFor();
  await entry.getByText("Attach draft values").click();
  await hours.fill("10");
  assert.ok(await voices.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const posting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/ops/decision_contribute", async (route) => {
    posting.resolve();
    await release.promise;
    await route.continue();
  });
  await entry.getByText("Post perspective").click();
  await posting.promise;
  try {
    const reply = entry.getByText("Reply", { exact: true });
    await reply.click();
    await reply.click();
    assert.ok(await entry.getByLabel(/Reply to Kit/).isDisabled());
  } finally {
    release.resolve();
  }
  await voices.getByText("Perspective posted").waitFor();
  await voices.getByText("Start at eight hours.", { exact: true }).waitFor();
  const contribution = host.store.rooms.get(1).contributions.at(-1)!;
  assert.equal(contribution.author.kind, "person");
  assert.deepEqual(contribution.answer, { hours: 8 });
  assert.deepEqual(contribution.refs, ["observation:1", "https://example.org/pilot"]);
  assert.equal(contribution.replyTo, 1);
  await entry.getByText("Ask follow-up").click();
  await entry.getByLabel(/Question for Kit/).fill("How long should the pilot run?");
  await entry.getByText("Send invitation").click();
  await voices.getByText("Invitation sent").waitFor();
  const invite = host.store.rooms.get(1).invitations[0]!;
  assert.equal(invite.to.name, "Kit");
  assert.match(invite.body, /#1: How long/);
  assert.equal(host.store.elicitations.get(1).status, "pending");
  await host.call("Mira", "elicit", {
    title: "Revised schedule",
    revise: 1,
    revision: 1,
    reason: "The pilot ended early.",
    fields,
  });
  await voices.getByText("The pilot ended early.").waitFor();
  assert.equal(await voices.locator(".voice-entry").count(), 0);
  await voices.getByText(/Previous revisions/).click();
  await voices.locator(".voice-past > summary").click();
  await entry.locator("summary").first().click();
  await entry.getByText("Wait for the pilot", { exact: true }).last().waitFor();
  assert.equal(await entry.getByRole("button").count(), 0);
  assert.equal(await hours.inputValue(), "");
});
