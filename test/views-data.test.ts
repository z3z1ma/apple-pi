import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  call,
  launchBrowser,
  openTask,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
} from "./harness.ts";

test("a workspace dashboard lists commands from SQL, sorts them, shows the selected one's detail and opens its entry", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", { command: "echo zebra" }),
      call("bash", { command: "echo apple; exit 2" }),
      call("bash", { command: "echo mango" }),
      call("start", { name: "Sol", message: "Join." }),
      say("Done."),
    ],
    Sol: [say("Here.")],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "create_task", { title: "Watch the workspace", path: dir });
  mkdirSync(join(dir, "instruments"), { recursive: true });
  copyFileSync(
    join(import.meta.dirname, "fixtures", "views", "dashboard.json"),
    join(dir, "instruments", "dashboard.json"),
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Run the three checks.");
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Watch the workspace");
    await page.locator(".instruments button", { hasText: "dashboard" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const table = canvas.locator(".view-table");
    const commands = () => table.locator("tbody tr td:nth-child(2)").allInnerTexts();

    await table.locator("tbody tr").nth(2).waitFor();
    assert.deepEqual(
      await commands(),
      ["echo mango", "echo apple; exit 2", "echo zebra"],
      "rows come from SQL in its order",
    );
    assert.equal(
      await table.locator("tbody tr", { hasText: "echo apple" }).locator('.state-word[data-tone="failed"]').innerText(),
      "exit 2",
    );
    await canvas.locator(".view-list li", { hasText: "Sol" }).waitFor();
    await canvas
      .locator(".board-column", { hasText: "draft" })
      .locator(".card", { hasText: "Watch the workspace" })
      .waitFor();
    assert.equal(await canvas.locator('.timeline .tl-span[data-lane="Mira"]').count(), 3);

    await table.getByRole("button", { name: "command" }).click();
    assert.deepEqual(await commands(), ["echo apple; exit 2", "echo mango", "echo zebra"], "a column head sorts");
    await table.getByRole("button", { name: "command" }).click();
    assert.deepEqual(await commands(), ["echo zebra", "echo mango", "echo apple; exit 2"], "again, descending");
    await table.locator("input[type=search]").fill("apple");
    assert.deepEqual(await commands(), ["echo apple; exit 2"], "the filter narrows rows");
    await table.locator("input[type=search]").fill("");

    assert.equal(await canvas.getByText("No command selected.").count(), 1);
    const row = table.locator("tbody tr", { hasText: "echo mango" });
    await row.click();
    assert.equal(await row.getAttribute("aria-selected"), "true");
    await canvas.locator(".view-md code", { hasText: "echo mango" }).waitFor();
    await canvas.locator(".view-facts div", { hasText: /^state\s*exit 0$/ }).waitFor();
    assert.equal(await canvas.getByText("No command selected.").count(), 0);
    assert.match(page.url(), /dashboard\.json/, "a first click only selects");

    const entry = rows(
      stateDir,
      "SELECT e.id FROM commands c JOIN entries e ON e.trajectory_id = c.trajectory_id AND e.role = 'assistant', json_each(e.entry, '$.message.content') b WHERE json_extract(b.value, '$.id') = c.call_id AND c.command = 'echo mango'",
    )[0]![0];
    await row.click();
    await page.waitForURL(new RegExp(`Mira.*${entry}`), { timeout: 5000 });
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a SQL source bound to view state is read again when the human picks, without reloading the view; a quote in the bound value cannot change the query", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", { command: "echo mira-one" }),
      call("bash", { command: "echo mira-two" }),
      call("start", { name: "Sol", message: "Join." }),
      say("Done."),
    ],
    Sol: [call("bash", { command: "echo sol-one" }), say("Here.")],
  });
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "create_task", { title: "Drill into an agent", path: dir });
  mkdirSync(join(dir, "instruments"), { recursive: true });
  const view = {
    root: "app",
    state: { agent: "Mira" },
    data: {
      agents: { sql: "SELECT name AS id, name AS label FROM trajectories ORDER BY name" },
      commands: {
        sql: "SELECT c.command FROM commands c JOIN trajectories t ON t.id = c.trajectory_id WHERE t.name = ? ORDER BY c.id",
        params: [{ $state: "/agent" }],
      },
    },
    elements: {
      app: { type: "Stack", props: {}, children: ["pick", "name", "table"] },
      pick: {
        type: "SelectList",
        props: { label: "Agent", items: { $state: "/data/agents" }, selected: { $bindState: "/agent" } },
      },
      name: { type: "TextInput", props: { label: "Name", value: { $bindState: "/agent" } } },
      table: {
        type: "Table",
        props: {
          columns: [{ label: "command", field: "command" }],
          rows: { $state: "/data/commands" },
          empty: "No commands.",
        },
      },
    },
  };
  writeFileSync(join(dir, "instruments", "drill.json"), JSON.stringify(view));
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Work.");
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Drill into an agent");
    await page.locator(".instruments button", { hasText: "drill" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const commands = () => canvas.locator(".view-table tbody tr").allInnerTexts();
    await canvas.locator(".view-table tbody tr", { hasText: "echo mira-two" }).waitFor();
    assert.deepEqual(
      await commands(),
      ["echo mira-one", "echo mira-two"],
      "the source reads with the state the view starts with",
    );
    await canvas.locator(".view-table").evaluate((table) => ((table as any).kept = true));

    await canvas.locator('[role="option"]', { hasText: "Sol" }).click();
    await canvas.locator(".view-table tbody tr", { hasText: "echo sol-one" }).waitFor();
    assert.deepEqual(await commands(), ["echo sol-one"], "a pick reads the source again with the picked value");
    assert.equal(
      await canvas.locator(".view-table").evaluate((table) => (table as any).kept),
      true,
      "the view was not reloaded",
    );

    const field = canvas.getByLabel("Name");
    await field.fill("");
    await field.pressSequentially("Sol' OR '1'='1");
    await canvas.getByText("No commands.").waitFor();
    assert.deepEqual(await commands(), [], "the quote is a value SQLite binds, not text in the query");
    await field.fill("Mira");
    await canvas.locator(".view-table tbody tr", { hasText: "echo mira-one" }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a chart reads exact values, hides a series and binds a brushed range; a graph keeps its edge labels off every node and label", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "create_task", { title: "Look", path: dir });
  const nodes = ["source", "parse the fixtures", "scan strings", "report"].map((label, i) => ({
    id: i,
    label,
    facts: `${i} facts`,
    ref: i === 3 ? "task:1" : null,
  }));
  const edges = [
    { from: 0, to: 1, label: "feeds every fixture" },
    { from: 0, to: 2, label: "feeds strings only" },
    { from: 0, to: 3, label: "skips straight to" },
    { from: 1, to: 3, label: "writes the counts" },
    { from: 2, to: 3, label: "writes the failures" },
  ];
  const rows2 = [
    { x: 1, y: 10, s: "a" },
    { x: 2, y: 20, s: "a" },
    { x: 1, y: 5, s: "b" },
    { x: 2, y: 7, s: "b" },
  ];
  writeView(dir, "look.json", {
    state: { range: null },
    root: "page",
    elements: {
      page: { type: "Stack", props: {}, children: ["chart", "range", "graph"] },
      chart: {
        type: "Chart",
        props: { mark: "line", rows: rows2, x: "x", y: "y", series: "s", range: { $bindState: "/range" } },
      },
      range: {
        type: "Text",
        props: { text: { $template: "range ${/range/from} to ${/range/to}" } },
        visible: { $state: "/range" },
      },
      graph: { type: "Graph", props: { nodes, edges } },
    },
  });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Look");
    await page.locator(".instruments button", { hasText: "look" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const plot = canvas.locator(".chart-plot svg");
    await plot.waitFor();
    const box = (await plot.boundingBox())!;
    await page.mouse.move(box.x + box.width - 14, box.y + box.height / 2);
    assert.match(
      await canvas.locator(".readout").innerText(),
      /2\s+a\s+20\s+b\s+7/,
      "the reading prints each series' exact value at the pointer",
    );

    await canvas.locator(".legend button", { hasText: "b" }).click();
    assert.equal(await canvas.locator(".chart-plot .series").count(), 1, "the legend hides a series");
    assert.equal(await canvas.locator(".legend button", { hasText: "b" }).getAttribute("aria-pressed"), "false");

    await page.mouse.move(box.x + box.width * 0.3, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + 40, { steps: 4 });
    await page.mouse.up();
    assert.match(
      await canvas.getByText(/^range /).innerText(),
      /^range 1\.\d+ to 1\.\d+$/,
      "a brushed range is in view state for other elements",
    );
    await page.mouse.click(box.x + box.width * 0.5, box.y + 40);
    await canvas.getByText(/^range /).waitFor({ state: "detached" });

    await canvas.locator(".graph-edge-label").nth(4).waitFor();
    await page.waitForTimeout(300);
    const boxes = async (selector: string) =>
      Promise.all(
        (await canvas.locator(selector).all()).map(async (el) => ({
          text: await el.innerText(),
          ...(await el.boundingBox())!,
        })),
      );
    const labels = await boxes(".graph-edge-label");
    const texts = [...labels, ...(await boxes(".graph-node"))];
    assert.deepEqual(
      labels.map((l) => l.text).sort(),
      edges.map((e) => e.label).sort(),
      "every edge carries its label",
    );
    const touching = (a: (typeof texts)[number], b: (typeof texts)[number]) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    for (const label of labels)
      for (const other of texts.filter((other) => other !== label))
        assert.ok(!touching(label, other), `“${label.text}” does not cover “${other.text}”`);
    assert.equal(
      await canvas.locator("button.graph-node", { hasText: "report" }).getAttribute("title"),
      "Open task:1",
      "a node with a reference opens it",
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the human's table edits and board moves stay pending in the view and draft one exact message; nothing is recorded before Send", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "create_task", { title: "Edit", path: dir });
  writeView(dir, "edit.json", {
    state: { edits: [], moves: [] },
    root: "page",
    elements: {
      page: { type: "Stack", props: {}, children: ["table", "count", "board"] },
      table: {
        type: "Table",
        props: {
          columns: [
            "fixture",
            { label: "owner", edit: ["Mira", "Sol"] },
            { label: "priority", format: "number", edit: "number" },
            { label: "skip", edit: "check" },
          ],
          rows: [
            { fixture: "117", owner: "Mira", priority: 1, skip: false },
            { fixture: "204", owner: "Sol", priority: 1, skip: false },
          ],
          edits: { $bindState: "/edits" },
        },
      },
      count: {
        type: "Text",
        props: { text: { $template: "first change: ${/edits/0/row} ${/edits/0/column}" } },
        visible: { $state: "/edits/0" },
      },
      board: {
        type: "Board",
        props: {
          columns: ["draft", "ready", "closed"],
          items: [
            { id: 1, title: "Write the note", status: "draft", ref: "task:1" },
            { id: 2, title: "Ship", status: "ready" },
          ],
          moves: { $bindState: "/moves" },
        },
      },
    },
  });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const messages = () => rows(stateDir, "SELECT count(*) FROM messages")[0]![0];
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Edit");
    await page.locator(".instruments button", { hasText: "edit" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const field = page.locator(".composer textarea");
    const before = messages();

    const board = canvas.locator(".board-frame");
    await board.locator(".card", { hasText: "Write the note" }).focus();
    await page.keyboard.press("Shift+ArrowRight");
    const ready = board.locator(".board-column", { hasText: "ready" });
    await ready.locator(".card[data-pending]", { hasText: "Write the note" }).waitFor();
    await board.locator(".card", { hasText: "Ship" }).dragTo(board.locator(".board-column", { hasText: "closed" }));
    await board.locator('.board-column[aria-label="closed"] .card[data-pending]', { hasText: "Ship" }).waitFor();
    await board.getByRole("button", { name: "Draft moves" }).click();
    assert.equal(await field.inputValue(), "Move “Write the note” to ready\nMove “Ship” to closed");
    const refs = await page
      .locator(".composer .refs-row .ref")
      .evaluateAll((chips) => chips.map((c) => c.getAttribute("data-ref")));
    assert.equal(refs[0], "task:1", "a moved card's ref travels with the draft");
    await board.getByRole("button", { name: "Undo all" }).click();
    assert.equal(await board.locator(".card[data-pending]").count(), 0);
    await field.fill("");

    const table = canvas.locator(".view-table");
    const row = (key: string) => table.locator("tbody tr", { hasText: key });
    await row("117").locator("select").selectOption("Sol");
    await row("204").getByRole("button", { name: "Edit priority: 1" }).click();
    await row("204").locator("input[type=number]").fill("3");
    await page.keyboard.press("Enter");
    await row("117").locator("input[type=checkbox]").check();
    assert.equal(await table.locator("td[data-pending]").count(), 3, "each edited cell is drawn pending");
    assert.equal(
      await row("117").locator("td[data-pending]").first().getAttribute("title"),
      "was Mira",
      "the old value stays reachable",
    );
    await canvas.getByText("first change: 117 owner").waitFor();
    await table.getByRole("button", { name: "Draft changes" }).click();
    const text = "Change these cells:\n117 · owner: Mira → Sol\n204 · priority: 1 → 3\n117 · skip: no → yes";
    await page.waitForTimeout(300);
    if ((await field.inputValue()) !== text)
      await page.locator(".composer .drafting").getByRole("button", { name: "Use" }).click();
    assert.equal(await field.inputValue(), text);
    assert.equal(messages(), before, "a draft records nothing before Send");
    assert.equal(await table.locator("td[data-pending]").count(), 3, "the changes stay pending until the rows say so");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

function writeView(dir: string, name: string, view: unknown) {
  mkdirSync(join(dir, "instruments"), { recursive: true });
  writeFileSync(join(dir, "instruments", name), JSON.stringify(view));
}
