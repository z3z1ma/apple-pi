import assert from "node:assert/strict";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import {
  call,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  textOf,
  until,
} from "./harness.ts";

function nucleus(page: Page) {
  const view = page.locator("section.nucleus");
  const button = (name: string) => view.getByRole("button", { name, exact: true });
  const search = view.getByLabel("Find agent by name or task");
  const canvas = view.locator(".nu-stage canvas");
  const composer = page.locator("form.composer");
  async function center(name: string) {
    await button("Find agent").click();
    await search.fill(name);
    await button(`Center ${name}`).click();
    await search.waitFor({ state: "hidden" });
    await composer.locator(`.recipient[data-name="${name}"]`).waitFor();
  }
  return { view, button, search, canvas, composer, center };
}

async function painted(page: Page) {
  const { canvas } = nucleus(page);
  await canvas.waitFor();
  await until(
    () =>
      canvas.evaluate((element: HTMLCanvasElement) => {
        // Sample the rendered stage, not just an allocated backing store or a CSS backdrop.
        const sample = document.createElement("canvas");
        sample.width = sample.height = 64;
        const ctx = sample.getContext("2d")!;
        ctx.drawImage(element, 0, 0, 64, 64);
        return new Set(new Uint32Array(ctx.getImageData(0, 0, 64, 64).data.buffer)).size > 16;
      }),
    "Nucleus painted the scene",
  );
}

test("Nucleus centers live agents, isolates their drafts and sends to the selected recipient", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [say("Review complete.")],
    Vega: [say("Ready."), say("Rechecked.")],
  });
  const host = await startHost(tempDir("nucleus-state-"), tempDir("nucleus-work-"), faux);
  await send(host, "Mira", "Review the report.");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const { canvas, button, search, composer, center } = nucleus(page);
  const url = new URL(server.launch());
  url.pathname = "/nucleus/Unavailable";
  await page.goto(url.href);
  await button("Show available agents").waitFor();
  await composer.waitFor();
  assert.equal(
    await composer.locator(".recipient").count(),
    0,
    "a missing agent never falls back to the only recipient",
  );
  await page.getByRole("button", { name: "Time", exact: true }).click();
  await page.getByRole("button", { name: "Nucleus", exact: true }).click();
  await painted(page);
  await page.keyboard.press("i");
  await button("Exit immersive mode").waitFor();
  await page.keyboard.press("l");
  await button("Show labels").waitFor();
  await canvas.click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("Space");
  await button("Resume motion").waitFor();
  await page.keyboard.press("i");
  await button("Immersive mode").waitFor();
  await center("Mira");
  await canvas.click();
  const close = button("Close inspector");
  await close.waitFor();
  for (const theme of ["light", "dark"]) {
    await page.evaluate((mode) => {
      document.documentElement.dataset.theme = mode;
    }, theme);
    await page.locator(`.nucleus[data-mode="${theme}"]`).waitFor();
    const colors = await page.evaluate(() => {
      const style = (selector: string) => getComputedStyle(document.querySelector(selector)!);
      return {
        workspace: style("body").color,
        draft: style(".composer textarea").color,
        inspector: style(".nu-panel").color,
        stage: style(".nu-stage").colorScheme,
      };
    });
    assert.equal(colors.draft, colors.workspace, `${theme} composer follows workspace ink`);
    assert.equal(colors.inspector, colors.workspace, `${theme} inspector follows workspace ink`);
    assert.equal(colors.stage, theme);
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme);
  await page.keyboard.press("Escape");
  await close.waitFor({ state: "hidden" });
  const draft = composer.locator("textarea");
  await draft.pressSequentially("i like this");
  assert.equal(await draft.inputValue(), "i like this", "scene shortcuts leave typing alone");
  await button("Immersive mode").waitFor();
  await button("Show labels").waitFor();
  await button("Resume motion").waitFor();

  // Join after mount: a frozen animation must not freeze the roster or redirect the draft.
  await host.call(null, "spawn", { name: "Vega", message: "Get ready." });
  await settled(host);
  await button("Find agent").click();
  await search.fill("Vega");
  await button("Inspect Vega").click();
  await close.waitFor();
  await composer.locator('.recipient[data-name="Vega"]').waitFor();
  assert.equal(await draft.inputValue(), "");
  await close.click();
  await composer.locator('.recipient[data-name="Mira"]').waitFor();
  assert.equal(await draft.inputValue(), "i like this");
  await button("Replay activity").click();
  const replay = page.getByRole("dialog", { name: "Historical replay" });
  await replay.locator("canvas").waitFor();
  for (const colorScheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.locator(`.nucleus[data-mode="${colorScheme}"]`).waitFor();
    assert.equal(await replay.evaluate((el) => getComputedStyle(el).colorScheme), colorScheme);
    // A paused replay must redraw the actual figure, not just its CSS backdrop.
    await until(
      () =>
        replay.locator("canvas").evaluate((el: HTMLCanvasElement, mode) => {
          const [red] = el.getContext("2d")!.getImageData(el.width / 2, el.height / 2, 1, 1).data;
          return mode === "light" ? red! > 150 : red! < 100;
        }, colorScheme),
      `paused ${colorScheme} replay painted`,
    );
  }
  await button("Play replay").click();
  await button("Pause replay").waitFor();
  await replay.getByRole("slider").press("End");
  await button("Play replay").waitFor();
  await button("Close replay").click();
  await replay.waitFor({ state: "hidden" });
  assert.equal(await draft.inputValue(), "i like this");
  await center("Vega");
  assert.equal(await draft.inputValue(), "");
  await draft.fill("Recheck the totals.");
  await composer.locator("button.send").click();
  await until(() => requests.Vega?.length === 2, "Vega receives the follow-up");
  assert.match(textOf(requests.Vega?.at(-1)?.at(-1)), /Recheck the totals\./);
  assert.equal(requests.Mira?.length, 1);
  await center("Mira");
  assert.equal(await draft.inputValue(), "i like this");
});

test("Nucleus deep link fits a narrow touch screen with reduced motion", async () => {
  const name = "performance-review-sweep";
  const { faux } = scriptedProvider({ [name]: [say("Reviewed.")] });
  const host = await startHost(tempDir("nucleus-phone-"), tempDir("nucleus-work-"), faux);
  await host.call(null, "spawn", { name, message: "Check the report." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({
    viewport: { width: 360, height: 740 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  const { view, button, composer } = nucleus(page);
  const url = new URL(server.launch());
  url.pathname = `/nucleus/${host.state().trajectories.find((agent) => agent.name === name)!.id}`;
  await page.goto(url.href);
  await painted(page);
  await composer.locator(`.recipient[data-name="${name}"]`).waitFor();
  assert.ok(await view.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "scene fits the pane");
  for (const lens of ["Gravity", "Constellation", "Orbit"]) {
    await button(lens).tap();
    assert.equal(await button(lens).getAttribute("aria-pressed"), "true");
  }
  await button(`Inspect ${name}`).tap();
  await button("Close inspector").tap();
  await button("Immersive mode").tap();
  await button("Exit immersive mode").tap();
});

test("Nucleus finder hides untouched children until deliberate lookup without changing the orbit", async () => {
  const { faux } = scriptedProvider({
    Mira: [say("Ready.")],
    Scout: [say("Checking."), say("Done.")],
    Helper: [say("Ready.")],
  });
  const host = await startHost(tempDir("nu-picker-"), tempDir("nu-work-"), faux);
  await send(host, "Mira", "Begin.");
  await settled(host);
  await host.call("Mira", "fork", {
    from: "Mira",
    entry: host.entries("Mira").at(-1)!.entry.id,
    name: "Scout",
    message: "Review.",
  });
  await host.call("Mira", "spawn", { name: "Helper", message: "Review." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const url = new URL(server.launch());
  url.pathname = "/nucleus/Mira";
  await page.goto(url.href);
  const { button, canvas, search } = nucleus(page);
  await button("Find agent").click();
  await button("Center Mira").waitFor();
  assert.equal(await button("Center Helper").count(), 0);
  assert.match((await canvas.getAttribute("aria-label"))!, /2 orbiting agents/);
  assert.equal(await button("Center Scout").count(), 0);
  await search.fill("Sco");
  await page.getByText("No matching agents", { exact: true }).waitFor();
  await search.fill("Scou");
  await button("Center Scout").waitFor();
  await search.fill("");
  await send(host, "Scout", "What did you find?");
  await button("Center Scout").waitFor();
});

test("Nucleus restores the camera, not the inspector, and respects explicit links and ancestry", async () => {
  const { faux } = scriptedProvider({ Mira: [say("Ready.")], Vega: [say("Ready.")], Lyra: [say("Ready.")] });
  const host = await startHost(tempDir("nu-camera-"), tempDir("nu-work-"), faux);
  await send(host, "Mira", "Begin.");
  await settled(host);
  await host.call("Mira", "spawn", { name: "Vega", message: "Review." });
  await settled(host);
  await host.call("Vega", "spawn", { name: "Lyra", message: "Check." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const { button, center, composer, view } = nucleus(page);
  const url = new URL(server.launch());
  url.pathname = "/nucleus/Mira";
  await page.goto(url.href);
  await center("Lyra");
  await button("Gravity").click();
  await button("Find agent").click();
  await button("Inspect Mira").click();
  await composer.locator('.recipient[data-name="Mira"]').waitFor();
  await page.goto(`${url.origin}/nucleus`);
  await composer.locator('.recipient[data-name="Lyra"]').waitFor();
  assert.equal(await button("Gravity").getAttribute("aria-pressed"), "true");
  await button("Zoom out to Vega").click();
  await composer.locator('.recipient[data-name="Vega"]').waitFor();
  await page.goBack();
  await button("Show ancestors").click();
  await view.getByRole("dialog", { name: "Ancestors" }).getByRole("button", { name: "Mira", exact: true }).click();
  await composer.locator('.recipient[data-name="Mira"]').waitFor();
  await page.goto(`${url.origin}/nucleus/Vega`);
  await composer.locator('.recipient[data-name="Vega"]').waitFor();
  await button("Enable Nucleus sound").click();
  await button("Mute Nucleus").click();
  await button("Immersive mode").click();
  await page.locator('.nucleus[data-ambient="true"]').waitFor();
  await page.mouse.move(100, 120);
  await page.locator('.nucleus[data-ambient="false"]').waitFor();
  await button("Exit immersive mode").click();
});

test("Nucleus expands a crew and can inspect and dismiss a member without retargeting the center", async () => {
  const names = ["Mira", "Lead", ...Array.from({ length: 7 }, (_, i) => `Scout${i}`)];
  const { faux } = scriptedProvider(Object.fromEntries(names.map((n) => [n, [say("Done.")]])));
  const host = await startHost(tempDir("nu-crew-"), tempDir("nu-work-"), faux);
  await send(host, "Mira", "Begin.");
  await settled(host);
  await host.call("Mira", "spawn", { name: "Lead", message: "Review." });
  for (const name of names.slice(2)) await host.call("Lead", "spawn", { name, message: "Check." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const { button, canvas, composer, view } = nucleus(page);
  const url = new URL(server.launch());
  url.pathname = "/nucleus/Mira";
  await page.goto(url.href);
  await button("Agent groups").click();
  await button("Expand Lead’s crew").click();
  await button("Collapse Lead’s crew").waitFor();
  assert.match((await canvas.getAttribute("aria-label"))!, /8 orbiting agents/);
  await button("Members of Lead’s crew").click();
  await view
    .getByRole("dialog")
    .getByRole("button", { name: /Scout3/ })
    .click();
  await composer.locator('.recipient[data-name="Scout3"]').waitFor();
  await button("Close inspector").click();
  await button("Collapse Lead’s crew").click();
  await composer.locator('.recipient[data-name="Mira"]').waitFor();
  assert.match((await canvas.getAttribute("aria-label"))!, /1 orbiting agent/);
});

test("Nucleus keeps the latest exchange above the live brief, with questions, task and team accessible", async () => {
  const { faux } = scriptedProvider({
    Mira: [say("Coordinating."), say("Holding publication.")],
    Vega: [call("monitor", { command: "sleep 60" }), say("**All 12 checks passed.**\n\n```view\n{}\n```")],
  });
  const host = await startHost(tempDir("nu-brief-"), tempDir("nu-work-"), faux);
  await send(host, "Mira", "Coordinate the release.");
  await settled(host);
  await host.call("Mira", "spawn", {
    name: "Vega",
    message: "Check the release. " + "Long instructions. ".repeat(100),
  });
  await settled(host);
  await host.call(null, "task_create", { title: "Release checks" });
  await host.call("Vega", "task_join", { task: 1 });
  await host.call("Vega", "task_status", { task: 1, status: "blocked", reason: "Waiting for a release window" });
  await host.call("Vega", "send", { to: ["human"], message: "The release notes are ready." });
  await host.call("Vega", "send", { request: "human", message: "Publish the report?" });
  await host.call("Vega", "send", { request: "human", message: "Schedule the release?" });
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(7000);
  await page.goto(server.launch());
  const { button, composer, center } = nucleus(page);
  await center("Mira");
  await button("Inspect Mira").click();
  const lead = join(host.agentsRoot, host.store.trajectory("Mira")!.id, "briefing.md");
  writeFileSync(
    lead,
    "**Release checks passed.** Vega verified all 12 checks on staging. The release notes are ready.\n\n- **Waiting on you:** choose a release window and approve publication.\n- **Next:** Vega will publish the report. I’ll confirm the rollout and monitor errors.",
  );
  const mira = page.getByLabel("Inspecting Mira");
  const preview = mira.locator(".brief-excerpt");
  await preview.waitFor();
  await mira.locator(".nu-excerpt", { hasText: "Coordinate the release." }).waitFor();
  assert.match(
    await mira.innerText(),
    /Last reply.*Coordinating\..*Your last message.*Coordinate the release\..*Briefing/s,
  );
  assert.ok(await preview.evaluate((el) => el.scrollHeight > el.clientHeight));
  await preview.click();
  await page
    .getByRole("dialog", { name: "Mira · Briefing" })
    .getByText(/monitor errors/)
    .waitFor();
  await page.keyboard.press("Escape");
  await send(host, "Mira", "Wait for my approval.");
  await settled(host);
  await mira.getByText("Wait for my approval.").waitFor();
  await mira.getByText("Holding publication.").waitFor();
  assert.doesNotMatch(await mira.innerText(), /Coordinate the release\./);
  await page.locator(".nu-crew button", { hasText: "Vega" }).click();
  await composer.locator('.recipient[data-name="Vega"]').waitFor();
  const panel = page.getByLabel("Inspecting Vega");
  const visible = await panel.innerText();
  assert.match(visible, /Release checks/);
  assert.match(visible, /Blocked · Waiting for a release window/);
  assert.match(visible, /All 12 checks passed\./);
  assert.match(visible, /The release notes are ready/);
  assert.doesNotMatch(visible, /Long instructions|```view|sleep 60/);
  const path = join(host.agentsRoot, host.store.trajectory("Vega")!.id, "briefing.md");
  writeFileSync(
    path,
    "**Staging verified.** Awaiting approval.\n\n- ![No image](https://example.org/image)\n- [Notes](https://example.org)",
  );
  const brief = panel.locator(".brief-preview");
  await brief.getByText("Staging verified.").waitFor();
  assert.ok(await brief.locator("time").getAttribute("datetime"));
  assert.equal(await brief.locator("img,a").count(), 0);
  assert.doesNotMatch(await panel.innerText(), /Your last message|Recent messages/);
  assert.match(await panel.innerText(), /All 12 checks passed/);
  writeFileSync(path, "Ready for production.");
  await brief.getByText("Ready for production.").waitFor();
  unlinkSync(path);
  await brief.waitFor({ state: "detached" });
  assert.match(await panel.innerText(), /All 12 checks passed/);
  await panel.getByText(/^Commands/).click();
  assert.match(await panel.innerText(), /sleep 60/);
  await panel.getByRole("button", { name: /Schedule the release/ }).click();
  const sheet = page.getByRole("dialog", { name: "Needs you" });
  await sheet.getByRole("heading", { name: "Schedule the release?" }).waitFor();
  await page.keyboard.press("Escape");
  await panel.getByText("Original instructions").click();
  assert.match(await panel.innerText(), /Long instructions/);
});

test("Orbit explains a cross-family handoff before and after reopening the desk", async () => {
  const { faux } = scriptedProvider({ Mira: [say("Ready."), say("Received.")], Vega: [say("Ready.")] });
  const host = await startHost(tempDir("nu-contact-"), tempDir("nu-work-"), faux);
  await send(host, "Mira", "Begin.");
  await host.call(null, "spawn", { name: "Vega", message: "Check." });
  await settled(host);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const url = new URL(server.launch());
  url.pathname = "/nucleus/Mira";
  await page.goto(url.href);
  const { button, view } = nucleus(page);
  await view.getByText("No current collaborators").waitFor();
  await host.call("Vega", "send", { to: ["Mira"], message: "Checks passed.", wake: true });
  await settled(host);
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await view.locator('canvas[aria-label*="1 orbiting agent"]').waitFor({ timeout: 5000 });
    await button("Find agent").click();
    await button("Inspect Vega").click();
    await view.getByText(/Recently messaged Mira/).waitFor();
  }
});
