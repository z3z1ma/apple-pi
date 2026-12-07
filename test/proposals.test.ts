import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { validateInstrument } from "../src/instruments/validate.ts";
import { serve } from "../src/server.ts";
import { humanToken, openTask, rows, scriptedProvider, startHost, tempDir, until } from "./harness.ts";

const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;
const shots = process.env.APPLE_PI_SHOTS;

// The tasks the board shows: task 1 holds the views; 2 to 4 are the work.
const GOALS = ["Plan the parser", "Write the parser", "Review the parser", "Ship the parser"];

// A button per task that proposes the task ready, written by an agent as a view.
const readyButtons = {
  data: { tasks: { sql: "SELECT id, goal FROM tasks WHERE id > 1 ORDER BY id" } },
  root: "list",
  elements: {
    list: { type: "Stack", props: {}, repeat: { statePath: "/data/tasks", key: "id" }, children: ["ready"] },
    ready: {
      type: "Button",
      props: { label: { $template: "Ready ${goal}" } },
      on: { press: { action: "propose", params: { operation: "set_task_status", params: { task: { $template: "${id}" }, status: "ready" } } } },
    },
  },
};

// An approve button whose label says one thing; the act it proposes is what the composer prints.
const approve = {
  root: "approve",
  elements: {
    approve: { type: "Button", props: { label: "Approve" }, on: { press: { action: "propose", params: { operation: "link", params: { from: "human", relation: "approves", to: "task:3" } } } } },
  },
};

async function workspace(run: (page: Page, views: Record<string, string>, db: (query: string) => any[][], server: { url: string; launch: () => string }) => Promise<void>, extra: (count: number) => string[] = () => []) {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "create_task", { goal: GOALS[0], path: dir });
  for (const goal of [...GOALS.slice(1), ...extra(GOALS.length)]) await host.call(null, "create_task", { goal });
  mkdirSync(join(dir, "instruments"));
  const views = { kanban: join(dir, "instruments", "kanban.json"), ready: join(dir, "instruments", "ready.json"), approve: join(dir, "instruments", "approve.json"), page: join(dir, "instruments", "page.html") };
  copyFileSync(join(import.meta.dirname, "fixtures", "views", "kanban.json"), views.kanban);
  writeFileSync(views.ready, JSON.stringify(readyButtons));
  writeFileSync(views.approve, JSON.stringify(approve));
  writeFileSync(
    views.page,
    `<button id=go>Approve</button><script>go.onclick = () => { applePi.propose("link", { from: "human", relation: "approves", to: "task:2" }); applePi.draft("Approved.", { refs: ["task:2"] }) }</script>`,
  );
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await openTask(page, GOALS[0]);
    await run(page, views, (query) => rows(stateDir, query), server);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
}

const open = async (page: Page, name: string) => {
  await page.locator(".instruments button", { hasText: new RegExp(`^${name}$`, "i") }).click();
};
const status = (db: (query: string) => any[][], task: number) => db(`SELECT status FROM tasks WHERE id = ${task}`)[0][0];
const acts = (page: Page) => page.locator(".composer .acts li");
const commit = (page: Page) => page.locator(".composer .send");

test("a card moved on an agent's board over tasks proposes set_task_status; only the human's commit changes the task, as the human, linked to the board's revision", () =>
  workspace(async (page, views, db) => {
    await open(page, "kanban");
    const card = page.locator(".board .card", { hasText: "Write the parser" });
    await card.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByRole("button", { name: "Draft moves" }).click();
    await acts(page).first().waitFor();
    assert.equal((await acts(page).locator(".act-line").innerText()).replace(/\s+/g, " "), "set_task_status task 2 → ready", "printed from the operation and its parameters");
    assert.equal(await commit(page).innerText(), "Do 1");
    await page.waitForTimeout(300);
    assert.equal(status(db, 2), "draft", "nothing is done before the human commits");
    assert.deepEqual(db("SELECT count(*) FROM links"), [[0]]);

    await commit(page).click();
    await page.locator(".acts-done .recorded").first().waitFor();
    assert.equal(await acts(page).count(), 0);
    assert.equal(status(db, 2), "ready");
    assert.deepEqual(db("SELECT changed_by FROM task_status WHERE task_id = 2"), [[null]], "changed by the human");
    const notice = db("SELECT id FROM messages WHERE task_id = 2 AND kind = 'notice' ORDER BY id DESC LIMIT 1")[0][0];
    assert.deepEqual(db("SELECT from_ref, relation, to_ref, author_id FROM links"), [[`message:${notice}`, "proposed-by", `file:${views.kanban}@${revision(views.kanban)}`, null]]);
    assert.match((await page.locator(".acts-done .recorded").innerText()).replace(/\s+/g, " "), /^recorded set_task_status task 2 → ready /i, "the line is now a recorded mark");
    await page.locator(".board .card[data-pending]").waitFor({ state: "detached" });
    if (shots) await page.screenshot({ path: join(shots, "recorded.png") });
  }));

test("an Approve button proposes a link the composer prints as the operation, not the button's label; the link exists only after commit, authored by the human", () =>
  workspace(async (page, views, db) => {
    await open(page, "approve");
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    const line = acts(page).locator(".act-line");
    await line.waitFor();
    const printed = (await line.innerText()).replace(/\s+/g, " ");
    assert.match(printed, /^link human approves /);
    assert.doesNotMatch(printed, /Approve\b/, "the view's label is not on the line");
    assert.equal(await line.locator('button.ref[data-ref="task:3"]').count(), 1, "the reference is shown by what it points to");
    assert.match((await line.locator(".act-op").getAttribute("title")) ?? "", /^Approve · [0-9a-f]{8}$/, "the view and its revision are one step away");
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    assert.equal(await acts(page).count(), 1, "the same act is pending once");
    assert.deepEqual(db("SELECT count(*) FROM links"), [[0]], "absent before commit");

    await commit(page).click();
    await page.locator(".acts-done .recorded").waitFor();
    const [[id, author]] = db("SELECT id, author_id FROM links WHERE relation = 'approves'");
    assert.equal(author, null, "authored by the human");
    assert.deepEqual(db("SELECT from_ref, to_ref, author_id FROM links WHERE relation = 'proposed-by'"), [[`link:${id}`, `file:${views.approve}@${revision(views.approve)}`, null]]);
  }));

test("three acts and typed words commit together in order; a refused act stays with the host's refusal, the others are recorded and the words wait", () =>
  workspace(async (page, views, db) => {
    await open(page, "ready");
    for (const goal of GOALS.slice(1)) await page.getByRole("button", { name: `Ready ${goal}` }).click();
    await until(async () => (await acts(page).count()) === 3, "three pending acts");
    const field = page.locator(".composer textarea");
    await field.fill("These are ready.");
    assert.equal(await commit(page).innerText(), "Do 3 · Record on task 1");
    await commit(page).click();
    await until(() => db("SELECT count(*) FROM messages WHERE task_id = 1 AND kind = 'message'")[0][0] === 1, "the words");
    assert.deepEqual(GOALS.slice(1).map((_, i) => status(db, i + 2)), ["ready", "ready", "ready"]);
    const notices = db("SELECT id FROM messages WHERE kind = 'notice' AND task_id > 1 ORDER BY id").map(([id]) => `message:${id}`);
    assert.deepEqual(db("SELECT from_ref FROM links WHERE relation = 'proposed-by' ORDER BY id").flat(), notices, "the acts ran in order, each linked");
    const [[body]] = db("SELECT body FROM messages WHERE task_id = 1 AND kind = 'message'");
    assert.equal(body, `These are ready.\n\nReferences:\n${notices.map((ref) => `- ${ref}`).join("\n")}`, "the words carry the records the acts made");
    assert.equal(await page.locator(".acts-done .recorded").count(), 3);

    // Back on the board: one move the host refuses (closing needs an outcome) between two it accepts.
    await page.locator(".instruments button", { hasText: /^kanban$/i }).click();
    const move = async (goal: string, steps: number) => {
      await page.locator(".board .card", { hasText: goal }).focus();
      for (let i = 0; i < steps; i++) await page.keyboard.press("Shift+ArrowLeft");
    };
    await move("Write the parser", 1);
    await page.locator(".board .card", { hasText: "Review the parser" }).focus();
    await page.keyboard.press("Shift+ArrowRight");
    await move("Ship the parser", 1);
    await page.getByRole("button", { name: "Draft moves" }).click();
    await until(async () => (await acts(page).count()) === 3, "three moves");
    await field.fill("Moved.");
    await commit(page).click();
    const refused = acts(page).locator(".act-refused");
    await refused.waitFor();
    assert.equal(await refused.innerText(), "Closing a task needs an outcome or reference.");
    assert.equal(await acts(page).count(), 1, "only the refused act stays");
    assert.match((await acts(page).locator(".act-line").innerText()).replace(/\s+/g, " "), /task 3 → closed/);
    assert.deepEqual([status(db, 2), status(db, 3), status(db, 4)], ["draft", "ready", "draft"], "the acts after the refused one still ran");
    assert.equal(await field.inputValue(), "Moved.", "the words wait while an act is refused");
    if (shots) await page.screenshot({ path: join(shots, "refused.png") });
    assert.equal(db("SELECT count(*) FROM messages WHERE task_id = 1 AND kind = 'message'")[0][0], 1);
  }));

test("a proposal for bash or an unknown operation is refused by the checker and at commit; proposals survive leaving the view; an HTML page proposes and drafts with references", () =>
  workspace(async (page, views, db, server) => {
    for (const operation of ["bash", "deploy"]) {
      const result = validateInstrument(JSON.stringify({ root: "b", elements: { b: { type: "Button", props: { label: "Run" }, on: { press: { action: "propose", params: { operation, params: { command: "true" } } } } } } }));
      assert.equal(result.ok, false, operation);
      const token = await humanToken(server);
      const response = await fetch(`${server.url}api/ops/${operation}?proposed_by=${encodeURIComponent(`file:${views.approve}@${revision(views.approve)}`)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ command: "true" }),
      });
      assert.equal(response.status, 400);
      assert.match((await response.json()).error, new RegExp(`^No operation ${operation}`));
    }
    assert.deepEqual(db("SELECT count(*) FROM links"), [[0]]);

    await open(page, "approve");
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await acts(page).first().waitFor();
    await page.evaluate(() => (history.pushState(null, "", "/tasks"), dispatchEvent(new Event("route"))));
    await page.locator(".task-line > .t").first().waitFor();
    await openTask(page, GOALS[0]);
    await open(page, "approve");
    await acts(page).first().waitFor();
    assert.equal(await acts(page).count(), 1, "the act survives leaving the view");
    await acts(page).getByRole("button", { name: "Remove link" }).click();
    assert.equal(await acts(page).count(), 0);

    await open(page, "page");
    const frame = page.frameLocator(".instrument.whole iframe");
    await frame.locator("#go").click();
    await acts(page).first().waitFor();
    assert.match((await acts(page).locator(".act-line").innerText()).replace(/\s+/g, " "), /^link human approves /);
    assert.equal(await page.locator(".composer textarea").inputValue(), "Approved.");
    await page.locator(`.composer .refs-row button.ref[data-ref="task:2"]`).waitFor();
    assert.equal(await commit(page).innerText(), "Do 1 · Record on task 1");
    await commit(page).click();
    await until(() => db("SELECT count(*) FROM links WHERE relation = 'proposed-by'")[0][0] === 1, "the page's act");
    assert.deepEqual(db("SELECT to_ref FROM links WHERE relation = 'proposed-by'"), [[`file:${views.page}@${revision(views.page)}`]]);
  }));

test("the composer holds one, three and twelve pending acts without leaving the page, at 1440 and 420, light and dark", () =>
  workspace(
    async (page) => {
      await open(page, "ready");
      const buttons = page.locator(".canvas .view-button");
      await buttons.first().waitFor();
      for (const [count, upto] of [
        [1, 1],
        [3, 3],
        [12, 12],
      ]) {
        for (let i = (await acts(page).count()); i < upto; i++) await buttons.nth(i).click();
        await until(async () => (await acts(page).count()) === count, `${count} acts`);
        for (const width of [1440, 420]) {
          await page.setViewportSize({ width, height: 900 });
          for (const theme of ["light", "dark"]) {
            await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
            const box = (await page.locator(".composer").boundingBox())!;
            assert.ok(box.y >= 0 && box.y + box.height <= 900, `${count} acts at ${width}: the composer is on the page`);
            assert.ok(await page.locator(".composer .send").isVisible());
            if (shots) await page.screenshot({ path: join(shots, `acts-${count}-${width}-${theme}.png`) });
          }
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      }
    },
    (from) => Array.from({ length: 12 - (GOALS.length - 1) }, (_, i) => `Task number ${from + i + 1} of the parser work`),
  ));
