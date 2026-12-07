import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, rows, say, scriptedProvider, settled, startHost, tempDir, until } from "./harness.ts";

const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;

async function mention(page: Page, typed: string, option: string) {
  await page.locator("form.composer textarea").pressSequentially(typed);
  await page.locator('#mention-list [role="option"][aria-selected="true"]', { hasText: option }).waitFor();
  await page.keyboard.press("Enter");
}

test("the composer addresses agents with @, keeps drafts per addressee, recalls, carries picked files and starts a new agent with its first message", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(join(work, "notes.txt"), "the parser drops the last token\n");
  const { faux } = scriptedProvider({ Mira: [say("Seen."), say("Read it.")], Sol: [say("Seen too.")], Kit: [say("Reviewing.")] });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "start", { name: "Sol", message: "" });
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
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
    await mention(page, "@So", "Sol");
    await page.locator(".composer .recipient", { hasText: "Sol" }).waitFor();
    assert.equal(await field.inputValue(), "Look. @Sol ");
    assert.equal(await sendButton.innerText(), "Send to Mira + Sol");
    await sendButton.click();
    const recorded = await page.locator(".recorded").innerText();
    assert.match(recorded, /wakes Mira now/);
    assert.match(recorded, /wakes Sol now/);
    for (const name of ["Mira", "Sol"]) await until(() => host.entries(name).some(({ entry }) => JSON.stringify(entry).includes("Look. @Sol")), `the message in ${name}'s record`);
    await settled(host);

    assert.equal(await field.inputValue(), "");
    await field.press("ArrowUp");
    assert.equal(await field.inputValue(), "Look. @Sol ", "up in an empty field recalls the last message to this addressee");
    await field.press("Escape");
    assert.equal(await field.inputValue(), "");

    await field.fill("Half a thought");
    await page.goto(`${origin}/`);
    await page.locator(".hostbar").waitFor();
    assert.equal(await field.inputValue(), "", "the floor has its own draft");
    await page.goto(`${origin}/agent/Mira`);
    await page.locator(".hostbar").waitFor();
    assert.equal(await field.inputValue(), "Half a thought", "the draft returns with its addressee");

    await field.fill("See ");
    await mention(page, "@not", "notes.txt");
    const reference = `file:${work}/notes.txt@${revision(join(work, "notes.txt"))}`;
    await page.locator(`.composer .refs-row button.ref[data-ref="${reference}"]`).waitFor();
    await sendButton.click();
    await until(() => bodies().includes(`See\n\nReferences:\n- ${reference}`), "the message with the exact file reference");
    await settled(host);
    await page.reload();
    await page.locator(".hostbar").waitFor();
    assert.equal(await field.inputValue(), "", "a sent draft is gone");

    await page.goto(`${origin}/`);
    await page.locator(".hostbar").waitFor();
    assert.equal(await field.getAttribute("placeholder"), "Write to @…");
    assert.ok(await sendButton.isDisabled(), "nobody is addressed on the floor");
    await field.pressSequentially("@");
    await page.locator('#mention-list [role="option"]').first().filter({ hasText: "Mira" }).waitFor();
    await field.press("Escape");
    await field.fill("");
    await mention(page, "@new", "A new agent");
    await page.locator(".composer .fresh").waitFor();
    await field.pressSequentially("Review the parser.");
    assert.equal(await sendButton.innerText(), "Start a new agent");
    await sendButton.click();
    await page.waitForURL((url) => url.pathname.endsWith("/Kit"));
    await until(() => host.entries("Kit").some(({ entry }) => JSON.stringify(entry).includes("Review the parser.")), "the new agent's first message");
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
  const host = await startHost(stateDir, work, scriptedProvider({ Mira: [call("work_on", { task: 1 }), say("Joined.")] }).faux);
  await host.call(null, "create_task", { goal: "Triage", path: dir });
  mkdirSync(join(dir, "instruments"));
  writeFileSync(view, `<button id=ask>Draft</button><script>ask.onclick = () => parent.postMessage({ type: "apple-pi:draft", text: ${JSON.stringify(words)} }, "*");</script>`);
  await host.call(null, "send", { to: ["Mira"], message: "Join task 1." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    await page.goto(`${new URL(server.url).origin}/agent/Mira?panel=view:${view}`);
    await page.frameLocator(".panel iframe").locator("#ask").click();
    await page.locator(".composer .drafting", { hasText: "draft from agent-made board.html" }).waitFor();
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
  const { faux } = scriptedProvider({ Mira: [call("send", { request: "human", message: "May I go on?" }), say("Asked.")], Sol: [say("Here.")] });
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await host.call(null, "send", { to: ["Mira"], message: "Ask first." });
    await host.call(null, "start", { name: "Sol", message: "Be here." });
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
