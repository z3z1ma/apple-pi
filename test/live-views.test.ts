import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, say, scriptedProvider, send, settled, startHost, tempDir, until, type Step } from "./harness.ts";

test("a lead's control room shows its team live from host facts, opens records and Needs You, and its terminal takes no input", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const dir = join(stateDir, "tasks", "1");
  const room = join(import.meta.dirname, "fixtures", "views", "control-room.json");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("create_task", { goal: "Fix the parser" }),
      call("work_on", { task: 1 }),
      call("bash", { command: `mkdir -p ${dir}/instruments && cp ${room} ${dir}/instruments/` }),
      call("start", { name: "Ada", message: "Join task 1 and settle the newline question." }),
      call("start", { name: "Kit", message: "Join task 1 and keep a shell open." }),
      say("The team is working."),
    ],
    Ada: [call("work_on", { task: 1 }), call("send", { request: "human", message: "Should a file without a final newline parse cleanly?" }), say("Asked.")],
    Kit: [call("work_on", { task: 1 }), call("bash", { terminal: "new", command: "echo kit-screen-$((40 + 2))\n", wait: 0.3 }), say("Shell open.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await send(host, "Mira", "Start the parser team.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(server.launch());
    await page.locator("nav button.task", { hasText: "Fix the parser" }).click();
    await page.locator(".instruments button", { hasText: "control-room.json" }).click();
    const view = page.locator(".authored .canvas");

    // The roster names exactly the agents Mira started, each with the host's word for its state.
    const roster = view.locator(".live-roster");
    await roster.locator(".live-row[data-name=Ada]", { hasText: "waits for you" }).waitFor();
    await roster.locator(".live-row[data-name=Kit]", { hasText: "settled" }).waitFor();
    assert.deepEqual(await roster.locator(".live-row").evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.name)), ["Ada", "Kit"]);
    assert.deepEqual(await view.locator(".live-desk").evaluateAll((desks) => desks.map((d) => (d as HTMLElement).dataset.name)), ["Ada", "Kit"], "one desk per agent the SQL names");

    // When Kit starts working, its state changes in the view without a reload.
    scripts.Kit.push(call("bash", { command: "sleep 2" }), say("Slept."));
    await send(host, "Kit", "Sleep for two seconds.");
    await roster.locator(".live-row[data-name=Kit]", { hasText: "bash" }).waitFor();
    await view.locator(".live-command", { hasText: "sleep 2" }).waitFor();
    await settled(host);
    await roster.locator(".live-row[data-name=Kit]", { hasText: "settled" }).waitFor();

    // The terminal's public screen shows its output; the view has no input in it and typing reaches nothing.
    const screen = view.locator(".live-terminal .live-screen");
    await screen.getByText("kit-screen-42").waitFor();
    assert.equal(await view.locator(".live-terminal").locator("input, textarea, [contenteditable]").count(), 0);
    await screen.click();
    await page.keyboard.type("echo typed-here\n");
    await page.waitForTimeout(500);
    assert.doesNotMatch(await screen.innerText(), /typed-here/);
    assert.equal(host.state().terminals[0].controller, "Kit", "the view took no control");

    // A request to the human opens the Needs You sheet at that request.
    await view.locator('.live-request[data-to="human"]', { hasText: "final newline" }).click();
    await page.locator("dialog.sheet[open]", { hasText: "Should a file without a final newline parse cleanly?" }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator("dialog.sheet[open]").waitFor({ state: "detached" });

    // Pressing an agent opens its record.
    await roster.locator(".live-row[data-name=Ada]").click();
    await until(() => new URL(page.url()).pathname === "/agent/Ada" || undefined, "Ada's record to open");
    await page.locator(".record-view").waitFor();
  } finally {
    await browser.close();
    await server.close();
    await host.stop();
  }
});
