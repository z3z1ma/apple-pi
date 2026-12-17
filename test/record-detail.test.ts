import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, scriptedProvider, say, send, serve, settled, startHost, tempDir } from "./harness.ts";
import { detailButton } from "./record-detail.ts";

test("the chat detail icon cycles, follows the reader across agents and reloads, and ignores automatic Full reveals", async () => {
  const host = await startHost(
    tempDir("detail-state-"),
    tempDir("detail-work-"),
    scriptedProvider({ Mira: [say("Done")], Kit: [] }).faux,
  );
  await send(host, "Mira", "Check the example");
  await settled(host);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(6000);
  await page.goto(server.launchAt("/agent/Mira"));
  const icon = detailButton(page);
  const check = async (label: string, lines: number) => {
    await page.locator(`.record-view[data-detail="${label.toLowerCase()}"]`).waitFor();
    assert.equal(await icon.locator("svg line").count(), lines);
    assert.ok((await icon.getAttribute("aria-label"))?.startsWith(`Record detail: ${label}.`));
  };
  await check("Conversation", 0);
  await icon.click();
  await check("Tools", 2);
  const kit = page.locator('nav .trajectory[data-name="Kit"]');
  await kit.click();
  await page.locator(".record-head h1", { hasText: "Kit" }).waitFor();
  await check("Tools", 2);
  await page.reload();
  await check("Tools", 2);
  const entry = host.entries("Mira").at(-1)!.entry.id;
  await page.goto(`${server.url}agent/Mira?entry=${entry}`);
  await check("Full", 3);
  await kit.click();
  await check("Tools", 2);
  await icon.press("Enter");
  await check("Full", 3);
  await page.reload();
  await check("Full", 3);
  await icon.press("Space");
  await check("Conversation", 0);
});
