import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

test("Chat ranks personal conversations, reveals unfamiliar agents only deliberately and pairs one new launch", async () => {
  const host = await startHost(
    tempDir("picker-state-"),
    tempDir("picker-work-"),
    scriptedProvider({
      Mira: [say("Ready.")],
      Myth: [say("Delegated."), say("Yes.")],
      Mercury: [say("Working.")],
      Ada: [say("Here I am.")],
    }).faux,
  );
  await send(host, "Mira", "Investigate the pipeline");
  await settled(host);
  await host.call("Mira", "spawn", { name: "Myth", message: "Review" });
  await host.call("Mira", "spawn", { name: "Mercury", message: "Review" });
  await settled(host);
  await send(host, "Myth", "Are you there?");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1550, height: 900 } });
    page.setDefaultTimeout(6000);
    await page.goto(server.launchAt("/files"));
    const chat = page.getByRole("button", { name: "Choose chat beside editor" });
    await chat.click();
    const box = page.getByRole("combobox", { name: "Find an agent" });
    const rows = page.locator(".agent-picker [role=option]");
    await rows.first().waitFor();
    assert.deepEqual(await rows.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-label"))), [
      "Mira",
      "Myth",
    ]);
    assert.equal(await rows.locator(".mark").count(), 2);
    await box.fill("mer");
    assert.equal(await rows.count(), 0);
    await box.fill("merc");
    await page.getByRole("option", { name: "Mercury" }).waitFor();
    await box.fill("mra");
    assert.equal(await rows.locator("mark").count(), 3);
    await box.fill("");
    await box.press("ArrowDown");
    await box.press("Enter");
    await page.waitForURL((url) => url.searchParams.get("panel") === "agent:Myth");
    await page.getByRole("button", { name: "Open composer", exact: true }).click();
    const draft = page.locator("form.composer textarea");
    await draft.fill("Only for Myth");
    await chat.click();
    await page.getByRole("button", { name: "New agent", exact: true }).click();
    await page.locator(".composer .starts .addr").waitFor();
    assert.equal(await draft.inputValue(), "");
    await page.click(".composer .starts .addr");
    await page.fill("#new-agent input[name=name]", "Ada");
    await page.fill("form.composer textarea", "Hello Ada.");
    await page.click("form.composer button.send");
    await page.waitForURL((url) => url.searchParams.get("panel") === "agent:Ada");
    assert.equal(new URL(page.url()).searchParams.get("agent"), host.store.trajectory("Ada")!.id);
    assert.equal(host.store.trajectory("Ada")!.cwd, host.cwd);
    await page.locator('.composer .recipient[data-name="Ada"]').waitFor();
    await chat.click();
    await page.getByRole("option", { name: "Myth", exact: true }).click();
    await page.locator('.composer .recipient[data-name="Myth"]').waitFor();
    assert.equal(await draft.inputValue(), "Only for Myth");
  } finally {
    await browser.close();
  }
});
