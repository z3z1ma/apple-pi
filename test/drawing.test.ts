import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import {
  launchBrowser,
  openTask,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

const heavy = /\/chunks\/(mermaid|plot|math|katex|elk)[\w-]*\.js$/;

// A server that stands for the rest of the internet: anything that reaches it left the page.
async function elsewhere() {
  const hits: string[] = [];
  const server = createServer((request, response) => (hits.push(request.url ?? ""), response.end("")));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { hits, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

const fence = (language: string, body: string) => "```" + language + "\n" + body + "\n```";

const message = (away: string) =>
  [
    "The plan, drawn:",
    fence(
      "mermaid",
      `flowchart LR\n  scan[Scan input] --> parse[Parse tokens] --> check{Valid?}\n  check -->|yes| emit[Emit]\n  check -->|no| scan\n  click scan call alert()\n  x["<img src=${away}/mermaid.png onerror=window.ran=1>"]`,
    ),
    fence(
      "vega-lite",
      JSON.stringify({
        data: {
          values: [
            { agent: "Mira", cost: 4 },
            { agent: "Sol", cost: 7 },
            { agent: "Ada", cost: 2 },
          ],
        },
        mark: "bar",
        encoding: { x: { field: "agent", type: "nominal" }, y: { field: "cost", type: "quantitative" } },
      }),
    ),
    "Inline $e^{i\\pi} + 1 = 0$ and a price of $5 and $10 stay words.",
    "$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$",
    fence("math", "\\href{" + away + "/katex}{\\sum_{k=1}^n k}"),
    fence(
      "svg",
      `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="60" onload="parent.ran=1"><script>parent.ran=1</script><image href="${away}/svg.png" width="10" height="10"/><rect x="4" y="4" width="152" height="52" fill="none" style="stroke: var(--fg-3)"/><text x="16" y="36">drawn</text></svg>`,
    ),
    fence("vega-lite", JSON.stringify({ data: { url: `${away}/data.csv` }, mark: "point" })),
    fence("mermaid", "flowchart LR\n  a --> -->"),
    "And one still open:",
    "```mermaid\nflowchart LR\n  half -->",
  ].join("\n\n");

test("an agent's message draws Mermaid, Vega-Lite, math and SVG in the interface's colours; a broken block shows its source and error; nothing in them runs or leaves the page; a page without them loads none of the libraries", async () => {
  const away = await elsewhere();
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux } = scriptedProvider({ Mira: [say(message(away.url))] });
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const fetched: string[] = [];
    page.on("request", (request) => fetched.push(request.url()));
    await page.goto(server.launch());
    await page.locator(".hostbar").waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(
      fetched.filter((url) => heavy.test(url)),
      [],
      "a page with no drawing loads no drawing library",
    );

    await send(host, "Mira", "Draw it.");
    await settled(host);
    const origin = new URL(server.url).origin;
    await page.goto(`${origin}/t/Mira`);
    const log = page.locator(".log");
    const drawings = (kind: string) => log.locator(`.drawing[data-kind="${kind}"]`);
    const diagram = drawings("mermaid").first().locator(".drawing-box svg");
    await diagram.waitFor();
    assert.match((await diagram.textContent()) ?? "", /Parse\s*tokens/, "the flowchart's labels are drawn");
    const bars = drawings("vega-lite").first().locator(".drawing-box svg .mark-rect path");
    await until(async () => (await bars.count()) === 3, "three bars");
    assert.match(
      await drawings("vega-lite").first().locator(".drawing-box svg").innerHTML(),
      /Mira/,
      "the axis names each bar",
    );
    await log.locator(".md p math").first().waitFor();
    assert.match(await log.locator(".md p", { has: page.locator("math") }).innerText(), /stay words/);
    await log.locator(".md p", { hasText: "a price of $5 and $10 stay words." }).waitFor();
    await drawings("math").first().locator("math[display=block]").waitFor();
    const picture = drawings("svg").locator(".drawing-box img");
    await picture.waitFor();
    assert.ok(
      await picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth === 160),
      "the SVG is drawn as an image",
    );

    const broken = drawings("mermaid").nth(1);
    await broken.locator(".view-error").waitFor();
    assert.match(await broken.innerText(), /a --> -->/, "the broken source is shown");
    const refused = drawings("vega-lite").nth(1).locator(".view-error");
    await refused.waitFor();
    assert.match(await refused.innerText(), /reads no URL/);
    const open = drawings("mermaid").nth(2);
    assert.match(await open.innerText(), /half -->/, "an open fence shows its source as it arrives");
    assert.equal(await open.locator(".view-error").count(), 0, "and no error");

    const fill = () =>
      diagram
        .locator(".node rect, .node polygon")
        .first()
        .evaluate((node) => getComputedStyle(node).fill);
    const label = () =>
      drawings("vega-lite").first().locator(".drawing-box svg .role-axis-label text").first().getAttribute("fill");
    const [lightFill, lightLabel] = [await fill(), await label()];
    await page.locator(".btn.theme").click();
    await until(
      async () => (await fill()) !== lightFill && (await label()) !== lightLabel,
      "the drawings follow the theme",
    );

    const [darkFill, darkLabel] = [await fill(), await label()];
    await page.locator(".hostbar .do-anything").click();
    await page.locator("dialog.palette[open]").getByRole("combobox").fill("theme nord");
    await page.keyboard.press("Enter");
    await until(
      async () => (await fill()) !== darkFill && (await label()) !== darkLabel,
      "the drawings adopt a different palette in the same mode",
    );

    await page.setViewportSize({ width: 420, height: 900 });
    await until(
      async () => (await page.evaluate(() => document.documentElement.scrollWidth)) <= 420,
      "nothing drawn overflows a narrow page",
    );

    await page.waitForTimeout(500);
    assert.equal(
      await page.evaluate(() => (window as unknown as { ran?: number }).ran),
      undefined,
      "no script or handler from agent content ran",
    );
    assert.deepEqual(away.hits, [], "nothing reached another server");
    assert.deepEqual(
      fetched.filter((url) => url.startsWith(away.url)),
      [],
      "the page asked nothing of another server",
    );
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
    away.close();
  }
});

test("inline SVGs fit the conversation without filling a wide screen or stretching small drawings", async () => {
  const text = [
    '<svg viewBox="0 0 800 300"/>',
    '<svg width="1200" height="2400" viewBox="0 0 1200 2400"/>',
    '<svg width="160" height="60"/>',
  ]
    .map((svg) => fence("svg", svg))
    .join("\n\n");
  const { faux } = scriptedProvider({ Mira: [say(text)] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Draw it.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
    const link = new URL(server.launch());
    link.pathname = "/t/Mira";
    await page.goto(link.href);
    // Images mount independently as their drawings enter view. Index the stable blocks, not loaded images.
    const drawings = page.locator('.log .drawing[data-kind="svg"]');
    const size = async (index: number) => {
      const image = drawings.nth(index).locator("img");
      await image.waitFor({ state: "visible" });
      return image.evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        return [img.width, img.height] as const;
      });
    };
    const [width, height] = await size(0);
    assert.ok(width >= 600 && width <= 800 && Math.abs(height - (width * 3) / 8) <= 1);
    const [w, h] = await size(1);
    assert.ok(h > 0 && h <= 550 && Math.abs(h - w * 2) <= 1);
    assert.deepEqual(await size(2), [160, 60]);
    await page.setViewportSize({ width: 420, height: 900 });
    assert.ok((await size(0))[0] <= 420);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

const view = {
  root: "page",
  data: { tasks: { sql: "SELECT title, id * 10 AS weight FROM tasks ORDER BY id" } },
  elements: {
    page: { type: "Stack", props: {}, children: ["plot", "picked", "diagram"] },
    plot: {
      type: "Plot",
      props: {
        spec: {
          mark: "bar",
          encoding: { x: { field: "title", type: "nominal" }, y: { field: "weight", type: "quantitative" } },
        },
        data: { $state: "/data/tasks" },
      },
      on: { press: { action: "setState", params: { statePath: "/picked", value: { $state: "/event/title" } } } },
    },
    picked: { type: "Text", props: { text: { $template: "picked ${/picked}" } } },
    diagram: {
      type: "Diagram",
      props: { source: "sequenceDiagram\n  Mira->>Sol: review the parser\n  Sol-->>Mira: two findings" },
    },
  },
};

const tasks = [
  "# Parser",
  fence(
    "mermaid",
    "gantt\n  dateFormat YYYY-MM-DD\n  section Parser\n  Scan :done, a, 2026-12-01, 2d\n  Parse :active, b, after a, 3d\n  Check : c, after b, 2d",
  ),
  fence("mermaid", "sequenceDiagram\n  Human->>Mira: fix the parser\n  Mira->>Sol: review\n  Sol-->>Mira: approved"),
].join("\n\n");

async function workspace(run: (page: Page, host: Awaited<ReturnType<typeof startHost>>, dir: string) => Promise<void>) {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Review the parser", path: dir, body: tasks });
  mkdirSync(join(dir, "instruments"));
  writeFileSync(join(dir, "instruments", "drawn.json"), JSON.stringify(view));
  writeFileSync(
    join(dir, "instruments", "page.html"),
    `<div id=plot></div><div id=diagram></div><p id=out></p><script>
applePi.render(plot, { type: "Plot", props: { spec: { data: { values: [{ k: "a", n: 3 }, { k: "b", n: 5 }] }, mark: "bar", encoding: { x: { field: "k", type: "nominal" }, y: { field: "n", type: "quantitative" } } } }, on: { press: (d) => (out.textContent = "pressed " + d.k) } });
applePi.render(diagram, { type: "Diagram", props: { source: "flowchart LR\\n  page --> frame" } });
</script>`,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await openTask(page, "Review the parser");
    await run(page, host, dir);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
}

test("a task.md draws its diagrams; a view's Plot bound to SQL redraws as the rows change and a click on a mark carries its datum; an HTML page renders Plot and Diagram", () =>
  workspace(async (page, host) => {
    const description = page.locator(".md", { has: page.locator('.drawing[data-kind="mermaid"]') });
    await description.locator(".drawing svg").nth(1).waitFor();
    assert.match(await description.innerHTML(), /Parse/);
    assert.match(await description.innerHTML(), /approved/);

    await page.locator(".instruments button", { hasText: /^drawn$/i }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const bars = canvas.locator('.drawing[data-kind="vega-lite"] svg .mark-rect path');
    await until(async () => (await bars.count()) === 1, "one bar per task");
    await canvas.locator('.drawing[data-kind="mermaid"] svg', { hasText: "two findings" }).waitFor();
    await host.call(null, "task_create", { title: "Ship the parser" });
    await until(async () => (await bars.count()) === 2, "a bar for the new task");
    await bars.nth(1).click();
    await canvas.getByText("picked Ship the parser").waitFor();

    await page.locator(".instruments button", { hasText: /^page$/i }).click();
    const frame = page.frameLocator(".instrument.whole iframe");
    await frame.locator("#diagram svg", { hasText: "frame" }).waitFor();
    const framed = frame.locator("#plot svg .mark-rect path");
    await until(async () => (await framed.count()) === 2, "the page's plot");
    await framed.nth(1).click();
    await frame.locator("#out", { hasText: "pressed b" }).waitFor();
  }));
