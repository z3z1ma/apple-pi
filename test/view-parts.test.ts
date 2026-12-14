import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, openTask, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

async function open(
  views: Record<string, unknown>,
  fixtures: string[] = [],
  files: Record<string, unknown> = {},
  raw: Record<string, Buffer> = {},
) {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Parts", path: dir });
  mkdirSync(join(dir, "instruments"), { recursive: true });
  for (const name of fixtures)
    copyFileSync(join(import.meta.dirname, "fixtures", "views", name), join(dir, "instruments", name));
  for (const [name, view] of Object.entries(views)) writeFileSync(join(dir, "instruments", name), JSON.stringify(view));
  mkdirSync(join(dir, "instruments", "data"), { recursive: true });
  for (const [name, value] of Object.entries(files))
    writeFileSync(join(dir, "instruments", "data", name), JSON.stringify(value));
  for (const [name, bytes] of Object.entries(raw)) writeFileSync(join(dir, name), bytes);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(server.launch());
  await openTask(page, "Parts");
  const show = async (name: string) => {
    await page.locator(".instruments button", { hasText: name }).first().click();
    const canvas = page.locator(".instrument .authored .canvas");
    await canvas.waitFor();
    return canvas;
  };
  return { page, show };
}

test("the incident and planning fixtures draw every part with no error in place", async () => {
  const { page, show } = await open({}, ["incident.json", "planning.json"]);
  for (const [name, parts] of [
    ["incident", [".tags", ".feed-item", ".view-log .log-lines li", ".json li"]],
    [
      "planning",
      [".calendar .cal-item", ".segmented", ".pivot td", ".tag-field .tag-chip", ".date-range", ".view-table .spark"],
    ],
  ] as const) {
    const canvas = await show(name);
    for (const part of parts) await canvas.locator(part).first().waitFor();
    await page.waitForTimeout(200);
    assert.deepEqual(await canvas.locator(".view-error").allInnerTexts(), [], `${name} has no error in place`);
  }
});

test("by keyboard: a segmented control changes what a pivot sums, a value tree opens and closes, and a feed item opens a drawer that Escape closes", async () => {
  const { page, show } = await open({}, ["incident.json", "planning.json"]);
  let canvas = await show("planning");
  const total = canvas.locator(".pivot tfoot .pivot-total");
  const logged = await total.innerText();
  await canvas.getByRole("radio", { name: "Logged" }).focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await canvas.getByRole("radio", { name: "Estimated" }).getAttribute("aria-checked"), "true");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Estimated", "focus follows the value");
  await page.waitForFunction(
    (before) => document.querySelector(".pivot tfoot .pivot-total")?.textContent !== before,
    logged,
  );

  canvas = await show("incident");
  const tree = canvas.locator(".json").first();
  const root = tree.locator('[role="treeitem"]').first();
  await root.focus();
  const lines = () => tree.locator('[role="treeitem"]').count();
  const opened = await lines();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await lines(), 1, "ArrowLeft closes the open root");
  await page.keyboard.press("ArrowRight");
  assert.equal(await lines(), opened, "ArrowRight opens it again");
  await page.keyboard.press("ArrowDown");
  assert.match(
    await page.evaluate(() => document.activeElement?.textContent ?? ""),
    /^method/,
    "ArrowDown moves to the next line",
  );

  const item = canvas.locator(".feed-item", { hasText: "Drained pay-3" });
  await item.focus();
  await page.keyboard.press(" ");
  const drawer = page.getByRole("dialog", { name: "Drained pay-3 from the pool" });
  await drawer.waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
    "Close Drained pay-3 from the pool",
    "focus moves into the drawer",
  );
  const view = (await page.locator(".instrument .authored").boundingBox())!;
  const panel = (await drawer.boundingBox())!;
  assert.ok(
    panel.x >= view.x && panel.x + panel.width <= view.x + view.width + 1 && panel.y >= view.y,
    "the drawer stays inside the view's own box",
  );
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "detached" });
  assert.match(
    await page.evaluate(() => document.activeElement?.textContent ?? ""),
    /Drained pay-3/,
    "focus returns to the item",
  );
  assert.match(page.url(), /incident/, "Escape closed the drawer, not the view");
});

test("a log finds lines with a count, and a long table or log draws only what is in view", async () => {
  const rows = Array.from({ length: 20000 }, (_, i) => ({
    n: i,
    name: `row ${i}`,
    trend: JSON.stringify([i % 7, (i * 3) % 11, i % 5]),
  }));
  const lines = Array.from({ length: 20000 }, (_, i) =>
    i % 1000 === 7 ? `\u001b[1;31mERROR\u001b[0m line ${i}` : `ok line ${i}`,
  );
  const view = {
    root: "page",
    data: { rows: { file: "instruments/data/rows.json" }, lines: { file: "instruments/data/lines.json" } },
    elements: {
      page: { type: "Stack", props: {}, children: ["log", "table"] },
      log: { type: "Log", props: { lines: { $state: "/data/lines" } } },
      table: {
        type: "Table",
        props: {
          columns: [{ label: "n", format: "number" }, "name", { label: "trend", format: "spark" }],
          rows: { $state: "/data/rows" },
        },
      },
    },
  };
  const { page, show } = await open({ "long.json": view }, [], { "rows.json": rows, "lines.json": lines });
  const canvas = await show("long");
  await canvas.locator(".view-table tbody tr[data-row]").first().waitFor();
  const drawnRows = await canvas.locator(".view-table tbody tr[data-row]").count();
  assert.ok(drawnRows > 0 && drawnRows < 500, `the table draws ${drawnRows} of 20000 rows`);
  const drawnLines = await canvas.locator(".log-lines li[data-row]").count();
  assert.ok(drawnLines > 0 && drawnLines < 500, `the log draws ${drawnLines} of 20000 lines`);

  await canvas.locator(".view-log input[type=search]").fill("error");
  assert.equal(await canvas.locator(".view-log .table-count").innerText(), "20 of 20000 lines");
  assert.equal(await canvas.locator(".log-lines li[data-row]").count(), 20);
  assert.equal(
    await canvas.locator('.log-lines li [data-tone="fail"][data-bold]').first().innerText(),
    "ERROR",
    "the colour codes are drawn, not printed",
  );
  assert.equal(await canvas.locator(".log-lines li .log-n").first().innerText(), "8", "a found line keeps its number");

  await canvas.locator(".view-table tbody tr[data-row]").last().scrollIntoViewIfNeeded();
  for (
    let i = 0;
    i < 40 && !(await canvas.locator(".view-table tbody tr[data-row]", { hasText: "row 19999" }).count());
    i++
  ) {
    await page.mouse.wheel(0, 40000);
    await page.waitForTimeout(50);
  }
  await canvas.locator(".view-table tbody tr[data-row]", { hasText: "row 19999" }).waitFor();
  assert.ok(
    (await canvas.locator(".view-table tbody tr[data-row]").count()) < 500,
    "scrolled to the end, still only the rows in view",
  );
});

test("tall screenshots fit inside preview and gallery frames without clipping", async () => {
  const path = "portrait.svg";
  const view = {
    root: "shots",
    elements: {
      shots: { type: "Stack", props: {}, children: ["preview", "gallery"] },
      preview: { type: "Preview", props: { path } },
      gallery: { type: "Gallery", props: { images: [{ path }] } },
    },
  };
  const portrait = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1800"/>');
  const { show } = await open({ "shots.json": view }, [], {}, { [path]: portrait });
  const canvas = await show("shots");
  for (const frame of [".image-frame", ".gallery-frame"]) {
    const fits = await canvas.locator(`${frame} img`).evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      const box = image.getBoundingClientRect();
      const bounds = image.parentElement!.getBoundingClientRect();
      return box.height > 0 && box.top >= bounds.top && box.bottom <= bounds.bottom;
    });
    assert.ok(fits, `the entire screenshot is visible in ${frame}`);
  }
});

test("a multi-select adds by typing, a calendar pages by month, and a gallery compares the two images marked", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const gallery = {
    root: "g",
    state: { shot: null },
    elements: {
      g: {
        type: "Gallery",
        props: {
          images: [{ path: "a.png", label: "before" }, { path: "b.png", label: "after" }, { path: "c.png" }],
          selected: { $bindState: "/shot" },
        },
      },
    },
  };
  const { page, show } = await open(
    { "shots.json": gallery },
    ["planning.json"],
    {},
    { "a.png": png, "b.png": png, "c.png": png },
  );
  let canvas = await show("planning");
  const field = canvas.getByRole("combobox", { name: "Reviewers" });
  await field.focus();
  await page.keyboard.type("ki");
  await page.keyboard.press("Enter");
  assert.equal(await canvas.locator(".tag-field .tag-chip", { hasText: "Kit" }).count(), 1, "Enter adds the match");
  await page.keyboard.press("Backspace");
  assert.equal(
    await canvas.locator(".tag-field .tag-chip", { hasText: "Kit" }).count(),
    0,
    "Backspace in the empty field removes the last",
  );

  await canvas.locator(".cal-item").first().focus();
  await page.keyboard.press("PageDown");
  await canvas.locator(".cal-month", { hasText: "January 2027" }).waitFor();
  await page.keyboard.press("PageUp");
  await canvas.locator(".cal-month", { hasText: "December 2026" }).waitFor();

  canvas = await show("shots");
  await canvas.locator(".gallery-tile").nth(2).waitFor();
  assert.deepEqual(await canvas.locator(".view-error").allInnerTexts(), []);
  await canvas.locator(".gallery-tile", { hasText: "before" }).getByRole("button", { name: "compare" }).click();
  await canvas.locator(".gallery-tile", { hasText: "after" }).getByRole("button", { name: "compare" }).click();
  await canvas.locator(".rv-compare").waitFor();
  await canvas.getByRole("button", { name: "after" }).click();
  assert.equal(await canvas.locator(".gallery-tile", { hasText: "after" }).getAttribute("aria-selected"), "true");
});

test("catalog state actions run through the renderer and change only their view's state", async () => {
  const button = (label: string, action: string, params: Record<string, unknown>) => ({
    type: "Button",
    props: { label },
    on: { press: { action, params } },
  });
  const { show } = await open({
    "state-actions.json": {
      root: "page",
      state: { items: [{ label: "first" }], value: "before" },
      elements: {
        page: { type: "Stack", props: {}, children: ["value", "items", "set", "append", "remove"] },
        value: { type: "Text", props: { text: { $state: "/value" } } },
        items: { type: "Stack", props: {}, repeat: { statePath: "/items" }, children: ["item"] },
        item: { type: "Text", props: { text: { $item: "label" } } },
        set: button("Change", "setState", { statePath: "/value", value: "after" }),
        append: button("Append", "pushState", { statePath: "/items", value: { label: "second" } }),
        remove: button("Remove first", "removeState", { statePath: "/items", index: 0 }),
      },
    },
  });
  const canvas = await show("state actions");
  await canvas.getByText("before", { exact: true }).waitFor();
  await canvas.getByText("first", { exact: true }).waitFor();
  await canvas.getByRole("button", { name: "Change" }).click();
  await canvas.getByText("after", { exact: true }).waitFor();
  await canvas.getByRole("button", { name: "Append" }).click();
  await canvas.getByText("second", { exact: true }).waitFor();
  await canvas.getByRole("button", { name: "Remove first" }).click();
  await canvas.getByText("first", { exact: true }).waitFor({ state: "detached" });
  await canvas.getByText("second", { exact: true }).waitFor();
  assert.deepEqual(await canvas.locator(".view-error").allInnerTexts(), []);
});
