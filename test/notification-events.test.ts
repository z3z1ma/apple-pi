import assert from "node:assert/strict";
import { test } from "node:test";
import type { AttentionEvent, HostState } from "../src/browser-contract.ts";
import { trackAttention } from "../src/ui/notification-events.ts";
import {
  call,
  say,
  scriptedProvider,
  send,
  settled,
  startHost,
  tempDir,
  type Step,
  rows,
  serve,
  launchBrowser,
} from "./harness.ts";

test("sound event cursor ignores initial history, duplicates and restarted host history", () => {
  const heard: number[] = [];
  const track = trackAttention((event) => heard.push(event.id));
  const update = (host: string, ...ids: number[]) =>
    track({
      host: { id: host } as HostState["host"],
      attention: ids.map((id): AttentionEvent => ({ id, agent: "A", kind: "reply" })),
    });
  update("host", 1, 2);
  update("host", 1, 2, 3, 4);
  update("host", 2, 3, 4);
  update("host", 4, 5);
  update("new", 1);
  update("new", 1, 2);
  assert.deepEqual(heard, [3, 4, 5, 2]);
});

test("message sound events come only from final replies of addressed agents and nonquiet explicit human sends", async () => {
  const scripts: Record<string, Step[]> = {
    Mira: [call("start", { name: "Sol", message: "Work." }), say("Done."), say("Another reply.")],
    Sol: [
      call("send", { to: ["human"], message: "Attention.", id: "once" }),
      call("send", { to: ["human"], message: "Attention.", id: "once" }),
      call("send", { to: ["human"], message: "Quiet.", quiet: true }),
      call("send", { request: "human", message: "Choose?" }),
      call("send", { to: ["Mira"], quiet: true, message: "Ordinary peer message." }),
      say("Undirected final reply."),
    ],
  };
  const { faux } = scriptedProvider(scripts);
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  try {
    assert.deepEqual(host.state().attention, []);
    await send(host, "Mira", "Do it.");
    await settled(host);
    const events = host.state().attention;
    assert.equal(events.length, 3);
    assert.deepEqual(
      events.filter((e) => e.agent === "Sol").map((e) => e.kind),
      ["send", "send"],
    );
    assert.deepEqual(
      events.filter((e) => e.agent === "Mira").map((e) => e.kind),
      ["reply"],
    );
    assert.deepEqual(
      events.map((e) => e.id),
      [1, 2, 3],
    );
    assert.equal(host.state().requests.length, 1);
    const record = rows(stateDir, "SELECT id, body, is_request FROM messages WHERE send_id = 'once'");
    assert.equal(record.length, 1);
    assert.deepEqual(record[0]?.slice(1), ["Attention.", 0]);
    const log = JSON.stringify(host.entries("Sol"));
    assert.match(log, /Accepted message \d+ for the human/);
    assert.match(log, /"to":\["human"\]/);
    await send(host, "Mira", "Again.");
    await settled(host);
    assert.deepEqual(host.state().attention.at(-1), { id: 4, agent: "Mira", kind: "reply" });
  } finally {
    await host.stop();
  }
});

test("a new structured question generates one need sound event without replaying it on resolution", async () => {
  const host = await startHost(
    tempDir("elicit-attention-state-"),
    tempDir("elicit-attention-work-"),
    scriptedProvider({ Mira: [say("Recorded.")] }).faux,
  );
  const result = await host.call("Mira", "elicit", {
    title: "Approve the plan?",
    fields: [{ id: "approve", kind: "boolean", label: "Approve" }],
  });
  const record = result.elicitation as { id: number };
  assert.deepEqual(host.state().attention, [{ id: 1, kind: "need", agent: "Mira" }]);
  await assert.rejects(host.call(null, "elicitation_answer", { id: record.id, answer: { approve: "invalid" } }));
  assert.equal(host.state().attention.length, 1);
  await host.call(null, "elicitation_answer", { id: record.id, answer: { approve: false } });
  await settled(host);
  assert.equal(host.state().attention.filter((event) => event.kind === "need").length, 1);
});

test("the live browser plays new reply sounds, but not history or muted messages", async () => {
  const scripts = { Mira: [say("Old reply."), say("New reply."), say("Muted reply.")] };
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider(scripts).faux);
  await send(host, "Mira", "Before opening the page.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const original = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "createOscillator")!.value as (
      this: AudioContext,
    ) => OscillatorNode;
    AudioContext.prototype.createOscillator = function () {
      document.documentElement.dataset.notes = String(Number(document.documentElement.dataset.notes ?? 0) + 1);
      return original.call(this);
    };
  });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Done" }).click();
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  await page.locator(".log").getByText("Old reply.").waitFor();
  assert.equal(await page.locator("html").getAttribute("data-notes"), null);
  await send(host, "Mira", "After opening the page.");
  await page.waitForFunction(() => Number(document.documentElement.dataset.notes) > 0);
  const notes = await page.locator("html").getAttribute("data-notes");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await settings.getByRole("checkbox").uncheck();
  await settings.getByRole("button", { name: "Done" }).click();
  await page.waitForTimeout(600); // The previous chime has finished; mute, not burst coalescing, must suppress this one.
  await send(host, "Mira", "After muting.");
  await settled(host);
  await page.locator(".log").getByText("Muted reply.").waitFor();
  await page.locator('nav button.trajectory[data-name="Mira"][data-state="idle"]').waitFor();
  assert.equal(await page.locator("html").getAttribute("data-notes"), notes);
});

test("macOS notifications opt in, send only opaque tokens and open the matching fresh need", async () => {
  const host = await startHost(tempDir("notice-state-"), tempDir("notice-work-"), scriptedProvider({ Mira: [] }).faux);
  const ask = (message: string) => host.call("Mira", "send", { request: "human", message });
  await ask("Old question");
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    let permission = "default";
    Object.defineProperty(document, "hasFocus", { value: () => false });
    const bridge = {
      postMessage(command: string) {
        if (command === "request") permission = "granted";
        else if (command !== "status")
          document.documentElement.dataset.notices = (document.documentElement.dataset.notices ?? "") + command;
        return Promise.resolve(permission);
      },
    };
    Object.defineProperty(window, "webkit", { value: { messageHandlers: { applePiNotifications: bridge } } });
  });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Enable notifications" }).click();
  await settings.getByText("Allowed").waitFor();
  await settings.getByRole("button", { name: "Done" }).click();
  await ask("Private new question");
  const token = await page.locator("html[data-notices]").getAttribute("data-notices");
  assert.match(token ?? "", /^[a-f0-9-]{36}$/);
  const click = (detail: string | null) =>
    page.evaluate((detail) => dispatchEvent(new CustomEvent("apple-pi-notification", { detail })), detail);
  await click("stale");
  const sheet = page.getByRole("dialog", { name: "Needs you" });
  assert.equal(await sheet.isVisible(), false);
  await click(token);
  await sheet.getByRole("heading", { name: "Private new question" }).waitFor();
});
