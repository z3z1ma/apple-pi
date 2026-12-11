import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Page } from "playwright-core";
import { launchBrowser, openTask, rows, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

const fixtures = join(import.meta.dirname, "fixtures");
const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;

async function workspace(run: (page: Page, dir: string, messages: () => unknown[][]) => Promise<void>) {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "create_task", { title: "Redesign the task board", path: dir });
  mkdirSync(join(dir, "instruments", "data"), { recursive: true });
  for (const file of ["a.html", "b.html", "widths.txt"]) copyFileSync(join(fixtures, "board", file), join(dir, file));
  for (const file of ["intake.json", "workbench.json"])
    copyFileSync(join(fixtures, "views", file), join(dir, "instruments", file));
  copyFileSync(join(fixtures, "views", "data", "services.json"), join(dir, "instruments", "data", "services.json"));
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await openTask(page, "Redesign the task board");
    await run(page, dir, () => rows(stateDir, "SELECT sender_id, task_id, body FROM messages WHERE task_id = 1"));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
}

test("a form in steps checks each step before the next, counts what it refused, keeps values on Back and puts one message in the composer", () =>
  workspace(async (page, dir, messages) => {
    await page.locator(".instruments button", { hasText: "intake" }).click();
    const form = page.locator(".instrument .canvas form.view-form");
    const field = page.locator(".composer textarea");
    const next = form.getByRole("button", { name: /^Next:/ });
    const refused = form.locator(".form-refused");
    await next.waitFor();
    assert.equal(await form.locator(".form-title").count(), 1, "one title");
    assert.deepEqual(await form.locator(".form-steps li").allTextContents(), ["1 Goal", "2 Priorities", "3 Reference"]);
    const current = () => form.locator('.form-steps [aria-current="step"]').textContent();
    assert.equal(await current(), "1 Goal");
    assert.equal(await next.innerText(), "Next: Priorities");
    assert.match((await next.getAttribute("class")) ?? "", /primary/, "the step's action is the primary one");

    await next.click();
    const goal = form.getByRole("textbox", { name: "Goal" });
    assert.equal(await goal.getAttribute("aria-invalid"), "true");
    assert.equal(
      await form
        .locator(".view-field", { has: page.getByRole("textbox", { name: "Goal" }) })
        .locator(".field-problem")
        .innerText(),
      "Required.",
    );
    assert.equal(
      await goal.evaluate((el) => el === document.activeElement),
      true,
      "the first refused field takes focus",
    );
    assert.equal(await refused.innerText(), "2 fields refused", "Goal and Audience, beside the action");
    assert.equal(await current(), "1 Goal", "a refused step does not open the next");

    await goal.fill("Make the board readable at a glance");
    await refused.filter({ hasText: /^1 field refused$/ }).waitFor();
    const ticket = form.getByRole("textbox", { name: "Ticket" });
    await ticket.fill("app 1");
    await ticket.blur();
    await form.getByText("A ticket id such as APP-123.").waitFor();
    await ticket.fill("APP-42");
    await form.getByRole("combobox", { name: "Audience" }).selectOption("ops");
    await refused.waitFor({ state: "detached" });
    await form.getByLabel("Due").fill("2026-12-20");
    await form.getByRole("textbox", { name: "Context" }).fill("Two lines\nof context");
    await next.click();

    const phone = form.locator(".rank-list li", { hasText: "Works on a phone" });
    await phone.waitFor();
    assert.equal(await current(), "2 Priorities");
    assert.equal(await goal.isVisible(), false, "one step at a time");
    assert.equal(await refused.count(), 0, "a new step starts unrefused");
    await phone.focus();
    await page.keyboard.press("Alt+ArrowUp");
    await page.keyboard.press("Alt+ArrowUp");
    assert.deepEqual(await form.locator(".rank-list .rank-item").allInnerTexts(), [
      "Works on a phone",
      "Readable at a glance",
      "Fast on a slow laptop",
      "Matches the brand",
    ]);
    assert.equal(await phone.evaluate((el) => el === document.activeElement), true, "the moved item keeps focus");

    await form.getByRole("button", { name: "Back" }).click();
    assert.equal(await goal.inputValue(), "Make the board readable at a glance", "Back keeps the values");
    assert.equal(await ticket.inputValue(), "APP-42");
    await next.click();
    assert.equal(await form.locator(".rank-list .rank-item").first().innerText(), "Works on a phone");

    await form
      .locator(".scale-point")
      .filter({ hasText: /^Sure$/ })
      .click();
    const tags = form.getByRole("textbox", { name: "Must keep" });
    await tags.fill("filters");
    await tags.press("Enter");
    await tags.fill("dark mode");
    await tags.press("Enter");
    const budget = form.getByRole("spinbutton", { name: "Budget" });
    await budget.fill("99");
    await budget.blur();
    await form.getByText("At most 40 hours.").waitFor();
    await next.click();
    assert.equal(await refused.innerText(), "1 field refused");
    await budget.fill("12");
    await next.click();

    const submit = form.getByRole("button", { name: "Put in my message" });
    await submit.waitFor();
    await form.locator(".file-option", { hasText: "b.html" }).click();
    await form.locator(".file-preview .preview-frame").waitFor();
    await form.getByRole("checkbox", { name: "Keep the current colours" }).check();
    assert.equal(await form.locator(".field-problem:visible").count(), 0);

    const view = join(dir, "instruments", "intake.json");
    const text = `Brief for the task board redesign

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
- Closest to what you want: b.html
- Keep the current colours: yes`;
    await submit.click();
    await page.locator(".composer .drafting", { hasText: "draft from intake" }).waitFor();
    assert.equal(await field.inputValue(), text);
    await page.waitForTimeout(300);
    assert.deepEqual(messages(), [], "nothing is recorded before Send");
    assert.equal(await form.locator(".form-sent").count(), 0);

    await page.locator(".composer .send").click();
    await until(() => messages().length === 1, "the human's message");
    assert.deepEqual(messages(), [
      [
        null,
        1,
        `${text}\n\nReferences:\n- file:${dir}/b.html@${revision(join(dir, "b.html"))}\n- file:${view}@${revision(view)}`,
      ],
    ]);
    await form.locator(".form-sent", { hasText: /^sent · m\d+/ }).waitFor();
  }));

test("a split resizes by its handle and keeps the size through a data refresh; tabs move by arrow keys; the list drives the detail; narrow panes stack", () =>
  workspace(async (page, dir) => {
    await page.locator(".instruments button", { hasText: "workbench" }).click();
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
    await detail.getByRole("tabpanel").filter({ hasText: "No notes" }).waitFor();

    await split.getByRole("button", { name: "Fold the first pane" }).click();
    await list.waitFor({ state: "hidden" });
    await split.getByRole("button", { name: "Show the first pane" }).click();
    await list.waitFor();

    const stacked = async (panes: typeof list) => {
      const [top, bottom] = [(await panes.nth(0).boundingBox())!, (await panes.nth(1).boundingBox())!];
      return top.y + top.height <= bottom.y && Math.abs(top.x - bottom.x) <= 1;
    };
    assert.equal(await stacked(split.locator(".split-pane")), false);
    const view = join(dir, "instruments", "workbench.json");
    await page.evaluate(
      (ref) => (
        history.pushState(null, "", `${location.pathname}?panel=${encodeURIComponent(ref)}`),
        dispatchEvent(new Event("route"))
      ),
      `view:${view}`,
    );
    const beside = page.locator(".panel .canvas .split-pane");
    await beside.nth(1).locator(".view-heading", { hasText: /^api$/ }).waitFor();
    assert.ok(
      (await page.locator(".panel .canvas").boundingBox())!.width < 480,
      "the panel is a narrow frame in a 1440 px window",
    );
    assert.ok(await stacked(beside), "a split stacks by the width of its frame, not the window's");

    await page.setViewportSize({ width: 420, height: 900 });
    await page.waitForTimeout(100);
    assert.ok(await stacked(split.locator(".split-pane")), "at 420 px the panes stack");
  }));

test("a view whose root fills owns the frame's height: its panes scroll inside, its bars stay, the frame does not grow with the data", () =>
  workspace(async (page, dir) => {
    await page.locator(".instruments button", { hasText: "workbench" }).click();
    const canvas = page.locator(".instrument .canvas");
    const list = canvas.locator(".split-pane").nth(0);
    await list.locator("[role=option]", { hasText: "jobs" }).waitFor();
    const frame = async () => (await page.locator(".instrument .authored").boundingBox())!;
    const scroller = page.locator(".view-page");
    const before = await frame();
    const room = await scroller.evaluate((el) => el.getBoundingClientRect().bottom);
    assert.ok(
      Math.abs(before.y + before.height - room) <= 2,
      `the frame ends at the bottom of the space it is given (${before.y + before.height} of ${room})`,
    );

    const services = join(dir, "instruments", "data", "services.json");
    const rows = JSON.parse(readFileSync(services, "utf8"));
    const more = Array.from({ length: 60 }, (_, i) => ({ ...rows[1], id: `svc${i}`, label: `service ${i}` }));
    writeFileSync(services, JSON.stringify([...rows, ...more]));
    await list.locator("[role=option]", { hasText: "service 59" }).waitFor({ state: "attached" });
    const after = await frame();
    assert.equal(after.height, before.height, "sixty more rows do not grow the frame");
    assert.ok(await list.evaluate((el) => el.scrollHeight > el.clientHeight + 100), "the list pane scrolls inside");
    assert.equal(await scroller.evaluate((el) => el.scrollTop), 0);
    const keys = (await canvas.locator(".view-kbd").first().boundingBox())!;
    assert.ok(
      keys.y + keys.height <= after.y + after.height && keys.y > after.y + after.height - 80,
      "the key bar stays pinned at the bottom of the frame",
    );
  }));

test("a grid takes unequal columns and spans, and a narrow frame gives it one column; a span that names no child is an error in place", () =>
  workspace(async (page, dir) => {
    const cell = (key: string) => ({ type: "Note", props: { kind: "info", text: key } });
    const view = (span: Record<string, unknown>) =>
      JSON.stringify({
        root: "grid",
        elements: {
          grid: { type: "Grid", props: { columns: [2, 1, 1], span }, children: ["a", "b", "c", "d"] },
          a: cell("a"),
          b: cell("b"),
          c: cell("c"),
          d: cell("d"),
        },
      });
    const path = join(dir, "instruments", "panels.json");
    writeFileSync(path, view({ a: { rows: 2 }, d: { columns: 2 } }));
    await page.locator(".instruments button", { hasText: "panels" }).click();
    const cells = page.locator(".instrument .canvas .grid-cell");
    await cells.nth(3).waitFor();
    const [a, b, c, d] = await Promise.all([0, 1, 2, 3].map(async (i) => (await cells.nth(i).boundingBox())!));
    assert.ok(a && b && c && d);
    const grid = (await page.locator(".instrument .canvas .view-grid").boundingBox())!;
    assert.ok(
      Math.abs(a.width - (grid.width - 32) / 2) < 1,
      `a has the column of weight 2 (${a.width} of ${grid.width})`,
    );
    assert.ok(
      Math.abs(b.width - c.width) < 1 && Math.abs(b.y - a.y) < 1 && Math.abs(c.y - a.y) < 1 && c.x > b.x,
      "b and c sit beside a",
    );
    assert.ok(
      Math.abs(d.x - b.x) < 1 && Math.abs(d.width - (b.width * 2 + 16)) < 1 && d.y > b.y,
      "d spans the two narrow columns under them",
    );
    assert.ok(Math.abs(a.y + a.height - (d.y + d.height)) < 1, "a spans both rows");

    await page.evaluate(
      (ref) => (
        history.pushState(null, "", `${location.pathname}?panel=${encodeURIComponent(ref)}`),
        dispatchEvent(new Event("route"))
      ),
      `view:${path}`,
    );
    const narrow = page.locator(".panel .canvas .grid-cell");
    await narrow.nth(3).waitFor();
    const boxes = await Promise.all([0, 1, 2, 3].map(async (i) => (await narrow.nth(i).boundingBox())!));
    assert.ok(
      boxes.every((box) => Math.abs(box.x - boxes[0]!.x) < 1 && Math.abs(box.width - boxes[0]!.width) < 1),
      "one column in a narrow frame",
    );

    writeFileSync(path, view({ e: { columns: 2 } }));
    await page
      .locator(".instrument .canvas .view-error", { hasText: "span names e, which is not a child of this Grid" })
      .waitFor();
  }));

test("a tree keeps selection and expansion in view state, with accessible keyboard navigation in a vertical split", () =>
  workspace(async (page, dir) => {
    const path = join(dir, "instruments", "tree.json");
    writeFileSync(
      path,
      JSON.stringify({
        state: { selected: "a", expanded: ["src"] },
        root: "split",
        elements: {
          split: {
            type: "Split",
            props: {
              sizes: [1, 2],
              direction: "vertical",
              minSizes: [120, 170],
              labels: ["Files", "Detail"],
              fill: true,
            },
            children: ["tree", "detail"],
          },
          tree: {
            type: "TreeList",
            props: {
              label: "Changed files",
              items: [
                {
                  id: "src",
                  label: "src",
                  children: [
                    { id: "a", label: "a.ts", marker: "M" },
                    { id: "sub", label: "sub", children: [{ id: "b", label: "b.ts" }] },
                  ],
                },
                { id: "readme", label: "README.md" },
              ],
              selected: { $bindState: "/selected" },
              expanded: { $bindState: "/expanded" },
            },
          },
          detail: { type: "Heading", props: { text: { $state: "/selected" }, level: 2 } },
        },
      }),
    );
    await page.locator(".instruments button", { hasText: "tree" }).click();
    const split = page.locator(".instrument .canvas .view-split");
    const tree = split.getByRole("tree", { name: "Changed files" });
    const handle = split.getByRole("separator", { name: "Resize Files" });
    await handle.waitFor();
    assert.equal(await handle.getAttribute("aria-orientation"), "horizontal");
    const upper = split.locator(".split-pane").first();
    const height = async () => (await upper.boundingBox())!.height;
    const before = await height();
    await handle.focus();
    await page.keyboard.press("ArrowDown");
    assert.ok(Math.abs((await height()) - before - 16) <= 2, "down grows the top pane");
    await page.keyboard.press("Home");
    assert.ok(Math.abs((await height()) - 120) <= 1, "Home reaches the minimum");
    await page.keyboard.press("End");
    assert.ok(Math.abs((await split.locator(".split-pane").last().boundingBox())!.height - 170) <= 1);

    const row = (name: string) => tree.getByRole("treeitem", { name, exact: true });
    const heading = (name: string) => split.getByRole("heading", { name, exact: true });
    await heading("a").waitFor();
    assert.equal(await tree.getByRole("treeitem").count(), 4);
    assert.equal(await row("sub").getAttribute("aria-expanded"), "false");
    assert.equal(await row("sub").getAttribute("aria-level"), "2");
    await tree.focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await tree.getAttribute("aria-activedescendant"), await row("sub").getAttribute("id"));
    await page.keyboard.press("ArrowRight");
    assert.equal(await row("sub").getAttribute("aria-expanded"), "true");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await heading("b").waitFor();
    assert.equal(await row("b.ts").getAttribute("aria-selected"), "true");
    assert.equal(await row("b.ts").getAttribute("aria-level"), "3");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    assert.equal(await row("sub").getAttribute("aria-expanded"), "false");
    assert.equal(await row("b.ts").count(), 0);
    await heading("b").waitFor(); // Folding need not change the selected detail.
    await row("src").locator(".tree-chevron").click();
    assert.equal(await row("sub").count(), 0);
    await row("README.md").click();
    await heading("readme").waitFor();
    assert.equal(await row("README.md").getAttribute("aria-selected"), "true");
  }));

test("three split panes resize adjacent tracks independently and report actual constrained sizes", () =>
  workspace(async (page, dir) => {
    const path = join(dir, "instruments", "trio.json");
    writeFileSync(
      path,
      JSON.stringify({
        root: "split",
        elements: {
          split: {
            type: "Split",
            props: {
              sizes: [1, 10, 1],
              minSizes: [100, 180, 100],
              labels: ["First", "Middle", "Last"],
              stackBelow: 0,
              collapsible: true,
            },
            children: ["a", "b", "c"],
          },
          ...Object.fromEntries(
            ["a", "b", "c"].map((key) => [key, { type: "Heading", props: { text: key, level: 2 } }]),
          ),
        },
      }),
    );
    await page.locator(".instruments button", { hasText: "trio" }).click();
    const split = page.locator(".instrument .canvas .view-split");
    const handle = split.getByRole("separator", { name: "Resize First" });
    await handle.waitFor();
    const pane = (i: number) => split.locator(".split-pane").nth(i);
    const width = async (i: number) => (await pane(i).boundingBox())!.width;
    const third = await width(2);
    assert.ok(Math.abs((await width(0)) - 100) <= 1);
    await handle.focus();
    await page.keyboard.press("End");
    assert.ok(Math.abs((await width(1)) - 180) <= 1);
    assert.ok(Math.abs((await width(2)) - third) <= 1, "the other pane has not moved");
    assert.equal(await handle.getAttribute("aria-valuenow"), await handle.getAttribute("aria-valuemax"));
    const first = await width(0);
    await split.getByRole("button", { name: "Fold First" }).click();
    await pane(0).waitFor({ state: "hidden" });
    await split.getByRole("button", { name: "Show First" }).click();
    await pane(0).waitFor();
    assert.ok(Math.abs((await width(0)) - first) <= 1, "unfold restores the resized track");
  }));
