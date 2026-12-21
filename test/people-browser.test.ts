import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { launchBrowser, say, scriptedProvider, serve, settled, startHost, tempDir } from "./harness.ts";

test("named viewers share attributed records and direct notes, not drafts or read state", async () => {
  const home = tempDir("apple-pi-named-ui-");
  const roster = join(home, "people.json");
  writeFileSync(
    roster,
    JSON.stringify({
      users: [
        { id: "alex", name: "Alex", role: "owner" },
        { id: "sam", name: "Sam" },
      ],
    }),
  );
  const before = process.env.APPLE_PI_USERS_FILE;
  const { faux, requests } = scriptedProvider({ Mira: [say("Ready for Sam."), say("Both messages received.")] });
  process.env.APPLE_PI_USERS_FILE = roster;
  const host = await startHost(home, tempDir("apple-pi-named-work-"), faux).finally(() => {
    if (before === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = before;
  });
  const server = await serve(host, 0, () => {});
  const context = await (await launchBrowser()).newContext();
  context.setDefaultTimeout(10000);
  const alex = await context.newPage();
  const sam = await context.newPage();
  const errors: string[] = [];
  for (const page of [alex, sam]) page.on("pageerror", (e) => errors.push(e.message));
  const enter = async (page: typeof alex, id: string) => {
    const url = new URL(server.launch(undefined, id));
    url.pathname = "/agent/Mira";
    await page.goto(url.toString());
    await page.locator(".inbox-button", { hasText: id === "alex" ? "Alex" : "Sam" }).waitFor();
  };
  await enter(alex, "alex");

  await enter(sam, "sam");
  const draft = (page: typeof alex) => page.locator("form.composer textarea");
  await draft(alex).fill("From: Sam\n\nBody text is not a credential.");
  await alex.click("form.composer button.send");
  await sam.locator(".log").getByText("Ready for Sam.").waitFor();
  await draft(sam).fill("My reply.");
  await sam.click("form.composer button.send");
  for (const page of [alex, sam]) {
    await page.locator(".log").getByText("Both messages received.").waitFor();
    for (const label of ["Alex (person:alex)", "Sam (person:sam)"])
      await page.locator(".log .delivery .by", { hasText: label }).first().waitFor();
  }
  await settled(host);
  assert.match(JSON.stringify(requests.Mira?.at(-1)), /From: person:alex.*From: person:sam/);
  await draft(alex).fill("Only Alex should see this.");
  await alex.click(".inbox-button");
  const direct = alex.getByRole("button", { name: "Direct recipient" });
  await direct.click();
  await alex.getByRole("combobox", { name: "Find an agent" }).fill("Mira");
  await alex.getByRole("option", { name: "Mira", exact: true }).click();
  await alex.getByLabel("Direct message").fill("Draft for Mira");
  await direct.click();
  await alex.getByRole("option", { name: "Sam (person:sam)", exact: true }).click();
  assert.equal(await alex.getByLabel("Direct message").inputValue(), "");
  await alex.getByLabel("Direct message").fill("Can you check this?");
  assert.equal(await alex.getByLabel("Request an answer").count(), 0);
  await alex.locator("#inbox button.primary").click();
  await sam.click(".inbox-button");
  await sam.locator("#inbox article", { hasText: "Can you check this?" }).waitFor();
  for (const page of [alex, sam]) await page.locator(".needs-tile[data-waiting=false]").waitFor();
  await sam.getByRole("button", { name: "Direct recipient" }).click();
  await sam.getByRole("option", { name: "Alex (person:alex)", exact: true }).click();
  await sam.getByLabel("Direct message").fill("Checked by Sam.");
  await sam.locator("#inbox button.primary").click();
  await alex.locator("#inbox article", { hasText: "Checked by Sam." }).waitFor();
  await sam.keyboard.press("Escape");
  await enter(alex, "sam");
  assert.equal(await draft(alex).inputValue(), "");
  await draft(alex).fill("Only Sam.");
  await alex.reload();
  assert.equal(await draft(alex).inputValue(), "Only Sam.");
  await enter(alex, "alex");

  assert.equal(await draft(alex).inputValue(), "Only Alex should see this.");
  await alex.locator(".manage-agent").click();
  await alex.locator(".manage-agent-menu").getByText("Leave", { exact: true }).click();
  await alex.locator(".archive-open", { hasText: "Leave 1" }).waitFor();
  assert.doesNotMatch(await sam.locator(".archive-open").first().innerText(), /Leave 1/);
  assert.deepEqual(errors, []);
});
