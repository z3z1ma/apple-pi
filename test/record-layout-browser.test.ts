import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

const name = "Very-long-agent-name-for-testing";

test("record chrome follows the pane width and keeps details, turns and Find reachable", async () => {
  const host = await startHost(
    tempDir("record-layout-state-"),
    tempDir("record-layout-work-"),
    scriptedProvider({
      [name]: [
        say("First answer."),
        say(`Second answer with a [reference](https://example.com/${"a".repeat(100)}).\n\nStill the same answer.`),
      ],
    }).faux,
  );
  await host.call(null, "spawn", { name, message: "First question." });
  await settled(host);
  await send(host, name, "Second question.");
  await settled(host);
  const id = host.state().trajectories.find((agent) => agent.name === name)!.id;
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({
    viewport: { width: 1920, height: 900 },
  });
  await page.goto(server.launch());
  await page.locator(".hostbar").waitFor();
  await page.goto(new URL(`/agent/${name}`, server.url).href);
  await page.getByRole("heading", { name, exact: true }).waitFor();
  const record = page.locator(".record-view");
  const heading = record.locator(".record-head");
  const title = heading.getByRole("heading", { name, exact: true });
  const facts = heading.locator(".head-facts");
  const stop = heading.getByRole("button", { name: `Stop ${name}` });
  const details = heading.getByRole("button", { name: "Record details" });
  const turns = record.getByRole("navigation", { name: "Turns" });
  const find = record.getByRole("button", { name: /^Find/ });
  const search = record.getByRole("searchbox", { name: "Find in this record" });
  await facts.waitFor();
  await turns.waitFor();
  const toolbar = await record.locator(".record-toolbar").boundingBox();
  assert.ok(toolbar && toolbar.height <= 40, "Find and turn navigation share one compact row on desktop");
  assert.equal(await heading.evaluate((element) => getComputedStyle(element).display), "grid");
  const [wideFacts, wideStop] = await Promise.all([facts.boundingBox(), stop.boundingBox()]);
  assert.ok(wideFacts && wideStop && wideFacts.y >= wideStop.y + wideStop.height);
  assert.ok(wideFacts.x + wideFacts.width >= wideStop.x + wideStop.width, "facts use space under the actions");

  const answer = record.locator("article.entry").filter({ hasText: "Still the same answer." });
  const writing = answer.locator(".said");
  const nextParagraph = writing.getByText("Still the same answer.");
  await nextParagraph.waitFor();
  assert.equal(await record.getAttribute("data-detail"), "conversation");
  const pane = await record.locator(".log").boundingBox();
  const log = await record.locator(".log-in").boundingBox();
  const paragraph = await nextParagraph.boundingBox();
  assert.ok(pane);
  assert.ok(log);
  assert.ok(paragraph);
  assert.ok(Math.abs(log.x - pane.x) <= 1, "the conversation starts at the pane edge without a centering gutter");
  assert.ok(
    pane.x + pane.width - (paragraph.x + paragraph.width) <= 40,
    "prose uses the pane up to its small right inset",
  );

  // Narrow the record on a wide desktop, as when the adjoining panes claim most of its space.
  await record.evaluate((element) => ((element as HTMLElement).style.width = "320px"));
  await details.waitFor();
  await facts.waitFor({ state: "hidden" });
  const [narrowTitle, narrowStop] = await Promise.all([title.boundingBox(), stop.boundingBox()]);
  assert.ok(narrowTitle && narrowStop && narrowTitle.x + narrowTitle.width <= narrowStop.x);
  assert.equal(await record.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), true);
  const actions = answer.getByRole("button", { name: "More actions" });
  const [actionBox, textBox] = await Promise.all([actions.boundingBox(), writing.boundingBox()]);
  assert.ok(
    actionBox && textBox && actionBox.y + actionBox.height <= textBox.y,
    "actions have their own row above prose",
  );
  const link = writing.getByRole("link", { name: "reference" });
  await link.scrollIntoViewIfNeeded();
  const paragraphBox = await nextParagraph.boundingBox();
  await link.hover();
  assert.deepEqual(
    await nextParagraph.boundingBox(),
    paragraphBox,
    "link destinations do not reflow the prose on hover",
  );
  assert.match((await link.getAttribute("title")) ?? "", /^https:\/\/example.com\//);
  await details.click();
  await facts.waitFor();
  await page.keyboard.press("Escape");
  await facts.waitFor({ state: "hidden" });

  const closed = await find.boundingBox();
  await find.click();
  assert.deepEqual(await find.boundingBox(), closed, "opening Find does not move its trigger");
  assert.equal(await find.getAttribute("aria-expanded"), "true");
  assert.ok(await search.evaluate((element) => document.activeElement === element));
  await turns.getByRole("button", { name: "Previous turn" }).waitFor();
  await search.press("Escape");
  await search.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.matches(".record-find-toggle"));

  await host.call(null, "retire", { names: [name] });
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(new URL(`/agent/${id}`, server.url).href);
  await details.click();
  assert.match((await facts.textContent()) ?? "", /retired/);
  assert.equal(await stop.count(), 0);
});

test("full screen chat keeps the draft, restores the split and exits before closing the panel", async () => {
  const host = await startHost(
    tempDir("chat-state-"),
    tempDir("chat-work-"),
    scriptedProvider({ Mira: [say("A chart.")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Draw it.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const link = new URL(server.launch());
    link.pathname = "/agent/Mira";
    link.search = "?panel=route:/";
    await page.goto(link.href);
    const log = page.locator(".log");
    const draft = page.locator(".composer textarea");
    const expand = page.getByRole("button", { name: "Full screen chat", exact: true });
    const exit = page.getByRole("button", { name: "Exit full screen chat" });
    await log.getByText("A chart.").waitFor();
    await page.locator(".panel").waitFor();
    await draft.fill("Keep this draft");
    const before = await log.boundingBox();
    await expand.click();
    await exit.waitFor();
    const expanded = await log.boundingBox();
    assert.ok(expanded && expanded.y === 0 && expanded.width === 1440);
    assert.equal(
      await page
        .locator(
          ".hostbar:visible, .rail:visible, .score:visible, .panel:visible, .record-head:visible, .turn-bar:visible",
        )
        .count(),
      0,
    );
    assert.equal(await draft.inputValue(), "Keep this draft");
    await page.keyboard.press("Control+f");
    const search = page.getByRole("searchbox", { name: "Find in this record" });
    await search.press("Escape");
    await search.waitFor({ state: "hidden" });
    assert.ok(await exit.isVisible());
    await draft.press("Escape");
    await expand.waitFor();
    assert.ok(await page.locator(".panel").isVisible());
    assert.deepEqual(await log.boundingBox(), before);
    assert.equal(await draft.inputValue(), "Keep this draft");
    await expand.click();
    await page.setViewportSize({ width: 390, height: 800 });
    await exit.click();
    await expand.waitFor();
    assert.ok(await page.locator(".hostbar").isVisible());
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
