import assert from "node:assert/strict";
import { test } from "node:test";
import {
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

test("an anchored composer collects entries and sends to its recipient without disturbing the viewed agent's draft", async () => {
  const state = tempDir("anchor-state-");
  const { faux } = scriptedProvider({ Mira: [say("Ready."), say("Reviewing.")], Kit: [say("The result is ready.")] });
  const host = await startHost(state, tempDir("anchor-work-"), faux);
  await send(host, "Mira", "Stand by.");
  await host.call(null, "spawn", { name: "Kit", message: "Run the check." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  const visit = (name: string) => page.locator(`nav button.trajectory[data-name="${name}"]`).click();
  const composer = page.locator("form.composer");
  const draft = composer.locator("textarea");
  const button = (name: string) => composer.getByRole("button", { name, exact: true });
  const anchor = button("Anchor composer to Mira");
  const unanchor = button("Unanchor composer from Mira");
  const question = page.locator(".log article.entry.human", { hasText: "Run the check." });
  const answer = page.locator(".log article.entry", { hasText: "The result is ready." });
  await page.goto(server.launch());
  await visit("Kit");
  await button("Anchor composer to Kit").waitFor();
  await draft.fill("Kit's unfinished draft");
  await visit("Mira");
  await anchor.waitFor();
  await draft.fill("Review this check.");
  await anchor.click();
  await visit("Kit");
  await answer.waitFor();
  await unanchor.waitFor();
  assert.equal(await draft.inputValue(), "Review this check.");

  const first = `entry:Kit/${await question.getAttribute("data-entry")}`;
  const second = `entry:Kit/${await answer.getAttribute("data-entry")}`;
  const chip = (ref: string) => composer.locator(`.ref[data-ref="${ref}"]`);
  await question.press("a");
  await chip(first).waitFor();
  await question.press("a");
  await answer.locator(".said p").click({ button: "right" });
  await page.locator("#entry-menu:popover-open").getByRole("menuitem", { name: "Attach", exact: true }).click();
  await chip(second).waitFor();

  assert.equal(await composer.locator(".refs-row .ref").count(), 2);
  await unanchor.click();
  await button("Anchor composer to Kit").waitFor();
  assert.equal(await draft.inputValue(), "Kit's unfinished draft");
  assert.equal(await composer.locator(".ref").count(), 0);
  await visit("Mira");
  await anchor.waitFor();
  assert.equal(await draft.inputValue(), "Review this check.");
  await chip(first).waitFor();
  await chip(second).waitFor();
  await anchor.click();
  await visit("Kit");
  await answer.waitFor();
  await composer.locator("button.send").click();
  const deliveries = () =>
    rows(
      state,
      `SELECT t.name, m.body FROM messages m JOIN deliveries d ON d.message_id=m.id
    JOIN trajectories t ON t.id=d.trajectory_id WHERE m.body LIKE 'Review this check.%'`,
    );
  await until(() => deliveries().length > 0, "anchored message delivered");
  assert.deepEqual(deliveries(), [["Mira", `Review this check.\n\nReferences:\n- ${first}\n- ${second}`]]);
  await composer.locator("textarea:enabled").waitFor();
  await unanchor.waitFor();
  assert.equal(await draft.inputValue(), "");
  // Collecting evidence before typing is not an empty draft for history recall.
  await question.press("a");
  await chip(first).waitFor();
  await draft.press("ArrowUp");
  assert.equal(await draft.inputValue(), "");
  await draft.press("Escape");
  assert.equal(await chip(first).count(), 1);
  assert.equal(await chip(second).count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Go to Mira’s conversation").click();
  await page.waitForURL((url) => url.pathname === "/agent/Mira");
  await unanchor.click();
  await anchor.waitFor();
});

test("anchor from the rail, collect across searches, review and deliver in the chosen order without leaving the source", async () => {
  const state = tempDir("collection-state-");
  const host = await startHost(
    state,
    tempDir("collection-work-"),
    scriptedProvider({
      Mira: [say("Ready for review.")],
      Kit: [say("Calibration passed.")],
      Sol: [say("Rollout scheduled.")],
    }).faux,
  );
  await host.call(null, "spawn", { name: "Kit", message: "Run the test suite." });
  await host.call(null, "spawn", { name: "Sol", message: "Check the release." });
  await host.call(null, "task_create", { title: "Launch", body: "Collect findings" });
  await host.call(null, "send", { task: 1, message: "Cutover window is Friday." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6500);
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Kit"]').click();
  const kit = page.locator("article.entry", { hasText: "Calibration passed." });
  await kit.waitFor();
  const source = page.url();
  const draft = page.locator("form.composer textarea");
  await draft.fill("Keep this for Kit.");
  await page.locator('nav button.trajectory[data-name="Mira"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Anchor composer to Mira" }).click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Unanchor composer from Mira").waitFor();
  await draft.fill("Compare the findings.");
  const finder = page.getByRole("dialog", { name: "Find context for Mira" });
  const search = finder.getByRole("combobox");
  const results = finder.getByRole("option");
  const refs = page.locator("form.composer .refs-row .ref");
  await button("Find context").click();
  await results.filter({ hasText: "Calibration passed" }).click();
  await search.press("Escape");
  await finder.waitFor({ state: "hidden" });
  assert.equal(await refs.count(), 0);
  await button("Find context").click();
  await results.filter({ hasText: "Calibration passed" }).click();
  await search.fill("rollout");
  await results.filter({ hasText: "Rollout scheduled" }).waitFor();
  await search.press("Enter");
  await search.fill("cutover");
  await results.filter({ hasText: "Cutover window" }).click();
  await button("3 selected").click();
  assert.equal(await results.count(), 3);
  assert.equal(await refs.count(), 0);
  await button("Attach 3 to draft").click();
  await finder.waitFor({ state: "hidden" });
  const ordered = () => refs.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-ref")));
  const [first, second, third] = await ordered();
  assert.equal(first, `entry:Kit/${await kit.getAttribute("data-entry")}`);
  assert.match(second!, /^entry:Sol\//);
  assert.match(third!, /^message:\d+$/);
  await kit.getByLabel("Attached · reference 1").waitFor();
  await page.setViewportSize({ width: 390, height: 760 });
  await page.locator(".anchor-review-trigger").click();
  const review = page.getByRole("dialog", { name: "References for Mira" });
  const preview = review.getByRole("region");
  await preview.getByText("Calibration passed.").waitFor();
  await review.getByRole("button", { name: "Move down" }).click();
  await review.locator(".anchor-review-list button").last().click();
  await preview.getByText(/Cutover window/).waitFor();
  await review.getByRole("button", { name: "Remove" }).click();
  await review.getByRole("button", { name: "Done" }).click();
  assert.deepEqual(await ordered(), [second, first]);
  await kit.getByLabel("Attached · reference 2").waitFor();
  assert.equal(page.url(), source);
  assert.equal(await draft.inputValue(), "Compare the findings.");
  await draft.press("Enter");
  const deliveries = () =>
    rows(
      state,
      `SELECT t.name,m.body FROM messages m JOIN deliveries d ON d.message_id=m.id JOIN trajectories t ON t.id=d.trajectory_id WHERE m.body LIKE 'Compare the findings.%'`,
    );
  await until(() => deliveries().length > 0, "delivered after review");
  assert.deepEqual(deliveries(), [["Mira", `Compare the findings.\n\nReferences:\n- ${second}\n- ${first}`]]);
  await button("Unanchor composer from Mira").click();
  assert.equal(await draft.inputValue(), "Keep this for Kit.");
  assert.deepEqual(errors, []);
});
