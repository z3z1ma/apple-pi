// Render with the editor's export function, not a second approximation of the drawing.
// The checkout crosses the browser boundary as structured data; only packaged JS runs.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { canvasRegion, parseDiagram, type Box, type Diagram } from "../core/canvas.ts";
import { decodedAsset, ui } from "../server-assets.ts";
import { offlineBrowser, openPreview } from "./offline.ts";

const usage = "usage: apple-pi preview-canvas <checkout.json> <new.png> [--box=x,y,w,h]";
const shell = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css">
<script type="module">import {canvasPng} from "/canvas-art.js"; window.canvasPng = canvasPng;</script>`;

declare function canvasPng(items: Diagram["items"], box?: Box, onTruncated?: (ids: string[]) => void): Promise<Blob>;

async function render({ items }: Diagram, box: Box | undefined) {
  const browser = await offlineBrowser();
  const watchdog = setTimeout(() => {
    void browser.close();
  }, 30000);
  try {
    const page = await browser.newPage({ serviceWorkers: "block" });
    let failure: string | undefined;
    await openPreview(
      page,
      shell,
      (message) => {
        failure ??= message;
      },
      async (path) => {
        if (path !== "/canvas-art.js") return undefined;
        const file = ui("canvas-art.js", "text/javascript");
        return { contentType: file[1], body: await decodedAsset(file) };
      },
    );
    if (failure) throw new Error(failure);
    // Cross the Playwright boundary as one string, not 100,000 serialized pen point objects.
    return await page.evaluate(
      async ({ items, box }) => {
        let truncated: string[] = [];
        const blob = await canvasPng(JSON.parse(items), box, (ids) => {
          truncated = ids;
        });
        return { png: (await blob.bytes()).toBase64(), truncated };
      },
      { items: JSON.stringify(items), box },
    );
  } finally {
    clearTimeout(watchdog);
    await browser.close();
  }
}

function crop(value: string): Box {
  const fields = value.split(",");
  if (fields.length !== 4 || fields.some((s) => !s.trim())) throw new Error(usage);
  const [x, y, w, h] = fields.map(Number);
  const result = canvasRegion.safeParse({ x, y, w, h });
  if (!result.success) throw new Error(usage);
  return result.data;
}

async function main() {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(3),
    allowPositionals: true,
    options: { box: { type: "string" } },
  });
  const [input, output] = positionals;
  if (!input || !output || positionals.length !== 2) throw new Error(usage);
  const box = values.box === undefined ? undefined : crop(values.box);
  const diagram = parseDiagram(JSON.parse(await readFile(input, "utf8")));
  const { png, truncated } = await render(diagram, box);
  await writeFile(output, Buffer.from(png, "base64"), { flag: "wx", mode: 0o600 });
  if (truncated.length) {
    const rest = truncated.length > 20 ? ` (+${truncated.length - 20} more)` : "";
    console.error(`Truncated labels: ${truncated.slice(0, 20).join(", ")}${rest}`);
  }
  console.log(resolve(output));
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
