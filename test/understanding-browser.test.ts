import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

test("Nucleus opens the actual interactive reply, not a copy in an updates list", async () => {
  const choice = {
    root: "pick",
    elements: {
      pick: {
        type: "Choice",
        props: {
          question: "What next?",
          options: [
            { id: "retry", label: "Test a retry" },
            { id: "wait", label: "Wait" },
          ],
        },
        on: { select: { action: "choose" } },
      },
    },
  };
  const { faux } = scriptedProvider({
    Mira: [say(`The server makes a new payment key.\n\n\`\`\`view\n${JSON.stringify(choice)}\n\`\`\``)],
  });
  const host = await startHost(tempDir("reply-"), tempDir("work-"), faux);
  await send(host, "Mira", "Check the server.");
  await settled(host);
  const app = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(app.launchAt(`/nucleus/${host.store.requireTrajectory("Mira").id}`));
  const nucleus = page.locator(".nucleus");
  const button = (name: string) => nucleus.getByRole("button", { name, exact: true });
  const face = nucleus.locator(".nu-article");
  async function onSky() {
    assert.ok(
      await face.evaluate((node) => {
        for (let el: Element | null = node; el && !el.matches(".nu-field"); el = el.parentElement) {
          const style = getComputedStyle(el);
          if (
            style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
            style.boxShadow !== "none" ||
            style.borderTopWidth !== "0px"
          )
            return false;
        }
        return true;
      }),
      "The text stays on the sky",
    );
  }
  await nucleus.locator(".nu-needs").click();
  assert.equal(await face.count(), 0);
  const sheet = page.getByRole("dialog", { name: "Needs you" });
  await sheet
    .getByRole("group", { name: "What next?" })
    .getByRole("button", { name: /Test a retry/ })
    .waitFor();
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await button("Inspect Mira").click();
  await face.getByText("The server makes a new payment key.").waitFor();
  await onSky();
  await face.locator(".tile-press", { hasText: "Test a retry" }).click();
  await face.locator(".seal", { hasText: "You chose retry" }).waitFor();
  await button("Open conversation").click();
  await page.locator(".log .seal", { hasText: "You chose retry" }).waitFor();
  await page.setViewportSize({ width: 390, height: 800 });
  const header = page.locator(".record-head");
  assert.equal(await header.getByText("Latest reply").count(), 0);
  await header.getByRole("heading", { name: "Mira" }).getByRole("button").click();
  const menu = header.locator(".manage-agent-menu");
  await menu.getByRole("button", { name: /^Retire/ }).waitFor();
  const box = (await menu.boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
  await page.keyboard.press("Escape");
  await header.getByRole("button", { name: "Center Mira in Nucleus" }).click();
  await page.waitForURL(`**/nucleus/${host.store.requireTrajectory("Mira").id}?lens=orbit`);
  await button("Inspect Mira").click();
  await face.locator(".seal", { hasText: "You chose retry" }).waitFor();
  assert.equal(await nucleus.locator(".nu-needs").count(), 0);
});

test("Nucleus keeps each agent's review history separate from workspace reports", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [say("The server issues a new key."), say("I checked again.")],
    Sol: [say("The client retries.")],
    Supervisor: [
      say("Trace the payment key."),
      say("Hold the release."),
      say("Order IDs survive retries."),
      say("**A retry can charge twice.**"),
      say("## Release review\n\nReplay a lost response first."),
      say("Agent update."),
      say("Workspace update."),
    ],
  });
  const host = await startHost(tempDir("reports-"), tempDir("work-"), faux);
  await send(host, "Mira", "Check the server.");
  await host.call(null, "spawn", { name: "Sol", message: "Check the client." });
  await settled(host);
  const mira = host.store.requireTrajectory("Mira").id;
  const sol = host.store.requireTrajectory("Sol").id;
  for (const [i, agent] of [mira, undefined, sol, mira, undefined].entries()) {
    host.review(agent);
    await until(() => requests.Supervisor?.length === i + 1, "Supervisor runs the scoped review");
    await settled(host);
  }
  const app = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(app.launchAt(`/nucleus/${mira}`));
  const nucleus = page.locator(".nucleus");
  const button = (name: string) => nucleus.getByRole("button", { name, exact: true });
  const body = nucleus.locator(".deck-body");
  await button("Inspect Mira").click();
  await body.getByText("The server issues a new key.").waitFor();
  const badge = (reviewed: boolean) => button("Supervisor").locator(`.nu-dot[data-reviewed="${reviewed}"]`);
  await badge(true).waitFor();
  await button("Supervisor").click();
  const newest = body.locator("strong", { hasText: "charge twice" });
  await newest.waitFor();
  assert.equal(await nucleus.locator(".deck-pager span").textContent(), "1 / 2");
  assert.ok(await button("Newer report").isDisabled());
  await page.keyboard.press("ArrowRight");
  await body.getByText("Trace the payment key.").waitFor();
  assert.ok(await button("Older report").isDisabled());
  const tabs = nucleus.locator(".nu-reader > header > button[aria-pressed]");
  const selected = nucleus.locator('.nu-reader > header > button[aria-pressed="true"]');
  const row = (await button("Details").boundingBox())!;
  await button("Details").click();
  assert.deepEqual(await tabs.allTextContents(), ["Turn", "Results", "Supervisor", "Details"]);
  assert.deepEqual(await selected.allTextContents(), ["Details"]);
  assert.equal((await button("Details").boundingBox())!.y, row.y);
  assert.equal(await nucleus.locator(".deck-pager").count(), 0);
  await button("Supervisor").click();
  assert.deepEqual(await selected.allTextContents(), ["Supervisor"]);
  await body.getByText("Trace the payment key.").waitFor();
  await button("Show composer").click();
  await page.locator(".composer textarea").press("ArrowLeft");
  assert.ok(await body.getByText("Trace the payment key.").isVisible());
  await button("Newer report").click();
  await newest.waitFor();
  await button("Results").click();
  await body.getByText("The server issues a new key.").waitFor();
  await page.keyboard.press("Escape");
  await body.waitFor({ state: "hidden" });
  const orb = button("Workspace reports");
  const dot = orb.locator(".nu-dot");
  await dot.waitFor();
  assert.equal(await orb.textContent(), "");
  const corner = (await orb.boundingBox())!;
  const draft = (await page.locator(".composer").boundingBox())!;
  assert.ok(
    corner.x > 1280 && corner.y + corner.height >= draft.y - 24,
    "orb hugs the lower right above or beside the draft",
  );
  const spinning = () => orb.locator(".nu-crystal").evaluate((node) => getComputedStyle(node).animationName);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  assert.equal(await spinning(), "nu-turn");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await spinning(), "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await orb.click();
  await body.getByRole("heading", { name: "Release review" }).waitFor();
  await button("Close reading").click();
  await orb.waitFor();
  assert.equal(await dot.count(), 0);
  await page.reload();
  await orb.waitFor();
  assert.equal(await dot.count(), 0);
  await button("Inspect Mira").click();
  await badge(true).waitFor();
  await send(host, "Mira", "Check again.");
  await settled(host);
  await badge(false).waitFor();
  host.review(mira);
  await badge(true).waitFor();
  await button("Close reading").click();
  await until(() => requests.Supervisor?.length === 6, "agent review");
  await settled(host);
  assert.equal(await dot.count(), 0);
  host.review();
  await dot.waitFor();
  await orb.click();
  await body.getByText("Workspace update.").waitFor();
  await button("Older report").click();
  await body.getByRole("heading", { name: "Release review" }).waitFor();
  await button("Older report").click();
  await body.getByText("Hold the release.").waitFor();
  await button("Open Supervisor").click();
  await page.waitForURL((url) => url.pathname.startsWith("/supervisor/"));
});

test("members see replies in Nucleus without review controls", async () => {
  const stateDir = tempDir("member-deck-");
  const roster = join(stateDir, "users.json");
  const users = [
    { id: "owner", name: "Admin", role: "owner" },
    { id: "sam", name: "Sam" },
  ];
  writeFileSync(roster, JSON.stringify({ users }));
  const previous = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = roster;
  const host = await startHost(
    stateDir,
    tempDir("work-"),
    scriptedProvider({
      Mira: [
        say(
          "Ready.\n\n" +
            "A long report with more details below. Details change line length as the column expands.\n\n".repeat(48),
        ),
      ],
    }).faux,
  ).finally(() => {
    if (previous === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = previous;
  });
  await send(host, "Mira", "Check in.");
  await settled(host);
  const app = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  await page.goto(app.launch(undefined, "sam", false));
  await page.getByRole("button", { name: "Inspect Mira" }).click();
  await page.locator(".nu-article").getByText("Ready.").waitFor();
  const scroll = () => page.locator(".deck-body").evaluate((el) => el.scrollTop);
  await page.keyboard.press("ArrowDown");
  const line = await scroll();
  assert.ok(line > 0);
  await page.keyboard.press("ArrowUp");
  assert.equal(await scroll(), 0);
  await page.keyboard.press("Space");
  assert.ok((await scroll()) > line);
  await page.keyboard.press("Shift+Space");
  assert.equal(await scroll(), 0);
  const sky = (await page.locator(".nu-field").boundingBox())!;
  // Stay clear of the rail resize handle at the left edge.
  await page.mouse.move(sky.x + 9, sky.y + sky.height / 2);
  await page.mouse.wheel(0, 150);
  await until(async () => (await scroll()) > 100, "wheel in the sky scrolls the reply");
  await page.locator(".nu-reader > header").hover();
  await page.mouse.wheel(0, -300);
  await until(async () => (await scroll()) === 0, "wheel over the tabs scrolls the reply");
  await page.getByRole("button", { name: "Details", exact: true }).click();
  assert.equal(await page.locator(".nucleus").getByRole("button", { name: "Supervisor" }).count(), 0);
  await page.getByRole("button", { name: "Close reading" }).click();
  assert.equal(await page.getByRole("button", { name: "Workspace reports" }).count(), 0);
  await page.getByRole("button", { name: "Pause motion" }).waitFor();
  await page.waitForFunction(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    return box(".nu-current").bottom <= box(".composer").top;
  });
  const dock = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    return {
      bottom: box(".nucleus").bottom,
      main: box("main").bottom,
      sky: box(".nu-stage canvas").bottom,
    };
  });
  assert.equal(dock.bottom, dock.main);
  for (const width of [1920, 1320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const draft = box(".composer");
      return [".nu-live", ".nu-tip"].every((selector) => {
        const item = box(selector);
        return item.right + 8 <= draft.left || item.left >= draft.right + 8
          ? item.bottom > box(".nucleus").bottom - 28
          : item.bottom < draft.top;
      });
    });
  }
  assert.ok(dock.sky >= dock.bottom);
  const stage = page.locator(".nu-stage");
  const before = (await stage.boundingBox())!;
  const field = (await page.locator(".nu-field").boundingBox())!;
  const composer = (await page.locator(".composer").boundingBox())!;
  assert.ok(Math.abs(field.x + field.width / 2 - composer.x - composer.width / 2) < 1);
  const draft = page.locator(".composer textarea");
  await draft.fill("One line");
  const top = (await draft.boundingBox())!.y;
  await draft.fill("One more line\n".repeat(9));
  await page.waitForFunction((y) => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    return box(".composer textarea").top < y && box(".nu-live").bottom < box(".composer").top;
  }, top);
  assert.deepEqual(await stage.boundingBox(), before);
  const aboveDraft = async () => {
    await page.waitForFunction(
      () =>
        document.querySelector(".nu-article footer")!.getBoundingClientRect().bottom <=
        document.querySelector(".composer")!.getBoundingClientRect().top,
    );
  };
  await page.getByRole("button", { name: "Inspect Mira" }).click();
  await page.getByRole("button", { name: "Show composer" }).click();
  await aboveDraft();
  await page.getByRole("button", { name: "Open conversation", exact: true }).click({ trial: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await aboveDraft();
  await page.getByRole("button", { name: "Open conversation", exact: true }).click({ trial: true });
  assert.equal(await page.getByRole("button", { name: "Review workspace" }).count(), 0);
});
