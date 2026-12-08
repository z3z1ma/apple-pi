import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBrowser, openTask, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

function writeView(dir: string, name: string, view: unknown) {
  mkdirSync(join(dir, "instruments", "data"), { recursive: true });
  writeFileSync(join(dir, "instruments", name), JSON.stringify(view));
}

async function opened(title: string, files: (dir: string) => void, name: string) {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "create_task", { title, path: dir });
  files(dir);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(server.launch());
  await openTask(page, title);
  await page.locator(".instruments button", { hasText: name }).click();
  return {
    page,
    canvas: page.locator(".instrument .authored .canvas"),
    close: async () => (await browser.close(), await host.stop(), await server.close()),
  };
}

test("a press on a bar writes its datum to state and a table bound to it narrows; the keys read and pick bars too", async () => {
  const runs = Array.from({ length: 12 }, (_, i) => ({
    name: `case ${i + 1}`,
    status: ["passed", "failed", "skipped"][i % 3 === 0 ? 1 : i % 4 === 0 ? 2 : 0],
  }));
  const { page, canvas, close } = await opened(
    "Drill",
    (dir) => {
      writeView(dir, "drill.json", {
        state: { pick: null },
        data: {
          runs: { file: "instruments/data/runs.json" },
          shown: {
            sql: "SELECT name, status FROM runs WHERE ? IS NULL OR status = ? ORDER BY name",
            params: [{ $state: "/pick/status" }, { $state: "/pick/status" }],
            from: ["runs"],
          },
        },
        root: "page",
        elements: {
          page: { type: "Stack", props: {}, children: ["chart", "picked", "table"] },
          chart: {
            type: "Chart",
            props: { mark: "bar", rows: { $state: "/data/runs" }, x: "status", selected: { $bindState: "/pick" } },
          },
          picked: {
            type: "Text",
            props: { text: { $template: "picked ${/pick/status} ${/pick/count}" } },
            visible: { $state: "/pick" },
          },
          table: {
            type: "Table",
            props: { columns: ["name", { label: "status", format: "status" }], rows: { $state: "/data/shown" } },
          },
        },
      });
      writeFileSync(join(dir, "instruments", "data", "runs.json"), JSON.stringify(runs));
    },
    "drill",
  );
  try {
    const rows = canvas.locator(".view-table tbody tr");
    await rows.nth(11).waitFor();
    const plot = canvas.locator(".chart-plot svg");
    const box = (await plot.boundingBox())!;
    const failed = runs.filter((r) => r.status === "failed").length;
    // Categories keep their first-seen order: failed, passed, skipped; the first bar is failed.
    const bar = (await canvas.locator(".chart-plot .series rect").first().boundingBox())!;
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height - 4);
    assert.match(
      await canvas.locator(".readout").innerText(),
      new RegExp(`failed\\s+status\\s+${failed}|failed[\\s\\S]*${failed}`),
      "the reading names the bar and its count",
    );
    await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height - 4);
    await canvas.getByText(`picked failed ${failed}`).waitFor();
    await page.waitForFunction(
      (n) => document.querySelectorAll(".instrument .view-table tbody tr").length === n,
      failed,
    );
    assert.deepEqual(
      new Set(await canvas.locator(".view-table tbody tr .state-word").allInnerTexts()),
      new Set(["failed"]),
      "the table shows only the picked status",
    );
    assert.equal(await canvas.locator(".chart-plot rect[data-picked]").count(), 1, "the picked bar is marked");

    await page.mouse.move(0, 0);
    await plot.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await canvas.getByText(/^picked passed \d+$/).waitFor();
    await page.waitForFunction(
      (n) => document.querySelectorAll(".instrument .view-table tbody tr").length === n,
      runs.filter((r) => r.status === "passed").length,
    );
    assert.ok(box.width > 0);
  } finally {
    await close();
  }
});

test("fifty thousand rows draw as a line and as points within a measured time, and the page keeps answering the pointer", async () => {
  const n = 50_000;
  const t0 = Date.parse("2026-01-01T00:00:00Z");
  const rows = Array.from({ length: n }, (_, i) => ({
    at: new Date(t0 + i * 60_000).toISOString(),
    ms: 100 + 80 * Math.sin(i / 500) + ((i * 7919) % 97),
    host: `h${i % 3}`,
  }));
  const { page, canvas, close } = await opened(
    "Large",
    (dir) =>
      writeView(dir, "large.json", {
        state: { rows },
        root: "page",
        elements: {
          page: { type: "Stack", props: {}, children: ["line", "dots"] },
          line: { type: "Chart", props: { mark: "line", rows: { $state: "/rows" }, x: "at", y: "ms", series: "host" } },
          dots: { type: "Chart", props: { mark: "scatter", rows: { $state: "/rows" }, x: "at", y: "ms" } },
        },
      }),
    "large",
  );
  try {
    const started = Date.now();
    await canvas.locator(".chart-plot svg").nth(1).waitFor({ timeout: 60_000 });
    const drawn = Date.now() - started;
    const nodes = await canvas.locator(".chart-plot svg *").count();
    const points = await canvas
      .locator(".chart-plot svg path")
      .evaluateAll((paths) => paths.reduce((sum, p) => sum + (p.getAttribute("d")?.split(/[ML]/).length ?? 0), 0));
    // Measured at about 300 ms to draw and 50 ms to answer a pointer move; the bounds leave a wide margin.
    // A pointer move over each plot, timed from the event to the next frame with the reading drawn.
    const answers: number[] = [];
    for (const i of [0, 1]) {
      const box = (await canvas.locator(".chart-plot svg").nth(i).boundingBox())!;
      for (const f of [0.2, 0.5, 0.8]) {
        const before = Date.now();
        await page.mouse.move(box.x + box.width * f, box.y + 60);
        await canvas.locator(".readout").waitFor();
        answers.push(Date.now() - before);
      }
    }
    console.log(
      `50k rows: drawn in ${drawn} ms, ${nodes} svg nodes, ${points} path vertices, pointer answers ${answers.join(", ")} ms`,
    );
    assert.ok(nodes < 200, `the plots stay a few hundred nodes, not one per row (${nodes})`);
    assert.ok(drawn < 3_000, `drawn in ${drawn} ms`);
    assert.ok(Math.max(...answers) < 500, `the reading follows the pointer (${answers.join(", ")} ms)`);
  } finally {
    await close();
  }
});

test("the chart gallery draws every kind with no error in place", async () => {
  const { copyFileSync } = await import("node:fs");
  const { page, canvas, close } = await opened(
    "Gallery",
    (dir) => (
      mkdirSync(join(dir, "instruments"), { recursive: true }),
      copyFileSync(
        join(import.meta.dirname, "fixtures", "views", "charts.json"),
        join(dir, "instruments", "charts.json"),
      )
    ),
    "charts",
  );
  try {
    await canvas.locator(".view-gauge").first().waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".instrument .chart-plot svg").length >= 20);
    assert.deepEqual(await canvas.locator(".view-error").allInnerTexts(), []);
    assert.equal(await canvas.locator(".chart-empty").count(), 0, "no kind falls back to its empty state");
  } finally {
    await close();
  }
});
