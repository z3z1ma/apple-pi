import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, rows, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

test("sending an entry uses a keyboard and mouse typeahead ranked by match and viewer contact", async () => {
  const state = tempDir("send-ref-state-");
  const { faux } = scriptedProvider({
    Mira: [say("An answer to share.")],
    Kit: [say("Ready."), say("Received."), say("Received again.")],
    Kite: [say("Ready."), say("Newer activity."), say("Received.")],
    Sol: [say("Ready.")],
  });
  const host = await startHost(state, tempDir("send-ref-work-"), faux);
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "Question.");
  await settled(host);
  for (const name of ["Kit", "Kite", "Sol"]) {
    await host.call(null, "spawn", { name, message: "Wait." });
    await settled(host);
  }
  await host.call("Mira", "spawn", { name: "Helper", message: "" });
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const entry = page.locator("article.entry", { hasText: "An answer to share." });
  const form = page.locator("#send-form:popover-open");
  const recipient = form.getByRole("combobox", { name: "Send to" });
  const options = form.getByRole("option");
  const message = form.getByRole("textbox", { name: "Message" });
  const sendButton = form.getByRole("button", { name: "Send", exact: true });
  async function open() {
    await entry.hover();
    await entry.getByRole("button", { name: "More actions" }).click();
    await page
      .locator("#entry-menu")
      .getByRole("menuitem", { name: /^Send to an agent/ })
      .click();
    await form.waitFor();
    await recipient.waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("name") === "to");
  }
  async function names() {
    return Promise.all((await options.all()).map((option) => option.getAttribute("aria-label")));
  }
  await open();
  assert.deepEqual(
    await names(),
    ["Sol", "Kite", "Kit"],
    "recent contacts first, excluding the current agent and untouched children",
  );
  assert.ok(await sendButton.isDisabled());
  await recipient.fill("Hel");
  assert.deepEqual(await names(), [], "a short prefix does not surface an untouched child");
  await recipient.fill("Help");
  assert.deepEqual(await names(), ["Helper"], "a deliberate prefix can find a child");
  await recipient.fill("wait");
  assert.deepEqual(await names(), ["Sol", "Kite", "Kit"], "purpose is searchable");
  await recipient.fill("zzz");
  await form.getByText("No matching agents").waitFor();
  assert.ok(await sendButton.isDisabled());
  await recipient.press("Enter");
  assert.ok(await form.isVisible());
  await recipient.fill("kt");
  assert.deepEqual(await names(), ["Kite", "Kit"], "fuzzy matching is case-insensitive");
  await recipient.press("ArrowDown");
  assert.equal(await form.getByRole("option", { name: "Kit", exact: true }).getAttribute("aria-selected"), "true");
  await recipient.press("Enter");
  assert.equal(await recipient.inputValue(), "Kit");
  assert.equal(await recipient.getAttribute("aria-expanded"), "false");
  assert.ok(await message.evaluate((el) => el === document.activeElement));
  await message.fill("Please review.");
  await message.press("Enter");
  await form.waitFor({ state: "hidden" });
  await settled(host);
  const record = host
    .entries("Mira")
    .find(({ entry }) => (entry as any).message?.content?.some?.((c: any) => c.text === "An answer to share."))!;
  const query =
    "SELECT t.name, m.body FROM messages m JOIN deliveries d ON d.message_id=m.id JOIN trajectories t ON t.id=d.trajectory_id WHERE m.body LIKE 'Please review.%'";
  assert.deepEqual(rows(state, query), [["Kit", `Please review.\n\nReferences:\n- entry:Mira/${record.entry.id}`]]);

  await page.reload();
  await open();
  assert.equal((await names())[0], "Kit", "the last successful recipient survives reload");
  // Contact on another surface reorders reference recipients too.
  await send(host, "Kite", "Another question.");
  await settled(host);
  await page.reload();
  await open();
  assert.equal((await names())[0], "Kite", "the latest human message takes precedence");
  await recipient.fill("kite");
  assert.deepEqual(await names(), ["Kite"], "a strong match outranks recency");
  await recipient.press("Escape");
  assert.equal(await recipient.getAttribute("aria-expanded"), "false");
  await recipient.click();
  await form.getByRole("option", { name: "Kite", exact: true }).click();
  assert.equal(await recipient.inputValue(), "Kite");
  await sendButton.click();
  await form.waitFor({ state: "hidden" });
  await open();
  assert.equal((await names())[0], "Kite", "mouse selection also updates recipient recency");
  await recipient.fill("kit");
  assert.deepEqual(await names(), ["Kit", "Kite"], "an exact match beats a more recent prefix match");
  await recipient.fill("Kit");
  await sendButton.click();
  await form.waitFor({ state: "hidden" });
  assert.deepEqual(
    rows(
      state,
      "SELECT t.name FROM messages m JOIN deliveries d ON d.message_id=m.id JOIN trajectories t ON t.id=d.trajectory_id WHERE m.body LIKE 'References:%' ORDER BY m.id",
    ),
    [["Kite"], ["Kit"]],
    "a fully typed name can also be sent without an accompanying message",
  );
});
