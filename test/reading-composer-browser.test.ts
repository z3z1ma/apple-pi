import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

test("Nucleus lends the draft's space to reading and restores the same draft for writing", async () => {
  const { faux } = scriptedProvider({ Mira: [say("Read this report.\n\n" + "More detail. ".repeat(500))] });
  const host = await startHost(tempDir("fold-state-"), tempDir("fold-work-"), faux);
  await send(host, "Mira", "Report back.");
  await settled(host);
  const app = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  await page.goto(app.launchAt(`/nucleus/${host.store.requireTrajectory("Mira").id}`));
  const button = (name: string) => page.locator(".nucleus").getByRole("button", { name, exact: true });
  const draft = page.locator("form.composer textarea");
  const body = page.locator(".nu-article .deck-body");
  const height = () => body.evaluate((node) => node.clientHeight);
  async function writing() {
    await page.locator("form.composer textarea:focus").waitFor();
    assert.equal(await draft.inputValue(), "Keep my draft");
    await page.locator('.composer .recipient[data-name="Mira"]').waitFor();
  }
  await draft.fill("Keep my draft");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await button("Inspect Mira").click();
    await body.waitFor();
    await draft.waitFor({ state: "hidden" });
    const expanded = await height();
    await button("Show composer").click();
    await writing();
    await until(async () => (await height()) <= expanded - 90, "reading yields space to the draft");
    await button("Hide composer").click();
    await page.keyboard.press("/");
    await writing();
    await button("Hide composer").click();
    await button("Details").click();
    await button("Write to Mira").click();
    await writing();
    await button("Close reading").click();
    await draft.waitFor();
  }
});

test("ordinary Nucleus sends watch the recipient, but Send and next doesn't open Turn", async () => {
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const { faux } = scriptedProvider({
    Mira: [
      async (m) => {
        await first.promise;
        return say("First answer.")(m);
      },
      async (m) => {
        await second.promise;
        return say("Second answer.")(m);
      },
      say("Third answer."),
    ],
    Kit: [say("Unread reply.")],
  });
  const host = await startHost(tempDir("follow-state-"), tempDir("follow-work-"), faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  const app = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  await page.goto(app.launchAt("/nucleus/Mira"));
  const draft = page.locator("form.composer textarea");
  const deck = page.locator(".workspace-deck");
  const button = (name: string) => deck.getByRole("button", { name, exact: true });
  const working = () => button("Turn").locator(".nu-dot").waitFor();
  try {
    await draft.fill("First question.");
    await draft.press("Enter");
    await working();
    await deck.locator(".turn-excerpt").filter({ hasText: "First question." }).waitFor();
    first.resolve();
    await deck.getByText("First answer.").waitFor();
    if (!(await draft.isVisible())) await button("Show composer").click();
    await draft.fill("Second question.");
    await page.locator("form.composer .btn.send").click();
    await working();
    await deck.locator(".turn-excerpt").filter({ hasText: "Second question." }).waitFor();
    second.resolve();
    await deck.getByText("Second answer.").waitFor();
    await send(host, "Kit", "Check in.");
    await settled(host);
    await draft.fill("Third question.");
    await page.getByRole("button", { name: "Send and next", exact: true }).click();
    await page.waitForURL((url) => url.pathname.startsWith("/agent/"));
    await page.locator('.composer .recipient[data-name="Kit"]').waitFor();
  } finally {
    first.resolve();
    second.resolve();
  }
});
