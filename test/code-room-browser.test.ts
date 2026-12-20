import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { say, send, settled, until } from "./harness.ts";
import { network, other } from "./network-fixture.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Code sessions" });
const editor = (page: Page) => page.locator(".code-room-editor .cm-content");
const liveLine = (page: Page, text: string) => editor(page).getByText(text, { exact: true }).waitFor();

async function openFiles(page: Page, paths: string[]) {
  await page.setViewportSize({ width: 1640, height: 950 });
  await page.getByRole("region", { name: "Go to" }).getByRole("button", { name: "Codebase", exact: true }).click();
  for (const path of paths) {
    await page.locator(`.codebase-tree [data-type=item][data-item-path="${path}"]`).dblclick();
    await page.locator('.codebase-editor [data-line="1"]').waitFor();
  }
}

async function append(page: Page, suffix: string) {
  await editor(page).locator(".cm-line").first().click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(suffix);
}

async function invite(page: Page, verb: string) {
  await dialog(page).getByLabel("Peer to invite").selectOption(other.id);
  await button(page, verb).click();
}

test("two owners edit shared files, follow across tabs and revoke an invited machine’s agent", async (t) => {
  const { page, local, join: connect } = await network(t);
  const visitor = await connect(other, { Mira: [say("Ready")] });
  await send(visitor.host, "Mira", "Stand by");
  await settled(visitor.host);
  const guest = await visitor.open();
  const disk = join(local.host.cwd, "note.txt");
  const privateFile = join(visitor.host.cwd, "note.txt");
  const extra = join(local.host.cwd, "other.txt");
  writeFileSync(disk, "start");
  writeFileSync(extra, "first\nsecond");
  writeFileSync(privateFile, "unrelated local file");
  await openFiles(page, ["other.txt", "note.txt"]);
  await openFiles(guest, ["note.txt"]);
  await button(page, "Sessions").click();
  await invite(page, "Start and invite");
  await liveLine(page, "start");
  await button(guest, "Sessions").click();
  await button(guest, "Join").waitFor();
  assert.equal(await editor(guest).count(), 0);
  assert.ok(!(await dialog(guest).innerText()).includes(local.host.cwd));
  await button(guest, "Join").click();
  await liveLine(guest, "start");
  assert.equal(await button(guest, "Save to disk").count(), 0);
  await append(page, " by Alex");
  await liveLine(guest, "start by Alex");
  await guest.locator(".room-peer-caret").getByText("alex").waitFor();
  await append(guest, " and Sam");
  const shared = "start by Alex and Sam";
  await liveLine(page, shared);
  assert.equal(readFileSync(disk, "utf8"), "start");
  await button(page, "Compare with saved").click();
  await page.locator(".code-room-editor .cm-changedText").first().waitFor();
  await button(page, "Hide changes").click();
  await button(page, "Save to disk").click();
  await until(() => readFileSync(disk, "utf8") === shared, "explicit host save");
  assert.equal(readFileSync(privateFile, "utf8"), "unrelated local file");

  await concurrentEdits(page, guest, shared);
  const agent = (params: object) => visitor.host.call("Mira", "code_room", params);
  await button(guest, "Sessions").click();
  await dialog(guest).getByLabel("Local agent").selectOption({ label: "Mira" });
  await button(guest, "Grant access").click();
  await button(guest, "Remove access").waitFor();
  await dialog(guest).getByRole("button", { name: "Close" }).click();
  const grant = JSON.parse((await agent({})).text).rooms[0].grant as string;
  assert.equal(JSON.parse((await agent({ grant })).text).content, `1${shared}2`);
  await button(page, "Sessions").click();
  await dialog(page).getByLabel("Saved file").selectOption("other.txt");
  await button(page, "Add file").click();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await guest.locator('.code-room-files button[title="other.txt"]').click();
  await liveLine(guest, "second");
  await editor(guest).getByText("second").click();
  await button(page, "Follow sam · other.txt:2").click();
  await liveLine(page, "second");
  await agent({ grant, path: "other.txt", edit: { revision: 0, find: "second", replace: "by Mira" } });
  await liveLine(page, "by Mira");
  await liveLine(guest, "by Mira");
  assert.equal(readFileSync(extra, "utf8"), "first\nsecond");

  await button(page, "Sessions").click();
  await button(page, "Revoke invite").click();
  await button(page, "Invite").waitFor();
  await guest.getByText(/Session unavailable or edit could not merge/).waitFor();
  await assert.rejects(agent({ grant }), /expired|unavailable|grant/i);
  await invite(page, "Invite");
  await button(page, "Revoke invite").waitFor();
  await assert.rejects(
    agent({ grant }),
    /expired|unavailable|grant/i,
    "a fresh invitation must not reactivate an old agent grant",
  );
  await button(guest, "Leave session").click();
  await guest.locator('.codebase-editor [data-line="1"]', { hasText: "unrelated local file" }).waitFor();
  await button(page, "End session").click();
  await button(page, "End for everyone").click();
  await editor(page).waitFor({ state: "detached" });
  assert.equal(readFileSync(extra, "utf8"), "first\nsecond");
});

async function concurrentEdits(page: Page, guest: Page, shared: string) {
  // Hold one outbound edit until the other author has changed the same revision.
  let resume!: () => void;
  const held = new Promise<void>((r) => {
    resume = r;
  });
  let waiting = false;
  const endpoint = "**/api/network/code-room";
  await guest.route(endpoint, async (route) => {
    if (route.request().postDataJSON()?.update?.change) {
      waiting = true;
      await held;
    }
    await route.continue();
  });
  try {
    await append(guest, "2");
    await until(() => waiting, "guest has issued a concurrent edit");
    await editor(page).locator(".cm-line").first().click();
    await page.keyboard.press("Home");
    await page.keyboard.insertText("1");
    await liveLine(page, "1" + shared);
    await page.getByText(/Shared draft · not saved/).waitFor();
  } finally {
    resume();
  }
  await liveLine(guest, "1" + shared + "2");
  await liveLine(page, "1" + shared + "2");
  await guest.unroute(endpoint);
  await guest.keyboard.press("Shift+ArrowLeft");
  await page.locator(".room-peer-range").first().waitFor();
}
