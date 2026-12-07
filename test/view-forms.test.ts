import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { rows, scriptedProvider, startHost, tempDir, until } from "./harness.ts";

const fixtures = join(import.meta.dirname, "fixtures");
const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;

async function workspace(run: (page: Page, dir: string, messages: () => unknown[][]) => Promise<void>) {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "create_task", { goal: "Redesign the task board", path: dir });
  mkdirSync(join(dir, "instruments", "data"), { recursive: true });
  for (const file of ["a.html", "b.html", "widths.txt"]) copyFileSync(join(fixtures, "board", file), join(dir, file));
  for (const file of ["intake.json", "workbench.json"]) copyFileSync(join(fixtures, "views", file), join(dir, "instruments", file));
  copyFileSync(join(fixtures, "views", "data", "services.json"), join(dir, "instruments", "data", "services.json"));
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await page.locator("nav button.task", { hasText: "Redesign the task board" }).click();
    await run(page, dir, () => rows(stateDir, "SELECT sender_id, task_id, body FROM messages WHERE task_id = 1"));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
}

test("a form checks its fields in place, puts one message built from them in the composer, and only Send records it", () =>
  workspace(async (page, dir, messages) => {
    await page.locator(".instruments button", { hasText: "intake.json" }).click();
    const form = page.locator(".instrument .canvas form.view-form");
    const field = page.locator(".composer textarea");
    const submit = form.getByRole("button", { name: "Put in my message" });
    await submit.waitFor();
    assert.match(await form.locator(".form-foot").innerText(), /only you send it/);

    await submit.click();
    const goal = form.getByRole("textbox", { name: "Goal" });
    assert.equal(await goal.getAttribute("aria-invalid"), "true");
    assert.equal(await form.locator(".view-field", { has: page.getByRole("textbox", { name: "Goal" }) }).locator(".field-problem").innerText(), "Required.");
    assert.equal(await goal.evaluate((el) => el === document.activeElement), true, "the first refused field takes focus");
    assert.equal(await field.inputValue(), "", "a refused form offers nothing");

    await goal.fill("Make the board readable at a glance");
    const ticket = form.getByRole("textbox", { name: "Ticket" });
    await ticket.fill("app 1");
    await ticket.blur();
    await form.getByText("A ticket id such as APP-123.").waitFor();
    await ticket.fill("APP-42");
    await form.getByRole("combobox", { name: "Audience" }).selectOption("ops");
    await form.getByLabel("Due").fill("2026-12-20");
    await form.getByRole("textbox", { name: "Context" }).fill("Two lines\nof context");
    await form.getByText("20 characters").waitFor();

    const phone = form.locator(".rank-list li", { hasText: "Works on a phone" });
    await phone.focus();
    await page.keyboard.press("Alt+ArrowUp");
    await page.keyboard.press("Alt+ArrowUp");
    assert.deepEqual(await form.locator(".rank-list .rank-item").allInnerTexts(), ["Works on a phone", "Readable at a glance", "Fast on a slow laptop", "Matches the brand"]);
    assert.equal(await phone.evaluate((el) => el === document.activeElement), true, "the moved item keeps focus");

    await form.locator(".scale-point").filter({ hasText: /^Sure$/ }).click();
    const tags = form.getByRole("textbox", { name: "Must keep" });
    await tags.fill("filters");
    await tags.press("Enter");
    await tags.fill("dark mode");
    await tags.press("Enter");
    const budget = form.getByRole("spinbutton", { name: "Budget" });
    await budget.fill("99");
    await budget.blur();
    await form.getByText("At most 40 hours.").waitFor();
    await budget.fill("12");
    await form.locator(".file-option", { hasText: "b.html" }).click();
    await form.locator(".file-preview .preview-frame").waitFor();
    await form.getByRole("checkbox", { name: "Keep the current colours" }).check();
    assert.equal(await form.locator(".field-problem").count(), 0);

    const view = join(dir, "instruments", "intake.json");
    const text = `Brief: task board redesign

- Goal: Make the board readable at a glance
- Ticket: APP-42
- Audience: Operators
- Due: 2026-12-20
- Context:
  Two lines
  of context
- Priorities, most important first:
  1. Works on a phone
  2. Readable at a glance
  3. Fast on a slow laptop
  4. Matches the brand
- Confidence in the goal: 4 of 5 (Sure)
- Must keep:
  - filters
  - dark mode
- Budget: 12 hours
- Closest to what you want: file:${dir}/b.html@${revision(join(dir, "b.html"))}
- Keep the current colours: yes`;
    await submit.click();
    await page.locator(".composer .drafting", { hasText: "draft from agent-made intake.json" }).waitFor();
    assert.equal(await field.inputValue(), text);
    await page.waitForTimeout(300);
    assert.deepEqual(messages(), [], "nothing is recorded before Send");
    assert.equal(await form.locator(".form-sent").count(), 0);

    await page.locator(".composer .send").click();
    await until(() => messages().length === 1, "the human's message");
    assert.deepEqual(messages(), [[null, 1, `${text}\n\nReferences:\n- file:${view}@${revision(view)}`]]);
    await form.locator(".form-sent", { hasText: /^Your message m\d+ cites this revision/ }).waitFor();
  }));

test("a split resizes by its handle and keeps the size through a data refresh; tabs move by arrow keys; the list drives the detail; narrow panes stack", () =>
  workspace(async (page, dir) => {
    await page.locator(".instruments button", { hasText: "workbench.json" }).click();
    const split = page.locator(".instrument .canvas .view-split");
    const [list, detail] = [split.locator(".split-pane").nth(0), split.locator(".split-pane").nth(1)];
    await detail.locator(".view-heading", { hasText: /^api$/ }).waitFor();
    const width = async () => (await list.boundingBox())!.width;

    const before = await width();
    const handle = split.getByRole("separator");
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 80);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + 80, { steps: 4 });
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + 80, { steps: 4 });
    await page.mouse.up();
    const dragged = await width();
    assert.ok(Math.abs(dragged - before - 120) <= 2, `dragged from ${before} to ${dragged}`);
    await handle.focus();
    await page.keyboard.press("ArrowLeft");
    const stepped = await width();
    assert.ok(Math.abs(dragged - stepped - 16) <= 2, `stepped from ${dragged} to ${stepped}`);

    const services = join(dir, "instruments", "data", "services.json");
    writeFileSync(services, readFileSync(services, "utf8").replace('"detail": "ok"', '"detail": "recovering"'));
    await split.locator("[role=option]", { hasText: "recovering" }).waitFor();
    assert.ok(Math.abs((await width()) - stepped) <= 1, "the size survives a data refresh");

    await split.locator("[role=option]", { hasText: "jobs" }).click();
    await detail.locator(".view-heading", { hasText: /^jobs$/ }).waitFor();
    await split.getByRole("listbox").focus();
    await page.keyboard.press("ArrowUp");
    await detail.locator(".view-heading", { hasText: /^web$/ }).waitFor();
    assert.equal(await detail.locator(".view-heading:visible").count(), 1, "one service's detail at a time");

    const tab = (name: string) => detail.getByRole("tab", { name });
    await tab("Overview").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await tab("Checks").getAttribute("aria-selected"), "true");
    assert.equal(await tab("Checks").evaluate((el) => el === document.activeElement), true);
    await detail.getByRole("tabpanel").filter({ hasText: "bundle under 300 kB" }).waitFor();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    assert.equal(await tab("Overview").getAttribute("aria-selected"), "true", "arrows wrap");
    await page.keyboard.press("ArrowLeft");
    await detail.getByRole("tabpanel").filter({ hasText: "No notes yet" }).waitFor();

    await split.getByRole("button", { name: "Fold the first pane" }).click();
    await list.waitFor({ state: "hidden" });
    await split.getByRole("button", { name: "Show the first pane" }).click();
    await list.waitFor();

    await page.setViewportSize({ width: 420, height: 900 });
    await page.waitForTimeout(100);
    const [top, bottom] = [(await list.boundingBox())!, (await detail.boundingBox())!];
    assert.ok(top.y + top.height <= bottom.y && Math.abs(top.x - bottom.x) <= 1, "at 420 px the panes stack");
    assert.ok(bottom.width < 420);
  }));
