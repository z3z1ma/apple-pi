import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { type Page } from "playwright-core";
import { getPrompt } from "../src/prompt-library.ts";
import { pathFacts } from "../src/instruments/files.ts";
import {
  call,
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;

// The parent accepts drafts only while the human uses the frame. Wait for its bridge and focus before asking.
async function activateDraft(page: Page, frame: string) {
  const button = page.frameLocator(frame).locator("#ask:enabled");
  await button.focus();
  await page.waitForFunction((selector) => document.activeElement?.matches(selector), frame);
  await button.press("Enter");
}

async function mention(page: Page, typed: string, option: string) {
  await page.locator("form.composer textarea").pressSequentially(typed);
  await page.locator('#mention-list [role="option"][aria-selected="true"]', { hasText: option }).waitFor();
  await page.keyboard.press("Enter");
}

test("the composer addresses agents with @, keeps drafts per addressee, recalls, carries picked files and starts a new agent with its first message", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(join(work, "notes.txt"), "the parser drops the last token\n");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "echo looked" }), say("Seen."), say("Read it."), say("Noted.")],
    Sol: [say("Seen too.")],
    Kit: [say("Reviewing.")],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "spawn", { name: "Sol", message: "" });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const bodies = () => rows(stateDir, "SELECT body FROM messages").map(([body]) => body as string);
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    const origin = new URL(server.url).origin;
    const field = page.locator("form.composer textarea");
    const sendButton = page.locator("form.composer button.send");

    await page.goto(`${origin}/agent/Mira`);
    await field.fill("Look. ");
    await mention(page, "@Sol", "Sol");
    await page.locator(".composer .recipient", { hasText: "Sol" }).waitFor();
    assert.equal(await field.inputValue(), "Look. @Sol ");
    assert.equal(await sendButton.innerText(), "Send to Mira + Sol");
    await field.pressSequentially("@");
    const agentRows = page.locator('#mention-list [role="option"][data-agent]');
    await page.locator("#mention-list:popover-open").waitFor();
    assert.equal(await agentRows.count(), 0, "agents without a prior message stay out of broad suggestions");
    await field.pressSequentially("Sol");
    await agentRows.filter({ hasText: "Sol" }).waitFor();
    assert.equal(await agentRows.locator(".hint").textContent(), "added", "exact lookup marks an existing recipient");
    await page.keyboard.press("Enter");
    assert.equal(await field.inputValue(), "Look. @Sol ", "picking an agent already added adds nothing");
    await sendButton.click();
    const recorded = await page.locator(".recorded").innerText();
    assert.match(recorded, /wakes Mira now/);
    assert.match(recorded, /wakes Sol now/);
    for (const name of ["Mira", "Sol"])
      await until(
        () => host.entries(name).some(({ entry }) => JSON.stringify(entry).includes("Look. @Sol")),
        `the message in ${name}'s record`,
      );
    await settled(host);

    assert.equal(await field.inputValue(), "");
    await field.press("ArrowUp");
    assert.equal(
      await field.inputValue(),
      "Look. @Sol ",
      "up in an empty field recalls the last message to this addressee",
    );
    await field.press("Escape");
    assert.equal(await field.inputValue(), "");

    await field.fill("Half a thought");
    await page.goto(`${origin}/floor`);
    await page.locator(".hostbar").waitFor();
    assert.equal(await field.inputValue(), "", "the floor has its own draft");
    await page.goto(`${origin}/agent/Mira`);
    await page.locator(".hostbar").waitFor();
    assert.equal(await field.inputValue(), "Half a thought", "the draft returns with its addressee");

    await field.fill("");
    await field.pressSequentially("@ran");
    await page
      .locator('#mention-list [role="option"][data-group="Entries of Mira"]', { hasText: /^#\d+Ran echo looked$/ })
      .waitFor();
    await field.press("Escape");
    await field.fill("See ");
    await mention(page, "@not", "notes.txt");
    const reference = `file:${work}/notes.txt@${revision(join(work, "notes.txt"))}`;
    await page.locator(`.composer .refs-row button.ref[data-ref="${reference}"]`).waitFor();
    // Absolute completion starts at the filesystem root and picks the same revision-qualified chip.
    await field.fill("See @/");
    const firstDir = work.split("/")[1]!;
    await page.locator('#mention-list [data-group="Files"]', { hasText: `/${firstDir}/` }).waitFor();
    const unrelated = tempDir("apple-pi-unrelated-");
    const parent = await pathFacts(host, dirname(work));
    assert.ok(parent.entries?.some((entry) => join(dirname(work), entry.name) === work));
    assert.ok(!parent.entries?.some((entry) => join(dirname(work), entry.name) === unrelated));
    await assert.rejects(pathFacts(host, unrelated), /in no task directory/);
    const nested = join(work, "MixedCase");
    mkdirSync(nested);
    const absolute = join(nested, "Details.txt");
    writeFileSync(absolute, "absolute reference\n");
    await field.fill(`See @${nested}/Det`);
    await page.locator('#mention-list [data-group="Files"]', { hasText: absolute }).click();
    const absoluteReference = `file:${absolute}@${revision(absolute)}`;
    await page.locator(`.composer .refs-row button.ref[data-ref="${absoluteReference}"]`).waitFor();
    await sendButton.click();
    await until(
      () => bodies().includes(`See\n\nReferences:\n- ${reference}\n- ${absoluteReference}`),
      "the message with the exact file reference",
    );
    await page.waitForFunction(() => !document.querySelector<HTMLTextAreaElement>("form.composer textarea")!.value);
    await settled(host);
    await page.reload();
    await page.locator(".hostbar").waitFor();
    assert.equal(await field.inputValue(), "", "a sent draft is gone");

    await page.goto(`${origin}/floor`);
    await page.locator(".hostbar").waitFor();
    assert.equal(await field.getAttribute("placeholder"), "Write to @…");
    await mention(page, "@Mr", "Mira");
    await field.pressSequentially("from the floor");
    await sendButton.click();
    await page.locator(".recorded").waitFor();
    await settled(host);
    await page.goto(`${origin}/agent/Mira`);
    await page.locator(".hostbar").waitFor();
    await field.press("ArrowUp");
    assert.equal(
      await field.inputValue(),
      "@Mira from the floor",
      "Up recalls the last message to Mira, wherever it was written",
    );
    await field.fill("");
    await page.goto(`${origin}/floor`);
    await page.locator(".hostbar").waitFor();
    assert.ok(await sendButton.isDisabled(), "nobody is addressed on the floor");
    await field.pressSequentially("@");
    await page.locator('#mention-list [role="option"]').first().filter({ hasText: "Mira" }).waitFor();
    await field.press("Escape");
    await field.fill("");
    await mention(page, "@new", "A new agent");
    await page.locator(".composer .starts").waitFor();
    await field.pressSequentially("Review the parser.");
    assert.equal(await sendButton.innerText(), "Start a new agent");
    await sendButton.click();
    const receipt = page.locator(".recorded button[data-agent=Kit]");
    await receipt.waitFor();
    assert.equal(new URL(page.url()).pathname, "/floor", "starting an agent stays on the floor");
    await until(
      () => host.entries("Kit").some(({ entry }) => JSON.stringify(entry).includes("Review the parser.")),
      "the new agent's first message",
    );
    await settled(host);
    await receipt.click();
    await page.waitForURL((url) => url.pathname.endsWith("/Kit"));
    assert.equal(host.state().trajectories.find((t) => t.name === "Kit")?.started_by, null, "the human started it");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a draft from a view opened beside an agent's record lands in that record's composer when the agent is on the view's task", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const view = join(dir, "instruments", "board.html");
  const words = "Mira, what is left?";
  const host = await startHost(
    stateDir,
    work,
    scriptedProvider({ Mira: [call("task_join", { task: 1 }), say("Joined.")] }).faux,
  );
  await host.call(null, "task_create", { title: "Triage", path: dir });
  mkdirSync(join(dir, "instruments"));
  writeFileSync(
    view,
    `<button id=ask disabled>Draft</button><script>ask.onclick = () => parent.postMessage({ type: "apple-pi:draft", text: ${JSON.stringify(words)} }, "*"); applePi.state().then(() => ask.disabled = false);</script>`,
  );
  await host.call(null, "send", { to: ["Mira"], message: "Join task 1." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    await page.goto(`${new URL(server.url).origin}/agent/Mira?panel=view:${view}`);
    // The panel loads independently of the record and its task-aware composer.
    await page.locator(".record-view", { hasText: "Joined." }).waitFor();
    await page.locator("form.composer textarea").waitFor();
    await activateDraft(page, ".panel iframe");
    await page.locator(".composer .drafting", { hasText: "draft from board" }).waitFor();
    assert.equal(await page.locator("form.composer textarea").inputValue(), words);
    await page.locator(`.composer .refs-row button.ref[data-ref="file:${view}@${revision(view)}"]`).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("writing to an agent from the Needs You card or the palette opens its record with the composer focused and its draft kept", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const { faux } = scriptedProvider({
    Mira: [call("elicit", { title: "May I go on?" }), say("Asked.")],
    Sol: [say("Here.")],
  });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "send", { to: ["Mira"], message: "Ask first." });
    await host.call(null, "spawn", { name: "Sol", message: "Be here." });
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    const origin = new URL(server.url).origin;
    const field = page.locator("form.composer textarea");
    const focused = () => page.evaluate(() => document.activeElement?.matches("form.composer textarea"));

    await page.goto(`${origin}/agent/Mira`);
    await field.fill("A draft kept for Mira");
    await page.goto(`${origin}/`);
    await page.locator(".hostbar .needs-tile[data-waiting=true]").waitFor();
    await page.keyboard.press("n");
    await page.locator("dialog.sheet .who [data-agent=Mira]").hover();
    await page.locator(".agent-card:popover-open").getByRole("button", { name: "Write to Mira" }).click();
    await page.waitForURL((url) => url.pathname === "/agent/Mira");
    await until(() => focused(), "the composer focused");
    assert.equal(await page.locator("dialog.sheet[open]").count(), 0, "the sheet closes");
    assert.equal(await field.inputValue(), "A draft kept for Mira");
    await page.locator(".composer .recipient [data-agent=Mira]").waitFor();

    await page.keyboard.press("Meta+k");
    await page.keyboard.type("write to sol");
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname === "/agent/Sol");
    await page.waitForFunction(() => document.activeElement?.matches("form.composer textarea"));
    await page.locator(".composer .recipient [data-agent=Sol]").waitFor();

    await field.pressSequentially("@Mi");
    await page.locator("#mention-list [role=option][data-agent=Mira]").waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a long draft from a view rests folded with its references as chips, Send keeps its size, and Discard takes back only what the draft brought", async () => {
  const stateDir = tempDir("apple-pi-state-");
  // Ensure the path exceeds the three components a chip can display, even under /tmp.
  const work = join(tempDir("apple-pi-work-"), "project", "workspace");
  mkdirSync(work, { recursive: true });
  const dir = join(work, "task");
  const view = join(dir, "instruments", "board.html");
  const notes = join(work, "notes.txt");
  const words = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the brief.`).join("\n");
  writeFileSync(notes, "one\ntwo\nthree\n");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Triage", path: dir });
  mkdirSync(join(dir, "instruments"));
  writeFileSync(
    view,
    `<button id=ask disabled>Draft</button><script>ask.onclick = () => parent.postMessage({ type: "apple-pi:draft", text: ${JSON.stringify(words)} }, "*"); applePi.state().then(() => ask.disabled = false);</script>`,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    await page.goto(`${new URL(server.url).origin}/task/1?instrument=${encodeURIComponent(view)}`);
    const field = page.locator("form.composer textarea");
    const send = page.locator("form.composer button.send");
    const picked = `file:${notes}@${revision(notes)}#L2-L3`;
    await field.focus();
    await page.evaluate((ref) => {
      const data = new DataTransfer();
      data.setData("text", ref);
      document.activeElement!.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, picked);
    const pickedChip = page.locator(`.composer .refs-row button.ref[data-ref="${picked}"]`);
    await pickedChip.waitFor();
    const before = await send.boundingBox();
    assert.equal(await send.innerText(), "Record");
    assert.doesNotMatch((await send.getAttribute("class"))!, /primary/, "a record that reaches no one is quiet");

    await activateDraft(page, ".instrument iframe");
    await page.locator(".composer .drafting", { hasText: "draft from board" }).waitFor();
    assert.equal(await field.inputValue(), words, "the draft's text is what is sent");
    const viewChip = page.locator(`.composer .refs-row button.ref[data-ref="file:${view}@${revision(view)}"]`);
    await viewChip.waitFor();
    const after = await send.boundingBox();
    assert.deepEqual([after!.width, after!.height], [before!.width, before!.height], "Send keeps its size");
    const composer = (await page.locator("form.composer").boundingBox())!;
    const frame = (await page.locator(".instrument iframe").boundingBox())!;
    assert.ok(
      composer.y - Math.max(frame.y, 0) > composer.height,
      "more of the view shows above the composer than the composer takes",
    );

    for (const chip of [pickedChip, viewChip]) {
      const label = await chip.innerText();
      assert.ok(!label.includes("sha256") && !label.includes(work), `the chip reads as what it points to: ${label}`);
    }
    await pickedChip.focus();
    assert.equal(
      await page.locator(".ref-preview:popover-open .ref-target").innerText(),
      picked,
      "the chip's detail has the exact reference",
    );

    await page.locator(".composer .drafting").getByRole("button", { name: "Discard" }).click();
    assert.equal(await field.inputValue(), "");
    await viewChip.waitFor({ state: "detached" });
    assert.equal(await pickedChip.count(), 1, "a reference the human picked stays");
    await page.locator(".presentation-undo").getByRole("button", { name: "Undo", exact: true }).click();
    assert.equal(await field.inputValue(), words);
    await viewChip.waitFor();
    await page.locator(".composer .drafting").getByRole("button", { name: "Discard" }).click();
    await viewChip.waitFor({ state: "detached" });

    await field.focus();
    await page.evaluate((link) => {
      const data = new DataTransfer();
      data.setData("text", link);
      document.activeElement!.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, page.url());
    await page.locator(`.composer .refs-row button.ref[data-ref="file:${view}"]`).waitFor();
    assert.equal(await field.inputValue(), "", "a pasted link to a view becomes a chip");

    await activateDraft(page, ".instrument iframe");
    await page.locator(".composer .drafting").getByRole("button", { name: "Edit" }).click();
    assert.equal(
      await field.evaluate((el) => el.matches(":focus:not(.folded)")),
      true,
      "Edit unfolds the draft into the field",
    );
    assert.ok((await page.locator("form.composer").boundingBox())!.height > composer.height);
    await field.fill("My note.");
    await activateDraft(page, ".instrument iframe");
    await page.locator(".composer .drafting").getByRole("button", { name: "Append" }).click();
    assert.equal(await field.inputValue(), `My note.\n\n${words}`);
    await viewChip.waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("prompt slash and palette choices insert literal editable text without sending or changing draft addressing and references", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, ".pi", "prompts");
  mkdirSync(dir, { recursive: true });
  const body = "Read $ARGUMENTS literally.\n@Mira remains text.";
  writeFileSync(join(dir, "fixture-prompt.md"), `---\ndescription: Unique fixture description\n---\n${body}`);
  const statePrompts = join(stateDir, "prompts");
  mkdirSync(statePrompts, { recursive: true });
  writeFileSync(join(statePrompts, "fixture-prompt.md"), `---\ndescription: State fixture description\n---\n${body}`);
  const host = await startHost(
    stateDir,
    work,
    scriptedProvider({ Mira: [say("Here.")], Sol: [say("Here too.")] }).faux,
  );
  await host.call(null, "spawn", { name: "Sol", message: "" });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    await page.goto(`${new URL(server.url).origin}/agent/Mira`);
    const field = page.locator("form.composer textarea");
    await mention(page, "@Sol", "Sol");
    await field.evaluate((area) => {
      const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: new DataTransfer() });
      event.clipboardData!.setData("text", "message:17");
      area.dispatchEvent(event);
    });
    await page.locator('.composer .refs-row [data-ref="message:17"]').waitFor();
    const before = rows(stateDir, "SELECT body FROM messages");
    await field.pressSequentially("/fixture-p");
    const option = page.locator('#mention-list [role="option"][aria-selected="true"]', { hasText: "/fixture-prompt" });
    await option.waitFor();
    assert.match(await option.innerText(), /Unique fixture description/);
    const stateOption = page.locator('#mention-list [role="option"]', { hasText: "State fixture description" });
    assert.match(await stateOption.innerText(), /state/);
    await field.press("Enter");
    await until(async () => (await field.inputValue()) === `@Sol ${body}`, "literal prompt inserted");
    assert.equal(await page.locator(".composer button.send").innerText(), "Send to Mira + Sol");
    await page.locator('.composer .refs-row [data-ref="message:17"]').waitFor();
    assert.deepEqual(rows(stateDir, "SELECT body FROM messages"), before);

    await field.pressSequentially(" More: ");
    await page.click(".hostbar .do-anything");
    await page.fill("dialog.palette input", "fixture-prompt");
    const stateLine = page.locator('dialog.palette [data-line="prompt:state:fixture-prompt.md"]');
    assert.match(await stateLine.innerText(), /state · insert in draft/);
    await stateLine.click();
    await until(async () => (await field.inputValue()) === `@Sol ${body} More: ${body}`, "palette inserted at caret");
    assert.deepEqual(rows(stateDir, "SELECT body FROM messages"), before);
    assert.equal(await page.locator(".composer button.send").innerText(), "Send to Mira + Sol");
    await page.locator('.composer .refs-row [data-ref="message:17"]').waitFor();

    await field.fill("@Sol replace this please");
    await field.evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(5, 17));
    await page.getByRole("button", { name: "Open spellbook" }).click();
    const filter = page.getByRole("searchbox", { name: "Find a spell" });
    await filter.fill("Unique fixture description");
    await page.locator(".prompt-library button", { hasText: "Unique fixture description" }).waitFor();
    assert.equal(await field.inputValue(), "@Sol replace this please");
    await filter.press("Enter");
    await until(
      async () => (await field.inputValue()) === `@Sol ${body} please`,
      "library replaces just the selection",
    );
    assert.deepEqual(rows(stateDir, "SELECT body FROM messages"), before);
    await field.fill("@Sol /tmp/local/file");
    assert.equal(await page.locator("#mention-list:popover-open").count(), 0);
    assert.equal(await field.inputValue(), "@Sol /tmp/local/file");
    await field.pressSequentially(" /unknown-fixture-command");
    await field.press("Shift+Enter");
    assert.equal(await field.inputValue(), "@Sol /tmp/local/file /unknown-fixture-command\n");
    assert.deepEqual(rows(stateDir, "SELECT body FROM messages"), before);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the spellbook changes names, not bodies, and every alias still works in slash and palette search", async () => {
  const state = tempDir("spellbook-state-");
  const work = tempDir("spellbook-work-");
  const dir = join(work, ".pi", "prompts");
  mkdirSync(dir, { recursive: true });
  const custom = "Custom review of $ARGUMENTS";
  writeFileSync(join(dir, "review.md"), custom);
  writeFileSync(join(dir, "fresh--eyes.md"), "Literal workspace name");
  const body = getPrompt(work, "core:second-opinion.md", state)!.text;
  const host = await startHost(state, work, scriptedProvider({ Mira: [] }).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launchAt("/agent/Mira"));
  const field = page.locator("form.composer textarea");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  const languages = page.getByRole("radiogroup", { name: "Spellbook language" });
  const open = page.getByRole("button", { name: "Open spellbook" });
  const filter = page.getByRole("searchbox", { name: "Find a spell" });
  const book = page.locator(".prompt-library");
  const before = rows(state, "SELECT body FROM messages");
  const aliases = { Verbs: "consult", Conversation: "fresh-eyes", Concepts: "independent-judgment", Magic: "summon" };
  await field.fill("Keep this draft");
  for (const [name, alias] of Object.entries(aliases)) {
    await settings.click();
    const option = languages.getByRole("radio", { name, exact: true });
    if (name === "Verbs") assert.ok(await option.isChecked());
    else await option.check();
    await page.keyboard.press("Escape");
    await open.click();
    await filter.fill("second-opinion");
    await book.getByRole("heading", { level: 3 }).first().waitFor();
    await book.getByText(`/${alias}`, { exact: true }).waitFor();
    await book.getByRole("button", { name: `Preview /${alias}`, exact: true }).click();
    await book.getByText(body, { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await field.inputValue(), "Keep this draft");
  }
  await page.reload();
  await field.fill("");
  await open.click();
  await filter.fill("fresh eyes");
  await book.getByText("/summon", { exact: true }).waitFor();
  await filter.fill("");
  await book.getByRole("combobox", { name: "Browse by situation" }).selectOption({ label: "Custom spells" });
  assert.equal(await book.getByText("/summon", { exact: true }).count(), 0);
  await book.locator("button", { hasText: custom }).getByText("/review", { exact: true }).click();
  await until(async () => (await field.inputValue()) === custom, "unchanged custom prompt");

  await field.fill("");
  await mention(page, "/fresh--eyes", "workspace");
  await until(async () => (await field.inputValue()) === "Literal workspace name", "literal before fuzzy alias");

  // A workspace /review must not take over the core shortcut when the display name changes.
  await field.fill("");
  await mention(page, "/review", "core");
  const review = getPrompt(work, "core:review.md", state)!.text;
  await until(async () => (await field.inputValue()) === review, "legacy shortcut despite custom name collision");

  for (const alias of [...Object.values(aliases), "second-opinion"]) {
    await field.fill("");
    await mention(page, `/${alias}`, "/summon");
    await until(async () => (await field.inputValue()) === body, `slash /${alias}`);
    await field.fill("");
    await page.click(".hostbar .do-anything");
    await page.fill("dialog.palette input", alias);
    const line = page.locator('dialog.palette [data-line="prompt:core:second-opinion.md"]');
    assert.match(await line.innerText(), /\/summon/);
    await line.click();
    await until(async () => (await field.inputValue()) === body, `palette ${alias}`);
  }
  assert.deepEqual(rows(state, "SELECT body FROM messages"), before);
});

test("parked words and large pastes stay drafts until a human explicitly sends", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const host = await startHost(stateDir, work, scriptedProvider({ Mira: [say("Received.")], Sol: [] }).faux);
  await host.call(null, "spawn", { name: "Sol", message: "" });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    const origin = new URL(server.url).origin;
    const field = page.locator("form.composer textarea");
    await page.goto(`${origin}/agent/Mira`);
    await field.fill("Please read this.");
    const pasted = "a long record\n".repeat(1000);
    await field.evaluate((area, text) => {
      const input = area as HTMLTextAreaElement;
      input.setSelectionRange(input.value.length, input.value.length);
      const data = new DataTransfer();
      data.setData("text/plain", text);
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, pasted);
    assert.equal(await field.inputValue(), `Please read this.${pasted}`);
    await page.getByRole("button", { name: "Attach as text file" }).click();
    await page.locator(".composer-attachment", { hasText: "pasted-text.txt" }).waitFor();
    await page.waitForFunction(
      () => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.value === "Please read this.",
    );
    await field.press("Control+s");
    assert.equal(await field.inputValue(), "");
    await page.goto(`${origin}/agent/Sol`);
    await page.getByRole("button", { name: "Prompt stash" }).click();
    await page.getByRole("button", { name: "Restore as addressed" }).click();
    assert.equal(await field.inputValue(), "Please read this.");
    assert.equal(await page.locator(".composer button.send").innerText(), "Send to Mira");
    await page.locator(".composer-attachment", { hasText: "pasted-text.txt" }).waitFor();
    assert.equal(rows(stateDir, "SELECT count(*) FROM messages WHERE body = 'Please read this.'")[0]?.[0], 0);
    await page.locator(".composer button.send").click();
    await until(
      () => host.entries("Mira").some(({ entry }) => JSON.stringify(entry).includes("Please read this.")),
      "sent restored prompt to Mira",
    );
    assert.ok(!host.entries("Sol").some(({ entry }) => JSON.stringify(entry).includes("Please read this.")));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("explicit multi-model start and continue creates independent agents and retains an empty next draft", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const host = await startHost(
    stateDir,
    work,
    scriptedProvider(
      { Mira: [], Pair: [say("A")], Sol: [say("B")], Kit: [say("B")] },
      { models: [{ id: "a" }, { id: "b" }] },
    ).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    const field = page.locator("form.composer textarea");
    await mention(page, "@new", "A new agent");
    await field.fill("Compare approaches.");
    await page.getByRole("button", { name: "Name, model and effort of the new agent" }).click();
    await page.locator("#new-agent input[name=name]").fill("Pair");
    await page.locator("#new-agent input[name=model]").fill("faux/a");
    await page.getByRole("button", { name: "+ Model", exact: true }).click();
    await page.getByLabel("Additional model 1").fill("faux/b");
    await field.click();
    assert.equal(host.state().trajectories.length, 1);
    assert.equal(await page.locator(".composer button.send").innerText(), "Start 2 agents");
    await page.getByRole("button", { name: "Start and continue" }).click();
    await until(() => host.state().trajectories.length === 3, "two accepted launches");
    await page.locator(".recorded", { hasText: "started" }).waitFor();
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.value === "");
    await settled(host); // Launch acceptance precedes the first recorded input.
    const pair = host.state().trajectories.filter((t) => t.name !== "Mira");
    assert.deepEqual(
      pair.map((t) => t.model ?? "").sort((a, b) => a.localeCompare(b)),
      ["faux/a", "faux/b"],
    );
    for (const t of pair)
      assert.ok(host.entries(t.name).some(({ entry }) => JSON.stringify(entry).includes("Compare approaches.")));
    assert.equal(await field.getAttribute("placeholder"), "First message");
    assert.equal(new URL(page.url()).pathname, "/");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("send and next opens an unread agent and keeps the destination's existing draft", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const host = await startHost(
    stateDir,
    work,
    scriptedProvider({ Mira: [say("Received.")], Sol: [say("Unread result.")] }).faux,
  );
  await host.call(null, "spawn", { name: "Sol", message: "Work." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    const origin = new URL(server.url).origin;
    await page.goto(`${origin}/agent/Mira`);
    await page.locator(".hostbar").waitFor();
    const field = page.locator("form.composer textarea");
    await field.fill("Follow up.");
    await page.evaluate(() =>
      sessionStorage.setItem("apple-pi-draft:agent:Sol", JSON.stringify({ text: "Existing draft" })),
    );
    await page.getByRole("button", { name: "Send and next" }).waitFor();
    await field.press("Control+Enter");
    await page.waitForURL((url) => url.pathname === "/agent/Sol");
    assert.equal(await field.inputValue(), "Existing draft");
    await until(
      () => host.entries("Mira").some(({ entry }) => JSON.stringify(entry).includes("Follow up.")),
      "message to Mira",
    );
    assert.ok(!host.entries("Sol").some(({ entry }) => JSON.stringify(entry).includes("Existing draft")));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("two tabs and a switched agent use the originating project for prompts and file mentions", async () => {
  const roots = { Mira: tempDir("prompt-alpha-"), Sol: tempDir("prompt-beta-") };
  for (const [name, root] of Object.entries(roots)) {
    mkdirSync(join(root, ".pi", "prompts"), { recursive: true });
    writeFileSync(join(root, ".pi", "prompts", "shared-marker.md"), `marker-${name}`);
    writeFileSync(join(root, "shared-evidence.txt"), `evidence-${name}`);
  }
  const { faux, requests } = scriptedProvider({ Mira: [say("ok")], Sol: [say("ok")] });
  const host = await startHost(tempDir("prompt-state-"), roots.Mira, faux);
  await host.call(null, "spawn", { name: "Sol", message: "", cwd: roots.Sol });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  async function compose(name: keyof typeof roots) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const link = new URL(server.launch());
    link.pathname = `/agent/${name}`;
    await page.goto(link.href);
    const field = page.locator("form.composer textarea");
    await mention(page, "/shared-mark", `marker-${name}`);
    await until(async () => (await field.inputValue()) === `marker-${name}`, "project prompt expanded");
    await mention(page, " @shared-evidence", "shared-evidence.txt");
    const path = join(roots[name], "shared-evidence.txt");
    const ref = `file:${path}@${revision(path)}`;
    await page.locator(".composer .refs-row [data-ref]").waitFor();
    assert.equal(await page.locator(".composer .refs-row [data-ref]").getAttribute("data-ref"), ref);
    return { page, ref };
  }
  try {
    const [a, b] = await Promise.all([compose("Mira"), compose("Sol")]);
    await Promise.all([a, b].map(({ page }) => page.locator("form.composer button.send").click()));
    await until(() => Boolean(requests.Mira?.length && requests.Sol?.length), "both provider requests");
    for (const [name, ref, other] of [
      ["Mira", a.ref, "Sol"],
      ["Sol", b.ref, "Mira"],
    ] as const) {
      const input = JSON.stringify(requests[name]);
      assert.ok(input.includes(`marker-${name}`));
      assert.ok(input.includes(ref));
      assert.ok(!input.includes(`marker-${other}`));
    }
    const pending = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    await a.page.route(
      "**/api/prompts/*",
      async (route) => {
        const response = await route.fetch();
        requested.resolve();
        await pending.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await mention(a.page, "/shared-mark", "marker-Mira");
    await requested.promise;
    await a.page.locator('button.trajectory[data-agent="Sol"]').first().click();
    await a.page.waitForURL("**/agent/Sol*");
    pending.resolve();
    await a.page.click(".hostbar .do-anything");
    await a.page.fill("dialog.palette input", "shared-marker");
    const line = a.page.locator('dialog.palette [data-line="prompt:workspace:shared-marker.md"]');
    assert.match(await line.innerText(), /marker-Sol/);
    await line.click();
    await until(
      async () => (await a.page.locator("form.composer textarea").inputValue()) === "marker-Sol",
      "switched palette",
    );
    const field = a.page.locator("form.composer textarea");
    await field.fill("");
    await mention(a.page, "@new", "A new agent");
    await a.page.locator("button.agent-directory").click();
    await a.page.getByLabel("Directory on this host").fill(roots.Mira);
    await a.page.getByRole("button", { name: "Use directory" }).click();
    await a.page.getByRole("button", { name: "Open spellbook" }).click();
    await a.page.locator(".prompt-library button", { hasText: "marker-Mira" }).click();
    await until(async () => (await field.inputValue()) === "marker-Mira", "new agent directory overrides view");
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});
