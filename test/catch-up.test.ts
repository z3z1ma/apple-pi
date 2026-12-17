import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { openStore, queryReadOnly } from "../src/store.ts";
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
  until,
} from "./harness.ts";

test("work_returns follows completion order across ties and old dispatches, skips silent waits, bounds previews", () => {
  const path = join(tempDir("return-db-"), "workspace.db");
  const store = openStore(path);
  const db = new DatabaseSync(path);
  try {
    db.exec(`INSERT INTO trajectories(id,name,cwd,created_at) VALUES ('a','Ada','/','2026-01-01');
      INSERT INTO hosts(id,hostname,pid,state_dir,started_at) VALUES ('host','local',1,'/','2026-01-01');
      INSERT INTO messages(id,sender_id,kind,body,created_at) VALUES
        (1,NULL,'message','human','2026-01-01'), (2,'a','message','peer','2026-01-01'),
        (3,NULL,'note','service','2026-01-01'), (4,'a','watcher','monitor','2026-01-01');`);
    for (let id = 1; id <= 28; id++) {
      db.prepare(
        `INSERT INTO coordination_runs(id,trajectory_id,host_id,start_seq,wake_ids,started_at,ended_at) VALUES (?,'a','host',0,'[1,2]','2026-01-01',?)`,
      ).run(id, new Date(id === 1 ? "2026-01-03" : "2026-01-02").toISOString());
      db.prepare(`INSERT INTO run_completions VALUES (?,'suspended','null',null,?)`).run(
        id,
        JSON.stringify(id === 28 ? {} : { message: "x".repeat(500) }),
      );
    }
    assert.equal(store.catchUpSummary(0, 0).count, 27);
    assert.equal(store.catchUpSummary(Date.parse("2026-01-02"), 25).count, 3);
    db.exec(`UPDATE coordination_runs SET wake_ids='[2,3,4]' WHERE id=27;
      UPDATE coordination_runs SET wake_ids='[]' WHERE id=26`);
    assert.equal(store.catchUpSummary(0, 0).count, 25);
    assert.equal(store.catchUpSummary(Date.parse("2026-01-02"), 25).count, 1);
    assert.ok(store.workReturn(27));
    assert.equal(store.catchUpSummary(0, 0).latest, 1);
    const page = store.workReturns();
    assert.equal(page.rows[1]?.run_id, 25);
    assert.equal(page.rows[0]?.run_id, 1);
    assert.equal(page.rows[0]?.body.length, 480);
    assert.equal(store.workReturn(1)?.body.length, 500);
    assert.equal(page.rows.length, 24);
    assert.equal(page.more, true);
    const tail = store.workReturns(page.rows.at(-1)?.run_id);
    assert.deepEqual(
      tail.rows.map((r) => r.run_id),
      [2],
    );
    assert.equal(tail.more, false);
    assert.deepEqual(queryReadOnly(path, "SELECT count(*) FROM work_returns").rows, [[27]]);
  } finally {
    db.close();
    store.close();
  }
});

test("Bell opens replies in place, shares read state with Catch up, and keeps evidence and exact entry links", async () => {
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", { command: "true", expect: "failure" }),
      say("The **reproducer** passed."),
      say("Internal follow-up"),
      say("One more result"),
    ],
    Ada: [call("exit", { message: "Measured startup", result: { ms: 310 } })],
  });
  const host = await startHost(tempDir("return-state-"), tempDir("return-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Run the reproducer");
    await settled(host);
    await host.call(null, "spawn", { name: "Ada", message: "Measure startup" });
    await settled(host);
    const [ada, mira] = host.store.workReturns().rows;
    assert.equal(mira?.surprises, 1);
    assert.ok(ada?.entry_id && mira.entry_id);
    const page = await browser.newPage({ viewport: { width: 1300, height: 860 } });
    page.setDefaultTimeout(7000);
    await page.goto(server.launch());
    await page.locator(".catch-count", { hasText: "2" }).waitFor();
    const bell = page.locator(".notification-bell");
    const url = page.url();
    const box = page.locator("#notification-inbox");
    await bell.click();
    await box.getByText("Measured startup").click();
    await box.getByRole("textbox", { name: "Reply to Ada" }).waitFor();
    assert.equal(page.url(), url);
    await bell.locator("b", { hasText: "1" }).waitFor();
    await box.getByText("Expand").click();
    await box.waitFor({ state: "hidden" });
    const brief = page.locator(".view .catch-up");
    await brief.getByText("Details", { exact: true }).click();
    await brief.getByText("Structured result").click();
    await brief.getByText(/310/).waitFor();
    await brief.getByText("← Catch up").click();
    await brief.getByRole("button", { name: "Select replies" }).click();
    await brief.getByRole("checkbox").first().check();
    await brief.getByRole("checkbox").last().check();
    await brief.getByText("Attach 2 to draft").click();
    for (const row of [ada, mira])
      await page.locator(`form.composer [data-ref="entry:${row.trajectory_id}/${row.entry_id}"]`).first().waitFor();
    await bell.click();
    await box.getByText("Mark all as read").click();
    await box.getByText("You’re all caught up").waitFor();
    await page.keyboard.press("Escape");
    await brief.getByText("You’re all caught up").waitFor();
    await page.reload();
    await brief.getByText("You’re all caught up").waitFor();
    const thread = brief.locator(".feed-thread", { hasText: "Mira" });
    await thread.getByText("reproducer", { exact: true }).waitFor();
    await thread.getByText("Details", { exact: true }).click();
    await brief.getByText(/expected failure · exit 0/).waitFor();
    await host.call("Ada", "send", { to: ["Mira"], wake: true, message: "Check internally" });
    await settled(host);
    assert.equal(host.store.workReturns().rows.length, 2);
    assert.deepEqual(host.store.catchUpSummary(Date.parse(ada.ended_at), ada.run_id), { count: 0, latest: ada.run_id });
    await send(host, "Mira", "Continue");
    await settled(host);
    await page.locator(".catch-count", { hasText: "1" }).waitFor();
    await brief.getByRole("button", { name: "↑ New replies" }).click();
    await thread.getByText("One more result").waitFor();
    assert.equal(await brief.locator(".feed-thread").count(), 2);
    await thread.getByText("1 earlier reply").waitFor();
    await thread.getByText("Details", { exact: true }).click();
    await brief.getByRole("region", { name: "Human wake messages" }).getByText("Continue").waitFor();
    await thread.getByText("Open chat", { exact: false }).click();
    await page.waitForURL(new RegExp(`/agent/${mira.trajectory_id}`));
    await page.locator(".prose").getByText("One more result", { exact: true }).first().waitFor();
  } finally {
    await browser.close();
    await server.close();
  }
});

test("Catch up shows an agent-designed result with the original reply's interactive identity; receipt views stay read-only", async () => {
  const view = (elements: object) => "```view\n" + JSON.stringify({ root: "card", elements }) + "\n```";
  const chart = view({
    card: {
      type: "Chart",
      props: {
        title: "Cold start",
        mark: "bar",
        rows: [
          { version: "Before", ms: 420 },
          { version: "After", ms: 310 },
        ],
        x: "version",
        y: "ms",
      },
    },
  });
  const next = view({
    card: {
      type: "Choice",
      props: {
        question: "What should I measure next?",
        options: [
          { id: "warm", label: "Warm start" },
          { id: "memory", label: "Memory" },
        ],
      },
      on: { select: { action: "choose" } },
    },
  });
  const { faux } = scriptedProvider({
    Mira: [say(`## Startup fell by 110 ms\n\n${chart}\n\n${next}`)],
    Ada: [call("exit", { message: `Timing receipt\n\n${chart}\n\n${next}` })],
  });
  const host = await startHost(tempDir("card-state-"), tempDir("card-work-"), faux);
  await send(host, "Mira", "Compare startup.");
  await settled(host);
  await host.call(null, "spawn", { name: "Ada", message: "Check timing." });
  await settled(host);
  const [ada, mira] = host.store.workReturns().rows;
  assert.equal(ada!.presentation, 1);
  assert.equal(host.store.workReturn(ada!.run_id)?.replyEntry, null);
  assert.equal(host.store.workReturn(mira!.run_id)?.replyEntry, mira!.entry_id);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1250, height: 880 } });
  page.setDefaultTimeout(12000);
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Catch up", exact: true }).click();
  const brief = page.locator(".view .catch-up");
  const inbox = page.locator("#notification-inbox");
  await page.locator(".notification-bell").click();
  await inbox.locator(".catch-row", { hasText: "Mira" }).click();
  await inbox.locator("figure").waitFor();
  await inbox.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished));
  });
  if (process.env.APPLE_PI_SHOTS) await inbox.screenshot({ path: join(process.env.APPLE_PI_SHOTS, "bell-view.png") });
  await page.setViewportSize({ width: 390, height: 670 });
  assert.ok(
    await inbox.evaluate(
      (el) =>
        el.getBoundingClientRect().right <= innerWidth &&
        el.getBoundingClientRect().bottom <= innerHeight &&
        el.scrollWidth <= el.clientWidth,
    ),
  );
  await page.setViewportSize({ width: 1250, height: 880 });
  await inbox.getByText("Expand").click();
  await brief.locator("figure").waitFor();
  if (process.env.APPLE_PI_SHOTS) {
    await page.evaluate(() => document.fonts.ready);
    await brief.screenshot({ path: join(process.env.APPLE_PI_SHOTS, "catch-up-view.png") });
  }
  await brief.getByText("← Catch up").click();
  const authored = brief.getByRole("article", { name: "Reply from Mira" });
  await authored.locator(".tile-press", { hasText: "Warm start" }).click();
  await authored.getByText("You chose warm").waitFor();
  await authored.getByText("Open chat", { exact: false }).click();
  await page.locator(".log .inline-view .seal", { hasText: "You chose warm" }).waitFor();
  await page.getByRole("button", { name: "Catch up", exact: true }).click();
  await brief.getByRole("article", { name: "Reply from Ada" }).getByText("Timing receipt").waitFor();
  await brief.locator("[inert] figure").waitFor();
  await page.goto(new URL(`/catch-up?result=${mira!.run_id}&safe=1`, server.url).href);
  await brief.getByText("Enable all views and reload").first().waitFor();
  assert.equal(await brief.locator("figure").count(), 0);
});

test("Catch up lists long questions and replies without native button chrome, raw links or clipping", async () => {
  const request =
    "Can we ship on Thursday? The [release checklist](https://example.org/review/very-long-id) still shows two outstanding items. The last build is ready to review, but the mobile screenshots need another pass.";
  const long =
    "The import now preserves **all custom fields**. Existing contacts are matched by address rather than display name, so importing the same file twice no longer creates duplicate accounts. The [migration report](https://example.org/report) includes the record counts and a list of skipped rows.";
  const { faux } = scriptedProvider({
    Mira: [say(long)],
    Lin: [
      call("send", { request: "human", message: request }),
      say("The release notes are ready. I left two questions in the [checklist](https://example.org/review)."),
    ],
    Eve: [
      call("bash", { command: "true", expect: "failure" }),
      say("The empty file passed validation. The parser treats it as a table with zero rows."),
    ],
    Ada: [
      say(
        'Cold startup fell from 420 ms to 310 ms. Warm starts were unchanged.\n\n```view\n{"root":"v","elements":{"v":{"type":"Text","props":{"text":"Cold start improved by 26%."}}}}\n```',
      ),
    ],
  });
  const host = await startHost(tempDir("list-state-"), tempDir("list-work-"), faux);
  for (const name of ["Lin", "Eve", "Ada", "Mira"]) {
    if (name === "Mira") await send(host, name, "Import the sample file");
    else await host.call(null, "spawn", { name, message: "Check the release" });
    await settled(host);
  }
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1728, height: 1117 } });
  page.setDefaultTimeout(12000);
  const url = new URL(server.launch());
  url.pathname = "/catch-up";
  await page.goto(url.href);
  const brief = page.locator(".view .catch-up");
  await brief.getByText("all custom fields", { exact: true }).waitFor();
  await brief.locator(".feed-need-body").getByRole("link", { name: "release checklist" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const inbox = page.locator("#notification-inbox");
  await page.locator(".notification-bell").click();
  await inbox.getByText(/The release checklist still/).waitFor();
  if (process.env.APPLE_PI_SHOTS) {
    await inbox.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
    });
    await inbox.screenshot({ path: join(process.env.APPLE_PI_SHOTS, "bell.png") });
  }
  await inbox.getByText(/The release checklist still/).click();
  await page.locator("dialog.sheet[open]").waitFor();
  await inbox.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await page.locator("dialog.sheet").waitFor({ state: "hidden" });
  assert.doesNotMatch(await brief.innerText(), /https:|\*\*|```/);
  for (const width of [1200, 390]) {
    await brief.evaluate((el, width) => {
      el.style.width = `${width}px`;
      el.style.height = "880px";
    }, width);
    const body = brief.locator(".feed-body .prose").first();
    assert.match(await body.innerText(), /list of skipped rows/);
    assert.equal(await body.getByRole("link", { name: "migration report" }).count(), 1);
    assert.ok(
      await body.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1),
    );
    assert.ok(await brief.locator(".catch-scroll").evaluate((el) => el.scrollWidth === el.clientWidth));
    if (process.env.APPLE_PI_SHOTS)
      await brief.screenshot({
        animations: "disabled",
        path: join(process.env.APPLE_PI_SHOTS, `catch-list-${width}.png`),
      });
  }
});

test("Bell lets me respond to the original agent without leaving my work", async () => {
  const { faux } = scriptedProvider({ Mira: [say("The draft is ready"), say("Updated as requested")] });
  const host = await startHost(tempDir("bell-state-"), tempDir("bell-work-"), faux);
  await send(host, "Mira", "Draft an example");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1150, height: 780 } });
  page.setDefaultTimeout(7000);
  await page.goto(server.launch());
  const bell = page.locator(".notification-bell");
  const box = page.locator("#notification-inbox");
  await bell.click();
  await box.getByText("The draft is ready").click();
  const reply = box.getByRole("textbox");
  await reply.fill("Please update it");
  await page.keyboard.press("Escape");
  await box.waitFor({ state: "hidden" });
  await bell.click();
  await box.getByText("The draft is ready").click();
  assert.equal(await reply.inputValue(), "Please update it");
  await reply.press("Enter");
  await box.getByText("Sent", { exact: true }).waitFor();
  await settled(host);
  await box.getByText("← Notifications").click();
  await box.getByText("Updated as requested").click();
  await box.getByText("Open chat", { exact: false }).click();
  await page.locator(".log").getByText("Please update it", { exact: false }).first().waitFor();
});

test("A wait is silent, its resumed answer notifies once and reading the chat clears it", async () => {
  const { faux } = scriptedProvider({
    Mira: [call("select", { timeout_ms: 100 }), call("select", { timeout_ms: 100 }), say("Here is the answer")],
  });
  const host = await startHost(tempDir("bell-resume-"), tempDir("bell-project-"), faux);
  await send(host, "Mira", "Please wait and answer");
  await until(() => host.store.workReturn(3), "resumed reply", 4000);
  await settled(host);
  assert.deepEqual(
    host.store.workReturns().rows.map((r) => r.body),
    ["Here is the answer"],
  );
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage();
  page.setDefaultTimeout(5000);
  const url = new URL(server.launch());
  url.pathname = "/agent/Mira";
  await page.goto(url.href);
  await page.locator(".log .prose").getByText("Here is the answer").first().waitFor();
  await page.locator(".catch-count", { hasText: "0" }).waitFor();
  assert.equal(host.store.catchUpSummary(0, 0).count, 0);
});

test("Catch up reads only visible replies, keeps them in place and sends follow-ups without leaving the feed", async () => {
  const chart =
    "```view\n" +
    JSON.stringify({
      root: "speed",
      elements: {
        speed: {
          type: "Chart",
          props: {
            title: "Cold start · milliseconds",
            mark: "bar",
            rows: [
              { build: "Baseline", ms: 420 },
              { build: "Cache", ms: 355 },
              { build: "Lazy loading", ms: 310 },
            ],
            x: "build",
            y: "ms",
          },
        },
      },
    }) +
    "\n```";
  const { faux } = scriptedProvider({
    Mira: [
      say("Baseline was 420 ms. I’ll compare both changes."),
      say(
        `## Cold starts are 26% faster\n\nLoading the editor on demand cut **110 ms** from startup. It beat the cache alone by 45 ms, without changing warm starts.\n\n${chart}\n\nI’d ship lazy loading first and keep the cache out of this release.`,
      ),
      say("I’ll run the mobile comparison."),
    ],
    Lin: [
      say(
        "The **release checklist** is ready. All 18 browser tests passed, including the new regression test for imported contacts.",
      ),
    ],
    Ada: [say("The migration preserved all 2,048 contacts. Three duplicate addresses were merged.")],
  });
  const host = await startHost(tempDir("feed-state-"), tempDir("feed-work-"), faux);
  await send(host, "Mira", "Measure the baseline");
  await settled(host);
  for (const name of ["Ada", "Lin"]) {
    await host.call(null, "spawn", { name, message: "Check the release" });
    await settled(host);
  }
  await send(host, "Mira", "Compare the two options");
  await settled(host);
  const server = await serve(host, 0, () => {});
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1700, height: 1150 } });
  page.setDefaultTimeout(7000);
  const url = new URL(server.launch());
  url.pathname = "/catch-up";
  await page.goto(url.href);
  const feed = page.locator(".view .catch-up");
  const top = feed.locator(".feed-thread").first();
  await top.locator("figure").waitFor();
  await top.getByText("1 earlier reply · 1 unread").waitFor();
  assert.equal(await feed.locator(".feed-thread").count(), 3);
  await page.evaluate(() => document.fonts.ready);
  if (process.env.APPLE_PI_SHOTS) await feed.screenshot({ path: join(process.env.APPLE_PI_SHOTS, "feed.png") });
  await feed.evaluate((el) => {
    el.style.height = "410px";
  });
  await until(() => host.store.catchUpSummary(0, 0).count === 3, "only the first response is visible", 4000);
  await top.locator("figure").waitFor();
  await top.locator(".feed-history summary").click();
  const first = top.getByText("Baseline was 420 ms.", { exact: false });
  await first.scrollIntoViewIfNeeded();
  await until(() => !host.store.workReturns().rows.at(-1)!.unread, "opened earlier reply is now visible", 4000);
  const reply = top.getByRole("textbox", { name: "Reply to Mira" }).first();
  await reply.fill("Check mobile too");
  await reply.press("Enter");
  await top.getByText("Sent", { exact: true }).waitFor();
  await feed.getByText("↑ New replies").waitFor();
  await first.waitFor();
  assert.equal(new URL(page.url()).pathname, "/catch-up");
  await feed.getByText("↑ New replies").click();
  await top.getByText("I’ll run the mobile comparison.").waitFor();
});
