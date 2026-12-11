import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, openTask, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

test("an authored CommitGraph renders aligned ancestry and binds a node through keyboard and pointer selection", async () => {
  const work = tempDir("apple-pi-graph-work-");
  const task = join(work, "task");
  const { faux } = scriptedProvider({});
  const host = await startHost(tempDir("apple-pi-graph-state-"), work, faux);
  await host.call(null, "create_task", { title: "History graph", path: task });
  mkdirSync(join(task, "instruments"), { recursive: true });
  const nodes = [
    { id: "merge", parents: ["main", "topic"], label: "Merge topic" },
    { id: "main", parents: ["root"], label: "Main commit" },
    { id: "topic", parents: ["root"], label: "Topic commit" },
    { id: "root", parents: ["older"], label: "Old commit" },
  ];
  writeFileSync(
    join(task, "instruments", "history.json"),
    JSON.stringify({
      root: "page",
      state: { selected: nodes[0] },
      elements: {
        page: { type: "Stack", props: {}, children: ["graph", "chosen"] },
        graph: { type: "CommitGraph", props: { nodes, selected: { $bindState: "/selected" } } },
        chosen: { type: "Text", props: { text: { $state: "/selected/label" } } },
      },
    }),
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(server.launch());
  await openTask(page, "History graph");
  await page.locator(".instruments button", { hasText: "history" }).click();
  const graph = page.getByRole("listbox", { name: "Commit history" });
  const rows = graph.getByRole("option");
  await rows.last().waitFor();
  assert.equal(await rows.count(), nodes.length);
  assert.equal(await rows.first().locator("svg path").count(), 2);
  assert.equal(await rows.last().locator("svg path[stroke-dasharray]").count(), 1);
  await rows.first().focus();
  await page.keyboard.press("ArrowDown");
  assert.equal(await rows.nth(1).evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Enter");
  await until(async () => (await rows.nth(1).getAttribute("aria-selected")) === "true", "keyboard selection");
  await until(
    async () => (await page.locator(".instrument .canvas").getByText("Main commit", { exact: true }).count()) === 2,
    "bound node label",
  );
  await rows.nth(2).click();
  await until(async () => (await rows.nth(2).getAttribute("aria-selected")) === "true", "pointer selection");
  assert.equal(await graph.getByRole("option", { selected: true }).count(), 1);
});
