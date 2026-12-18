import { showDetail } from "./record-detail.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Page } from "playwright-core";
import { parseSync, Visitor, type Expression } from "oxc-parser";
import {
  call,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  type Step,
  tempDir,
  until,
} from "./harness.ts";

async function palette(page: Page, query: string) {
  await page.click(".hostbar .do-anything");
  await page.fill("dialog.palette input", query);
  await page.keyboard.press("Enter");
  await page
    .locator("dialog.palette[open]")
    .waitFor({ state: "detached" })
    .catch(() => {});
}

test("the Needs You tile and the palette's verbs do what they say; a Stop leaves a receipt under the top bar until the next navigation", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("send", { request: "human", message: "May I go on?" }),
      say("Asked."),
      call("bash", { command: "until [ -f go ]; do sleep 0.05; done" }),
      say("Done."),
    ],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    const tile = page.locator(".hostbar .needs-tile");
    await tile.and(page.locator('[data-waiting="false"]')).waitFor();

    await send(host, "Mira", "Ask first.");
    await settled(host);
    await tile
      .and(page.locator('[data-waiting="true"]'))
      .filter({ hasText: /1\s*waiting/ })
      .waitFor();
    const opened = page.evaluate(
      () => new Promise((resolve) => addEventListener("needs", () => resolve(true), { once: true })),
    );
    await tile.click();
    assert.equal(await opened, true, "the tile opens Needs You as n does");

    await page.goto(server.url);
    await page.locator(".hostbar .stop-all button").click();
    await page.locator(".stop-receipt", { hasText: "Nothing was running" }).waitFor();

    await palette(page, "time");
    await page.waitForURL(/\/timeline$/);
    await page.locator(".stop-receipt").waitFor({ state: "detached" });

    await palette(page, "model for mira");
    await page.waitForURL(/\/agent\/Mira$/);
    await page.locator("#model-form:popover-open").waitFor();
    await page.keyboard.press("Escape");

    await palette(page, join(work, "notes.txt"));
    await page.waitForURL((url) => url.searchParams.get("panel") === `file:${join(work, "notes.txt")}`);

    await send(host, "Mira", "Go on.");
    await until(() => host.state().commands.some((c) => c.trajectory === "Mira"), "Mira's command");
    await page.locator(".hostbar .stop-all button[data-tip*='1 working agent']").waitFor();
    await palette(page, "floor");
    await page.waitForURL((url) => url.pathname === "/floor");
    await palette(page, "stop mira");
    await until(
      () => host.state().trajectories.find((t) => t.name === "Mira")?.state === "idle",
      "Mira stopped from the palette",
    );
    const receipt = page.locator(".stop-receipt", { hasText: /Stopped Mira and 1 command/ });
    await receipt.locator("a[data-agent=Mira]").waitFor();
    for (const width of [420, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const [bar, line, score] = await Promise.all(
        [".hostbar", ".stop-receipt", ".score"].map((s) => page.locator(s).boundingBox()),
      );
      assert.ok(
        line!.y >= bar!.y + bar!.height && line!.y + line!.height <= score!.y,
        `at ${width} the receipt lies between the top bar and the score`,
      );
      assert.ok(line!.x >= 0 && line!.x + line!.width <= width, `at ${width} the receipt is whole`);
    }
    await receipt.locator("a[data-agent=Mira]").click();
    await receipt.waitFor({ state: "detached" });
    assert.equal(new URL(page.url()).pathname, "/agent/Mira", "the receipt's name opens that agent");
    writeFileSync(join(work, "go"), "");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the chrome: agents by name, a bar that fits, the keys, search, the folded rail and an agent's card", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const scripts: Record<string, Step[]> = {
    Mira: [call("bash", { command: "printf 'alpha\\nzephyrine-marker\\ngamma\\n'" }), say("Looked.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Look.");
    await settled(host);
    host.setBashBudget(500);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar .bash-meter", { hasText: "/500" }).waitFor();

    const stop = (await page.locator(".hostbar .stop-all button").boundingBox())!;
    assert.ok(stop.x >= 0 && stop.x + stop.width <= 1440, `Stop all lies inside the viewport: ${JSON.stringify(stop)}`);

    for (const path of ["/", "/floor", "/agent/Mira", "/timeline"]) {
      await page.evaluate((path) => (history.pushState(null, "", path), dispatchEvent(new Event("route"))), path);
      await page.locator(".hostbar .host-plate").waitFor();
      await page.waitForTimeout(200);
      assert.doesNotMatch(await page.locator("body").innerText(), /trajector/i, `no visible "trajectory" on ${path}`);
    }
    assert.equal(await page.locator('.rail [data-place="floor"]').count(), 0);
    await page.locator(".hostbar .brand").click();
    await page.waitForURL(server.url);
    await page.locator(".nucleus").waitFor();

    await page.keyboard.press("?");
    const sheet = page.locator("dialog.key-sheet[open]");
    await sheet.locator(".key-group[data-place=composer]", { hasText: "Enter" }).filter({ hasText: "send" }).waitFor();
    await page.keyboard.press("Escape");

    await page.click(".hostbar .do-anything");
    await page.keyboard.type("zephyrine");
    await page.keyboard.press("Tab");
    await page.locator("dialog.palette li[aria-selected=true]", { hasText: "zephyrine-marker" }).waitFor();
    await page.keyboard.press("Enter");
    const result = host
      .entries("Mira")
      .find(({ entry }) => entry.type === "message" && (entry.message as any).role === "toolResult")!;
    await page.waitForURL((url) => url.pathname === "/agent/Mira" && url.searchParams.get("entry") === result.entry.id);

    await page.keyboard.press("Meta+b");
    await page.locator(".rail-strip").waitFor();
    await page.reload();
    await page.locator(".rail-strip [data-agent=Mira]").waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Fold the rail" }).count(),
      0,
      "the rail stays folded after a reload",
    );

    const strip = page.locator(".rail-strip");
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      const create = strip.getByRole("button", { name: "Start an agent" });
      const filter = strip.getByRole("button", { name: "Filter agents" });
      const background = (button: typeof create) => button.evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.equal(await background(create), "rgba(0, 0, 0, 0)", "the compact action shares its rail ground");
      assert.equal(await background(filter), await background(create));
      const center = async (selector: string) => {
        const box = (await strip.locator(selector).boundingBox())!;
        return box.x + box.width / 2;
      };
      const axis = await center(".compact-filter svg");
      for (const icon of [".roster .add svg", "[data-agent=Mira] .mark", ".archive-open svg", ".rail-toggle svg"]) {
        assert.ok(Math.abs((await center(icon)) - axis) <= 1, `${icon} centered on the strip in ${colorScheme}`);
      }
      await create.hover();
      assert.notEqual(await background(create), await background(filter));
      await page.mouse.move(0, 0);
    }
    await page.locator(".rail-strip [data-agent=Mira]").hover();
    await page.locator(".agent-card:popover-open", { hasText: "settled" }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the palette ranks a whole match first, offers Stop only for agents that work, Stop all first, and lists unsent drafts", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const scripts: Record<string, Step[]> = {
    Mira: [call("bash", { command: "until [ -f go ]; do sleep 0.05; done" }), say("Done.")],
    Sol: [say("Here.")],
  };
  const host = await startHost(stateDir, work, scriptedProvider(scripts).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Sol", message: "Be here." });
    await host.call(null, "task_create", { title: "Measure input rates" });
    await host.call(null, "task_create", { title: "Measure input rates, closed" });
    await host.call(null, "task_status", { task: 2, status: "closed", outcome: "done" });
    await send(host, "Mira", "Wait.");
    await until(() => host.state().commands.some((c) => c.trajectory === "Mira"), "Mira's command");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar .host-plate").waitFor();
    const lines = async (query: string, expected: string[]) => {
      await page.fill("dialog.palette input", query);
      for (const id of expected) await page.locator(`dialog.palette [data-line="${id}"]`).waitFor();
      return page
        .locator("dialog.palette [role=option]")
        .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.line));
    };
    await page.keyboard.press("Meta+k");
    const mir = await lines("mir", ["write:Mira", "task:1"]);
    assert.ok(mir.indexOf("write:Mira") < mir.indexOf("task:1"), `a whole match ranks above letters apart: ${mir}`);
    assert.equal(mir[0], "go:Mira");
    const stop = await lines("stop", ["stop-all", "stop:Mira"]);
    assert.deepEqual(stop.slice(0, 2), ["stop-all", "stop:Mira"], "Stop all first, then the agents that work");
    assert.ok(!stop.includes("stop:Sol"), "no Stop for an agent that does not work");
    const rates = await lines("rates", ["task:1", "task:2"]);
    assert.deepEqual(
      rates.filter((id) => id!.startsWith("task:")),
      ["task:1", "task:2"],
      "a closed task ranks after a live one",
    );
    assert.ok(!(await lines("task", ["task:1", "task:2"])).includes("task"), "no form for a new task");
    await page.keyboard.press("Escape");

    await page.evaluate((path) => (history.pushState(null, "", path), dispatchEvent(new Event("route"))), "/agent/Sol");
    const solComposer = page.locator('form.composer textarea[placeholder="Write to Sol"]');
    await solComposer.fill("Half a thought for Sol");
    await page.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("apple-pi-draft:agent:Sol") ?? "null")?.text === "Half a thought for Sol",
    );
    await page.evaluate((path) => (history.pushState(null, "", path), dispatchEvent(new Event("route"))), "/timeline");
    await page.keyboard.press("Meta+k");
    await page.locator("dialog.palette [data-line='draft:agent:Sol']", { hasText: "Half a thought for Sol" }).waitFor();
    await lines("draft", ["draft:agent:Sol"]);
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname === "/agent/Sol");
    // Closing the palette can return focus to the old page before the destination commits.
    await page.waitForFunction(() => {
      const area = document.querySelector<HTMLTextAreaElement>('form.composer textarea[placeholder="Write to Sol"]');
      return area === document.activeElement && area?.value === "Half a thought for Sol";
    });
    assert.equal(await solComposer.inputValue(), "Half a thought for Sol");
    writeFileSync(join(work, "go"), "");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("while the host does not answer, no key reaches the page and the banner, on plain ground, is what reacts", async () => {
  const host = await startHost(
    tempDir("apple-pi-state-"),
    tempDir("apple-pi-work-"),
    scriptedProvider({ Mira: [say("Here.")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Be here.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar .host-plate").waitFor();
    await host.stop();
    await server.close();
    const banner = page.locator(".downbar", { hasText: "does not answer" });
    await banner.waitFor();
    assert.equal(
      await banner.evaluate((el) => getComputedStyle(el).backgroundImage),
      "none",
      "no hatch under the banner",
    );
    for (const key of ["?", "/", "n", "f", "a", "Meta+k", "Meta+b", "Alt+Period"]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(50);
      assert.equal(
        await page.evaluate(() => document.activeElement?.matches(".downbar")),
        true,
        `${key}: the banner takes focus`,
      );
      assert.equal(await page.locator("dialog[open], .rail-strip").count(), 0, `${key}: nothing opens`);
    }
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

const isOpen = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => el.matches(":popover-open") || (el instanceof HTMLDialogElement && el.open));

test("Escape closes the topmost layer and nothing else, and focus returns to what opened it", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(join(work, "notes.txt"), "a note\n");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("bash", { command: "printf 'one\\ntwo\\nthree\\n'" }),
      call("send", { request: "human", message: "May I go on?" }),
      say("Asked."),
    ],
    Sol: [say("Here.")],
  };
  const host = await startHost(stateDir, work, scriptedProvider(scripts).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Look.");
    await host.call(null, "spawn", { name: "Sol", message: "Be here." });
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar .host-plate").waitFor();
    await page.evaluate(
      (panel) => (
        history.pushState(null, "", `/agent/Mira?panel=${encodeURIComponent(panel)}`),
        dispatchEvent(new Event("route"))
      ),
      `file:${join(work, "notes.txt")}`,
    );
    await showDetail(page, "tools");
    await page.locator(".log .tool-line[data-tool=bash] .call-open").click();
    const output = page.locator("pre[data-entry]").first();
    await output.focus();
    await page.keyboard.press("ArrowDown");
    await page.locator(".ln.picked").waitFor();

    await page.keyboard.press("n");
    await page.locator("dialog.sheet[open]").waitFor();
    await page.locator("dialog.sheet .who [data-agent=Mira]").hover();
    await page.locator(".agent-card:popover-open").waitFor();
    const escape = async () => (await page.keyboard.press("Escape"), await page.waitForTimeout(150));

    await escape();
    assert.equal(await isOpen(page, ".agent-card"), false, "1: the card closes");
    assert.equal(await isOpen(page, "dialog.sheet"), true, "1: the sheet stays");
    await escape();
    assert.equal(await isOpen(page, "dialog.sheet"), false, "2: the sheet closes");
    assert.equal(
      await page.evaluate(() => document.activeElement?.matches("pre[data-entry]")),
      true,
      "2: focus returns to the output that opened the sheet",
    );
    assert.equal(await page.locator(".ln.picked").count(), 1, "2: the picked lines stay");
    await escape();
    assert.equal(await page.locator(".ln.picked").count(), 0, "3: the picked lines clear");
    assert.ok(new URL(page.url()).searchParams.has("panel"), "3: the side panel stays");
    await escape();
    assert.equal(new URL(page.url()).searchParams.has("panel"), false, "4: the side panel closes");
    await escape();
    assert.equal(new URL(page.url()).pathname, "/agent/Mira", "5: Escape never navigates");

    const asked = page.locator(".log article.entry", { hasText: "Asked." });
    await asked.getByText("Asked.").click();
    await page.keyboard.press("Meta+k");
    await page.locator("dialog.palette[open]").waitFor();
    await escape();
    assert.equal(await isOpen(page, "dialog.palette"), false, "6: the palette closes");
    assert.match((await asked.getAttribute("class")) ?? "", /\bchosen\b/, "6: the chosen entry stays");
    await escape();
    assert.equal(
      await page.locator(".log article.entry.chosen").count(),
      0,
      "7: with no layer open, the choice clears",
    );

    await page.locator(".hostbar .host-plate").click();
    await page.locator("#host-facts:popover-open").waitFor();
    await page.locator(".rail [data-agent=Sol]").first().hover();
    await page.locator(".agent-card:popover-open").waitFor();
    await escape();
    assert.equal(await isOpen(page, ".agent-card"), false, "a card opened over a popover closes first");
    assert.equal(await isOpen(page, "#host-facts"), true, "the popover under it stays");
    await escape();
    assert.equal(await isOpen(page, "#host-facts"), false, "then the popover");
    assert.equal(
      await page.evaluate(() => document.activeElement?.matches(".host-plate")),
      true,
      "focus returns to the popover's control",
    );

    const field = page.locator("form.composer textarea");
    await field.fill("Draft for Mira ");
    await field.pressSequentially("@");
    await page.locator("#mention-list:popover-open").waitFor();
    await page.locator(".composer .recipient [data-agent=Mira]").hover();
    await page.locator(".agent-card:popover-open").waitFor();
    await escape();
    assert.equal(await isOpen(page, ".agent-card"), false, "the card, opened last, closes first");
    assert.equal(await isOpen(page, "#mention-list"), true, "the typeahead stays while the card closes");
    await escape();
    assert.equal(await isOpen(page, "#mention-list"), false, "then the typeahead");
    assert.equal(
      await page.evaluate(() => document.activeElement?.matches("form.composer textarea")),
      true,
      "the field keeps focus",
    );
    await escape();
    assert.equal(
      await page.evaluate(() => document.activeElement?.matches("form.composer textarea")),
      false,
      "then the field is left",
    );
    assert.equal(await field.inputValue(), "Draft for Mira @", "the draft is kept");
    assert.equal(new URL(page.url()).pathname, "/agent/Mira");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("search pages through older matches, folds repeated sentences and opens an output line", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const pings: Step[] = Array.from({ length: 55 }, () => call("bash", { command: "echo zephyr-ping" }));
  const host = await startHost(
    stateDir,
    tempDir("apple-pi-work-"),
    scriptedProvider({ Mira: [...pings, call("bash", { command: "printf 'alpha\\nzephyr-line\\n'" }), say("Done.")] })
      .faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Ping.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator(".hostbar .host-plate").waitFor();
    await page.keyboard.press("Meta+k");
    await page.keyboard.type("zephyr-ping");
    await page.keyboard.press("Tab");
    const more = page.locator("dialog.palette [data-line=more]");
    await more.filter({ hasText: "60 older matches · show more" }).waitFor();
    assert.match(await page.locator(".palette-status").innerText(), /^110 entries/);
    const ping = page
      .locator("dialog.palette [role=option]", { hasText: "zephyr-ping" })
      .filter({ hasNotText: "echo" });
    assert.equal(await ping.count(), 1, "the same sentence from one agent is one row");
    await ping.locator(".times", { hasText: "25 times" }).waitFor();
    await more.click();
    await more.filter({ hasText: "10 older matches" }).waitFor();
    await ping.locator(".times", { hasText: "50 times" }).waitFor();

    await page.fill("dialog.palette input", "zephyr-line");
    await page.locator("dialog.palette li[aria-selected=true]", { hasText: "zephyr-line" }).waitFor();
    await page.keyboard.press("Enter");
    await page.waitForURL(
      (url) =>
        url.pathname === "/agent/Mira" && url.searchParams.get("line") === "stdout:2" && url.searchParams.has("entry"),
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("at narrow widths the page is the current view, the rail is a drawer and stored widths never squeeze the record", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  writeFileSync(join(work, "notes.txt"), "a note\n");
  const host = await startHost(
    stateDir,
    work,
    scriptedProvider({
      Mira: [call("send", { request: "human", message: "May I go on?" }), say("Asked.")],
      Sol: [say("Here.")],
    }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Ask.");
    await host.call(null, "spawn", { name: "Sol", message: "Be here." });
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 420, height: 860 } });
    await page.goto(server.launchAt("/floor"));
    await page.locator(".hostbar .host-plate").waitFor();
    await page.locator(".desk").first().waitFor();
    assert.equal(await page.locator(".rail").isVisible(), false, "the rail is closed");
    assert.equal(await page.locator(".needs").first().isVisible(), false, "Needs You does not stack above the floor");
    assert.ok((await page.locator(".desk").first().boundingBox())!.y < 300, "the first desk starts near the top");
    // Unread replies arrive separately from the waiting request. Check the settled bar, not the gap before the bell loads.
    await page.getByRole("button", { name: "Notifications · 2 unread replies" }).waitFor();
    for (const control of [
      ".hostbar .drawer-open",
      ".hostbar .needs-tile",
      ".hostbar .stop-all button",
      ".hostbar .host-plate",
    ]) {
      const box = (await page.locator(control).boundingBox())!;
      assert.ok(
        box.height >= 40 && box.width >= 40 && box.x + box.width <= 420,
        `${control} is a touch target inside the bar: ${JSON.stringify(box)}`,
      );
    }
    const opener = page.locator(".hostbar .drawer-open");
    assert.equal(await page.locator(".hostbar .needs-tile b").innerText(), "1");
    assert.deepEqual((await page.locator(".hostbar").innerText()).match(/\d+/g), ["1", "2"], "each count appears once");
    assert.equal(await page.locator(".hostbar .host-plate .hn").isVisible(), false, "the host is its state dot");
    for (const child of await page.locator(".hostbar > *").all()) {
      const box = await child.boundingBox();
      if (box)
        assert.ok(box.x + box.width <= 420, `nothing in the bar runs off the right edge: ${JSON.stringify(box)}`);
    }

    await opener.click();
    await page.locator(".rail").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.locator(".rail").waitFor({ state: "hidden" });
    assert.equal(
      await page.evaluate(() => document.activeElement?.matches(".drawer-open")),
      true,
      "focus returns to the drawer control",
    );

    await opener.click();
    await page.locator(".rail [data-agent=Sol]").first().click();
    await page.waitForURL((url) => url.pathname === "/agent/Sol");
    await page.locator(".rail").waitFor({ state: "hidden" });

    await page.locator(".hostbar .needs-tile").click();
    await page.locator("dialog.sheet[open]").waitFor();
    await page.keyboard.press("Escape");

    await page.evaluate(() => localStorage.setItem("apple-pi-layout", JSON.stringify({ rail: 900, panel: 900 })));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(
      `${new URL(server.url).origin}/agent/Mira?panel=${encodeURIComponent(`file:${join(work, "notes.txt")}`)}`,
    );
    await page.locator(".panel").waitFor();
    for (const [width, minimum] of [
      [1440, 384],
      [1100, 384],
      [820, 287],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      const main = (await page.locator(".main").boundingBox())!;
      assert.ok(main.width >= minimum, `at ${width} the record keeps its minimum: ${main.width}`);
      assert.ok((await page.locator(".panel").boundingBox())!.width >= 240, "the side panel remains readable");
    }
    assert.deepEqual(
      await page.evaluate(() => JSON.parse(localStorage.getItem("apple-pi-layout")!)),
      { rail: 900, panel: 900 },
      "the stored widths stay",
    );

    await page.setViewportSize({ width: 1440, height: 900 });
    const even = page.getByRole("button", { name: "Even split" });
    await even.click();
    const edge = page.getByRole("separator", { name: "Side panel width" });
    const displayed = Math.round((await page.locator(".panel").boundingBox())!.width);
    await edge.press("ArrowRight");
    assert.equal(Math.round((await page.locator(".panel").boundingBox())!.width), displayed - 16);
    assert.equal(await even.getAttribute("aria-pressed"), "false", "resizing starts from the displayed split");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

// The keys sheet lists KEYS; a key printed anywhere else must come from KEYS too, or the two drift apart.
const printsKeysItself = (source: string) => [...source.matchAll(/<(span|kbd)[^>]*className="kbd"[^>]*>/g)].length;
const chrome = ["shell.tsx", "layout.tsx", "card.tsx", "palette.tsx", "composer.tsx", "sheet.tsx", "main.tsx"];
const others = readdirSync(join(import.meta.dirname, "../src/ui"), { recursive: true })
  .map(String)
  .filter((file) => file.endsWith(".tsx") && file !== "keys.tsx" && !chrome.includes(file));
const source = (file: string) => readFileSync(join(import.meta.dirname, "../src/ui", file), "utf8");

// Inspect runtime object properties, not type annotations or function parameters.
// A conditional binding may be absent, but any binding it supplies must come from KEYS.
function fromKeys(value: Expression): boolean {
  if (value.type === "ConditionalExpression") return fromKeys(value.consequent) && fromKeys(value.alternate);
  if (value.type === "Identifier") return value.name === "undefined";
  if (value.type !== "MemberExpression") return false;
  let root = value.object;
  while (root.type === "MemberExpression") root = root.object;
  return root.type === "Identifier" && root.name === "KEYS";
}

function checkPaletteBindings() {
  const text = source("palette.tsx");
  const parsed = parseSync("palette.tsx", text);
  assert.deepEqual(parsed.errors, []);
  const bindings: Expression[] = [];
  new Visitor({
    ObjectExpression(node) {
      // Palette lines have a group; KeyboardEvent options also use a key but do not print one.
      if (!node.properties.some((p) => p.type === "Property" && p.key.type === "Identifier" && p.key.name === "group"))
        return;
      for (const property of node.properties) {
        if (property.type !== "Property") continue;
        const key = property.key;
        if ((key.type === "Identifier" && key.name === "key") || (key.type === "Literal" && key.value === "key"))
          bindings.push(property.value);
      }
    },
  }).visit(parsed.program);
  assert.ok(bindings.length > 0, "palette lines declare runtime key bindings");
  for (const value of bindings)
    assert.ok(fromKeys(value), `a palette line's key comes from KEYS: ${text.slice(value.start, value.end)}`);
}

test("every key the chrome prints comes from KEYS", () => {
  for (const file of chrome)
    assert.equal(printsKeysItself(source(file)), 0, `${file} prints a key without Kbd or KeyHint`);
  checkPaletteBindings();
});

test("every key the other places print comes from KEYS", () => {
  const offenders = others.filter((file) => printsKeysItself(source(file)) > 0);
  assert.deepEqual(offenders, []);
});

test("mobile composer and navigation fit the visible viewport even when the keyboard reduces it", async () => {
  const { faux } = scriptedProvider({ Mira: [say("Ready to chat."), say("Received.")] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Hello");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    // Chromium device emulation has no OS keyboard. Simulate the visual viewport geometry
    // independently of the layout viewport, as mobile Safari does on keyboard opening.
    await page.addInitScript(() => {
      const v = new EventTarget() as EventTarget & { height: number; offsetTop: number; scale: number };
      Object.assign(v, { height: 744, offsetTop: 0, scale: 1 });
      Object.defineProperty(window, "visualViewport", { value: v });
    });
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    await page.goto(`${new URL(server.url).origin}/agent/Mira`);
    const sendButton = page.locator(".composer .send");
    await sendButton.waitFor();
    const visible = async (selector: string, top: number, bottom: number) => {
      const box = await page.locator(selector).boundingBox();
      assert.ok(
        box && box.y >= top - 1 && box.y + box.height <= bottom + 1,
        `${selector} fits ${top}–${bottom}: ${JSON.stringify(box)}`,
      );
    };
    await visible(".hostbar", 0, 744);
    await visible(".composer .send", 0, 744);
    await page.locator(".composer textarea").fill("A mobile message");
    await page.evaluate(() => {
      Object.assign(window.visualViewport!, { height: 400, offsetTop: 90 });
      window.visualViewport!.dispatchEvent(new Event("resize"));
    });
    await visible(".hostbar", 90, 490);
    await visible(".composer .send", 90, 490);
    await sendButton.click();
    await settled(host);
    await page.evaluate(() => {
      Object.assign(window.visualViewport!, { height: 744, offsetTop: 0 });
      window.visualViewport!.dispatchEvent(new Event("resize"));
    });
    await visible(".hostbar", 0, 744);
    await visible(".composer .send", 0, 744);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
