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
