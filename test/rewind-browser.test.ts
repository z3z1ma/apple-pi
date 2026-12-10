import assert from "node:assert/strict";
import { test } from "node:test";
import { call, launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

test("the conversation offers a confirmed in-place rewind, preserves the record, and reports refusal", async () => {
  const { faux } = scriptedProvider({
    Mira: [
      say("First answer."),
      call("bash", { command: "echo later" }),
      say("Later answer."),
      say("Answer after rewind."),
    ],
  });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  await send(host, "Mira", "First question.");
  await settled(host);
  await send(host, "Mira", "Later question.");
  await settled(host);
  const target = host.entries("Mira").find(({ entry }) => JSON.stringify(entry).includes("First answer."))!;
  const later = host.entries("Mira").find(({ entry }) => JSON.stringify(entry).includes("Later answer."))!;
  const trajectory = host.store.trajectory("Mira")!.id;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const log = page.locator(".log");
  const first = log.locator(`article[data-entry="${target.entry.id}"]`);
  const oldTail = log.locator(`article[data-entry="${later.entry.id}"]`);
  const menu = page.locator("#entry-menu");
  const rewind = menu.getByRole("menuitem", { name: "Rewind to here" });
  const dialog = page.locator("dialog.confirm");
  const openRewind = async () => {
    await first.hover();
    await first.getByRole("button", { name: "More actions" }).click();
    await rewind.click();
    await dialog.getByText(`Rewind Mira to #${target.seq}?`).waitFor();
  };

  let posts = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/rewind")) posts++;
  });
  await openRewind();
  assert.match(await dialog.innerText(), /active run.*interrupted/);
  assert.match(await dialog.innerText(), /not rolled back/);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(posts, 0);

  // A refused write is surfaced in the existing workspace alert and leaves the history unchanged.
  await page.route("**/api/rewind", async (route) => {
    assert.deepEqual(route.request().postDataJSON(), { trajectory, entry: target.entry.id });
    await route.fulfill({ status: 409, json: { error: "Rewind refused for test." } });
  });
  await openRewind();
  await dialog.getByRole("button", { name: "Rewind", exact: true }).click();
  await page.getByRole("alert").getByText("Rewind refused for test.").waitFor();
  assert.equal(await oldTail.getAttribute("data-discarded"), null);
  await page.unroute("**/api/rewind");
  await page.getByRole("button", { name: "Dismiss" }).click();

  await openRewind();
  const response = page.waitForResponse((response) => response.url().endsWith("/api/rewind"));
  await dialog.getByRole("button", { name: "Rewind", exact: true }).click();
  assert.ok((await response).ok());
  await oldTail.locator(".mg", { hasText: `History after rewind point #${target.seq}` }).waitFor();
  await log.getByText("Answer after rewind.", { exact: true }).waitFor();
  await first.locator(".mg", { hasText: "Rewind point" }).waitFor();
  await log.locator(".edit-fact", { hasText: `Context rewound to #${target.seq}` }).waitFor();
  assert.equal(await first.getAttribute("data-discarded"), null);
  assert.equal(posts, 2);

  // Tool-call items don't offer an ambiguous cut through the call/result group.
  await page.getByRole("combobox", { name: "Record detail" }).selectOption("full");
  const tool = log
    .locator("article.entry")
    .filter({ has: page.locator('.tool-line[data-tool="bash"]') })
    .first();
  if (!(await tool.isVisible())) await log.locator("button.turn-fold").last().click();
  await tool.hover();
  await tool.getByRole("button", { name: "More actions" }).click();
  await menu.waitFor();
  assert.equal(await rewind.count(), 0);
});
