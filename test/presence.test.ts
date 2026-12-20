import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import type { BrowserSession, Person } from "../src/browser-contract.ts";
import { cursorContent } from "../src/ui/presence-cursor.ts";
import { presenceRoom } from "../src/presence.ts";
import { launchBrowser, openTask, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const people: Person[] = [
  { id: "alex", name: "Alex", role: "owner" },
  { id: "sam", name: "Sam", role: "owner" },
  { id: "jo", name: "Jo", role: "member" },
];
const viewer = (index: number): BrowserSession => ({
  person: people[index]!,
  people,
  cwd: "/",
  sessionId: randomUUID(),
});

test("cursor identity rejects another revision, another root, and identical bytes under another path", async () => {
  const saved = await cursorContent("dir-a", "notes.txt", "v1");
  assert.equal(saved, await cursorContent("dir-a", "notes.txt", "v1"));
  assert.notEqual(saved, await cursorContent("dir-a", "notes.txt", "v2"));
  assert.notEqual(saved, await cursorContent("dir-b", "notes.txt", "v1"));
  assert.notEqual(saved, await cursorContent("dir-a", "other.txt", "v1"));
});

test("presence leases are per host, session and tab, not credentials or arbitrary browser state", () => {
  const room = presenceRoom();
  const alex = viewer(0),
    sam = viewer(1),
    jo = viewer(2);
  const publish = {
    tab: randomUUID(),
    sequence: 1,
    sharing: true,
    anchor: { kind: "code", content: "a".repeat(64), line: 7 },
  };
  const read = { ...publish, sharing: false, anchor: null };
  assert.throws(() => room(undefined, read, 0), /Sign in/);
  assert.throws(() => room(alex, { ...publish, person: "sam" }, 0), /Invalid/);
  assert.throws(() => room(alex, { ...publish, anchor: { kind: "task", id: 1, draft: "private" } }, 0), /Invalid/);
  assert.throws(() => room(jo, publish, 0), /owners/);
  assert.deepEqual(room(alex, publish, 0), []);
  assert.deepEqual(presenceRoom()(sam, read, 0), []);
  const peer = room(sam, read, 1)[0]!;
  assert.deepEqual(peer, { person: "alex", name: "Alex", key: peer.key, anchor: publish.anchor });
  assert.equal(room(jo, read, 1)[0]!.anchor, null);
  const other = { ...publish, tab: randomUUID(), anchor: { kind: "agent", id: randomUUID() } };
  assert.deepEqual(room(alex, other, 100), [peer]);
  assert.equal(room(sam, read, 101).length, 2);
  room(alex, { ...read, sequence: 3 }, 102);
  room(alex, { ...publish, sequence: 2 }, 103);
  assert.deepEqual(
    room(sam, read, 104).map((p) => p.anchor),
    [other.anchor],
  );
  assert.deepEqual(room(sam, read, 10100), []);
  room(alex, publish, 10105);
  assert.notEqual(room(sam, read, 10106)[0]!.key, peer.key);
});

async function participants() {
  const cwd = tempDir("presence-work-");
  const roster = join(tempDir("presence-users-"), "people.json");
  writeFileSync(roster, JSON.stringify({ users: people }));
  const { faux, requests } = scriptedProvider({ Mira: [say("Ready.")] });
  const original = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = roster;
  const host = await startHost(tempDir("presence-state-"), cwd, faux).finally(() => {
    if (original === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = original;
  });
  await host.call(null, "task_create", { title: "Shared notes" });
  await send(host, "Mira", "Start");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const open = async (name: string, path: string, width: number) => {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    page.setDefaultTimeout(30000);
    const url = new URL(server.launch(cwd, name));
    await page.goto(new URL(path, url).href + url.hash);
    await page.getByRole("button", { name: "Live collaborators" }).waitFor();
    return page;
  };
  return { open, requests, cwd };
}

async function shareTab(page: Page) {
  const menu = page.getByRole("button", { name: "Live collaborators" });
  await menu.click();
  await page.getByLabel("Share this tab").check();
  await menu.click();
}

test("a member follows an owner between records, exits manually and never receives a draft or wakes an agent", async () => {
  const { open, requests } = await participants();
  const alex = await open("alex", "/agent/Mira", 1550);
  const jo = await open("jo", "/", 1300);
  await alex.getByLabel("Message draft").fill("Not sent");
  await shareTab(alex);
  await jo.getByRole("button", { name: "Live collaborators" }).click();
  await jo.locator(".live-person", { hasText: "Alex" }).getByRole("button", { name: "Follow" }).click();
  await jo.waitForURL(/\/agent\/Mira/);
  assert.equal(await jo.getByLabel("Message draft").inputValue(), "");
  await openTask(alex, "Shared notes");
  await jo.waitForURL(/\/task\/1/);
  await jo.getByRole("link", { name: "Nucleus", exact: true }).first().click();
  await jo.locator(".leave-follow").waitFor({ state: "hidden" });
  assert.match(alex.url(), /\/task\/1/);
  await alex.close();
  await jo.getByRole("button", { name: "Live collaborators" }).click();
  await jo.locator(".live-person").waitFor({ state: "detached" });
  assert.equal(requests.Mira!.length, 1);
});

test("Codebase shows pointer lines only on clean, matching saved content", async () => {
  const { open, cwd, requests } = await participants();
  writeFileSync(join(cwd, "notes.txt"), "First\nSecond\n");
  const file = "/files?file=notes.txt";
  const alex = await open("alex", file, 1510);
  const sam = await open("sam", file, 1140);
  await shareTab(alex);
  const line = '.codebase-editor [data-line="2"]';
  await sam.locator(line).waitFor();
  await alex.locator(line).hover();
  const marker = sam.locator(`${line}[data-peer-cursor="Alex"]`);
  await marker.waitFor();
  await sam.bringToFront();
  await sam.locator(line).click();
  await sam.waitForFunction(
    () => document.hasFocus() && document.activeElement?.shadowRoot?.activeElement?.matches('[contenteditable="true"]'),
  );
  await sam.keyboard.press("ControlOrMeta+a");
  await sam.keyboard.insertText("Changed in a draft");
  await sam.locator(".codebase-dirty").waitFor();
  await marker.waitFor({ state: "detached" });
  await sam.keyboard.press("ControlOrMeta+z");
  await marker.waitFor();
  assert.equal(requests.Mira!.length, 1);
});

test("a Nucleus pointer follows the moving agent, even on a paused stage; follow uses its immutable ID", async () => {
  const { open } = await participants();
  const alex = await open("alex", "/nucleus/Mira", 1550);
  const jo = await open("jo", "/", 1300);
  await jo.getByRole("button", { name: "Pause motion" }).click();
  await jo.locator(".nu-stage canvas").evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    const draw = ctx.fillText.bind(ctx);
    ctx.fillText = (text, x, y, width) => {
      if (text === "◎ Alex") canvas.dataset.focus = text;
      if (text === "Alex") canvas.dataset.pointer = text;
      draw(text, x, y, width);
    };
  });
  await shareTab(alex);
  await jo.locator(".nu-stage canvas[data-focus]").waitFor();
  assert.equal(await jo.locator(".nu-stage canvas[data-pointer]").count(), 0);
  await alex.locator(".nu-stage").hover();
  await jo.locator(".nu-stage canvas[data-pointer]").waitFor();
  await jo.getByRole("button", { name: "Live collaborators" }).click();
  await jo.locator(".live-person", { hasText: "Nucleus · Mira" }).getByRole("button", { name: "Follow" }).click();
  await jo.waitForURL(/\/nucleus\/[a-f0-9-]{36}$/);
});
