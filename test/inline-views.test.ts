import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { validateInstrument } from "../src/instruments/validate.ts";
import {
  call,
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
  type Step,
} from "./harness.ts";

const shots = process.env.APPLE_PI_SHOTS;
const fence = (spec: unknown) => "```view\n" + JSON.stringify(spec, null, 2) + "\n```";

const question = {
  root: "q",
  elements: {
    q: {
      type: "Choice",
      props: {
        question: "Which parser first?",
        options: [
          { id: "rewrite", label: "Rewrite it" },
          { id: "patch", label: "Patch it" },
          { id: "later", label: "Neither yet" },
        ],
      },
      on: { select: { action: "choose" } },
    },
  },
};

const brief = {
  root: "form",
  state: { goal: "" },
  elements: {
    form: { type: "Form", props: { title: "Brief", submit: "Put it in my answer" }, children: ["goal"] },
    goal: { type: "TextInput", props: { label: "Goal", value: { $bindState: "/goal" }, required: true } },
  },
};

const spend = {
  root: "s",
  elements: {
    s: { type: "Stack", props: {}, children: ["chart", "table"] },
    chart: {
      type: "Chart",
      props: {
        title: "parse time by fixture",
        mark: "bar",
        rows: [
          { fixture: "small", ms: 12 },
          { fixture: "medium", ms: 48 },
          { fixture: "large", ms: 131 },
        ],
        x: "fixture",
        y: "ms",
      },
    },
    table: {
      type: "Table",
      props: {
        columns: ["fixture", { label: "ms", format: "number" }],
        rows: [
          { fixture: "small", ms: 12 },
          { fixture: "medium", ms: 48 },
          { fixture: "large", ms: 131 },
        ],
      },
    },
  },
};

const approve = {
  root: "b",
  elements: {
    b: {
      type: "Button",
      props: { label: "Approve" },
      on: {
        press: {
          action: "propose",
          params: { operation: "link", params: { from: "human", relation: "approves", to: "task:1" } },
        },
      },
    },
  },
};

async function workspace(
  scripts: Record<string, Step[]>,
  run: (ctx: {
    page: import("playwright-core").Page;
    origin: string;
    db: (query: string) => any[][];
    host: Awaited<ReturnType<typeof startHost>>;
  }) => Promise<void>,
) {
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider(scripts).faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(server.launchAt("/floor"));
  await page.locator(".hostbar").waitFor();
  await run({ page, origin: new URL(server.url).origin, db: (query) => rows(stateDir, query), host });
}

test("the checker refuses data and live components in a view written in a message, with a sentence that says why", () => {
  const written = validateInstrument(
    JSON.stringify({ root: "a", data: { n: { sql: "SELECT 1" } }, elements: { a: { type: "Agents", props: {} } } }),
    true,
  );
  assert.deepEqual(written.ok ? [] : written.errors, [
    "data: a view in a message shows what was written; live data needs a view file",
    "a: Agents reads the live workspace, which needs a view file",
  ]);
  assert.ok(validateInstrument(JSON.stringify(question), true).ok);
});

test("a view block in an agent's answer is drawn in place on the floor and in the record; a choice is the human's link to the entry with the option, its author gets it, and Needs you shows it only until then", () =>
  workspace(
    {
      Mira: [
        say(`Two ways forward.\n\n${fence(question)}\n\nAnd a measure:\n\n${fence(spend)}\n\nI wait for your pick.`),
      ],
    },
    async ({ page, origin, db, host }) => {
      await send(host, "Mira", "Go.");
      await settled(host);
      const entry = host.entries("Mira").findLast(({ entry }) => (entry as any).message?.role === "assistant")!
        .entry.id;

      await page.locator('nav .need[data-kind="Choose"]').waitFor();
      await page.locator('.desk[data-name="Mira"] .inline-view .tile-press', { hasText: "Rewrite it" }).waitFor();

      await page.goto(`${origin}/agent/Mira`);
      const log = page.locator(".log");
      await log.locator(".inline-view .tile-press", { hasText: "Patch it" }).waitFor();
      await log.locator(".inline-view figure").first().waitFor();
      assert.equal(await log.locator(".inline-view").count(), 2);
      assert.match(
        await log.innerText(),
        /Two ways forward\.[\s\S]*And a measure:[\s\S]*I wait for your pick\./,
        "the prose around the blocks stays in place",
      );
      if (shots) {
        await page.setViewportSize({ width: 1440, height: 1200 });
        for (const scheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme: scheme });
          await log.getByText("Two ways forward.").evaluate((el) => el.scrollIntoView({ block: "start" }));
          await page.screenshot({ path: join(shots, `record-inline-${scheme}.png`) });
        }
        await page.emulateMedia({ colorScheme: "light" });
      }

      await log.locator(".inline-view .tile-press", { hasText: "Patch it" }).click();
      await log.locator(".inline-view .seal", { hasText: "You chose patch" }).waitFor();
      assert.deepEqual(db("SELECT from_ref, relation, to_ref, author_id FROM links WHERE relation = 'chose'"), [
        ["human", "chose", `entry:Mira/${entry}#view=1&option=patch`, null],
      ]);
      const [body, wake] = db(
        `SELECT m.body, d.wake FROM messages m JOIN deliveries d ON d.message_id = m.id JOIN trajectories t ON t.id = d.trajectory_id WHERE t.name = 'Mira' AND m.body LIKE 'Chose %'`,
      )[0]!;
      assert.equal(body, `Chose Patch it (option patch): entry:Mira/${entry}#view=1&option=patch`);
      assert.equal(wake, 0, "the author gets it without being woken");
      await page.locator('nav .need[data-kind="Choose"]').waitFor({ state: "detached" });
    },
  ));

test("a request to the human whose body holds a Form shows it in Needs you with real inputs; submitting drafts the answer to the sender", () =>
  workspace(
    { Mira: [call("send", { request: "human", message: `I need a brief.\n\n${fence(brief)}` }), say("Asked.")] },
    async ({ page, db, host }) => {
      await send(host, "Mira", "Ask me.");
      await settled(host);
      const [request] = db("SELECT id FROM messages WHERE is_request")[0]!;
      await page.locator('nav .need[data-kind="Answer"]').click();
      const sheet = page.locator("dialog.sheet[open]");
      await sheet.locator(".inline-view form.view-form").waitFor();
      await sheet.getByLabel("Goal").fill("A parser that never throws");
      await sheet.getByRole("button", { name: "Put it in my answer" }).click();
      await sheet.waitFor({ state: "detached" });
      await page.locator(".composer .answering", { hasText: "answers request" }).waitFor();
      const field = page.locator(".composer textarea");
      assert.match(await field.inputValue(), /Brief\n\n- Goal: A parser that never throws/);
      await page.locator(".composer .send").click();
      await until(() => db(`SELECT count(*) FROM messages WHERE answers = ${request}`)[0]![0] === 1, "the answer");
      const [answer, to] = db(
        `SELECT m.body, t.name FROM messages m JOIN deliveries d ON d.message_id = m.id JOIN trajectories t ON t.id = d.trajectory_id WHERE m.answers = ${request}`,
      )[0]!;
      assert.match(answer, /- Goal: A parser that never throws/);
      assert.equal(to, "Mira");
    },
  ));

test("a block the checker refuses shows as code with its errors and its author learns of them without waking; an unclosed block shows as code with no error", () =>
  workspace(
    {
      Mira: [
        say(
          `Here:\n\n${fence({ root: "a", data: { n: { sql: "SELECT 1" } }, elements: { a: { type: "Text", props: { text: "hi" } } } })}\n\nAnd half of one:\n\n\`\`\`view\n{"root": "a",`,
        ),
      ],
    },
    async ({ page, origin, db, host }) => {
      await send(host, "Mira", "Go.");
      await settled(host);
      await page.goto(`${origin}/agent/Mira`);
      const log = page.locator(".log");
      await log.locator(".view-error", { hasText: "live data needs a view file" }).waitFor();
      assert.equal(await log.locator(".view-error").count(), 1, "the unclosed block shows no error");
      assert.equal(await log.locator(".inline-view").count(), 0);
      assert.equal(
        await log.locator(".output", { hasText: '{"root": "a",' }).count(),
        1,
        "the unclosed block is its code",
      );
      const facts = await until(() => {
        const found = db(
          "SELECT m.body, d.wake FROM messages m JOIN deliveries d ON d.message_id = m.id WHERE m.kind = 'note' AND m.body LIKE 'The view entry:Mira/%'",
        );
        return found.length ? found : undefined;
      }, "the author's fact");
      assert.equal(facts.length, 1);
      assert.match(
        facts[0]![0],
        /cannot be shown on the human's page: data: a view in a message shows what was written; live data needs a view file/,
      );
      assert.equal(facts[0]![1], 0, "not woken");
    },
  ));

test("an act proposed from a view block waits in the composer and is done only when the human commits it, linked to the entry", () =>
  workspace({ Mira: [say(`Approve?\n\n${fence(approve)}`)] }, async ({ page, origin, db, host }) => {
    await host.call(null, "task_create", { title: "Ship the parser" });
    await send(host, "Mira", "Go.");
    await settled(host);
    const entry = host.entries("Mira").findLast(({ entry }) => (entry as any).message?.role === "assistant")!.entry.id;
    await page.goto(`${origin}/agent/Mira`);
    await page.locator(".log .inline-view").getByRole("button", { name: "Approve" }).click();
    await page.locator(".composer .acts li").waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(
      db("SELECT count(*) FROM links WHERE relation = 'approves'"),
      [[0]],
      "nothing is done before the human commits",
    );
    await page.locator(".composer .send").click();
    await page.locator(".acts-done .recorded").waitFor();
    const [link] = db("SELECT id FROM links WHERE relation = 'approves' AND author_id IS NULL")[0]!;
    assert.deepEqual(db("SELECT from_ref, to_ref FROM links WHERE relation = 'proposed-by'"), [
      [`link:${link}`, `entry:Mira/${entry}#view=1`],
    ]);
  }));

test("a Sticky in a view block stays inside the block's frame as the record scrolls past it", () =>
  workspace(
    {
      Mira: [
        say(
          fence({
            root: "s",
            state: { lines: Array.from({ length: 60 }, (_, i) => ({ text: `line ${i + 1}` })) },
            elements: {
              s: { type: "Stack", props: {}, children: ["top", "body"] },
              top: { type: "Sticky", props: { edge: "top" }, children: ["h"] },
              h: { type: "Heading", props: { text: "Pinned in the block", level: 2 } },
              body: { type: "Stack", props: {}, repeat: { statePath: "/lines" }, children: ["line"] },
              line: { type: "Text", props: { text: { $item: "text" } } },
            },
          }) +
            "\n\nAfter the block.\n\n" +
            "More words.\n\n".repeat(40),
        ),
      ],
    },
    async ({ page, origin, host }) => {
      await send(host, "Mira", "Go.");
      await settled(host);
      await page.goto(`${origin}/agent/Mira`);
      const block = page.locator(".log .inline-view");
      await block.waitFor();
      await block.scrollIntoViewIfNeeded();
      const offset = async () =>
        (await block.locator(".view-sticky").boundingBox())!.y - (await block.boundingBox())!.y;
      const before = await offset();
      await page.getByText("After the block.").scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      assert.ok((await block.boundingBox())!.y < 0, "the block's top has scrolled out of sight");
      assert.equal(await offset(), before, "the Sticky moves with the block, not with the record");
    },
  ));
