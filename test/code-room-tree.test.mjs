// node --test test/code-room-tree.test.mjs (installed Chrome; all requests intercepted)
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { RoomCatalog } from "../src/ui/code-room-catalog.ts";

test("an interrupted catalog resumes at the last complete page, ignoring late replies", async () => {
  const catalog = new RoomCatalog();
  const paths = Array.from({ length: 2200 }, (_, i) => `src/${i}.ts`);
  const fetch = async (offset) => ({ paths: paths.slice(offset, offset + 100), total: paths.length });
  const visible = [];
  const append = (batch) => visible.push(...batch);
  await catalog.read(fetch, () => true, append);
  assert.equal(visible.length, 2000);
  catalog.more();
  let current = true;
  const pending = catalog.read(fetch, () => current, append);
  current = false;
  await pending;
  assert.equal(visible.length, 2000);
  await assert.rejects(
    catalog.read(
      async () => ({ paths: [], total: 2200 }),
      () => true,
      append,
    ),
    /Incomplete/,
  );
  await catalog.read(fetch, () => true, append);
  assert.deepEqual(visible, paths);
  assert.ok(catalog.complete);
});

const entry = `
import {createRoot} from 'react-dom/client';
import './src/ui/tokens.css';
import './src/ui/base.css';
import './src/ui/codebase.css';
import {RoomTree} from './src/ui/code-room-tree.tsx';
const root = createRoot(document.body);
const file = (path) => ({path, saved:true});
window.client = {scope:{tab:'one',access:'guest'}, entry:{repository:true},
 doc:{view:{files:[], path:'', members:[]}, buffer:{dirty:false}}};
window.opened = [];
function open(path) {
  window.opened.push(path);
  const view = client.doc.view;
  view.path = path;
  if (!view.files.some(f=>f.path===path)) view.files.push(file(path));
  render();
}
window.render = (visible=true)=>root.render(visible ?
  <div className="codebase-explorer" style={{width:'190px',height:'360px'}}>
    <RoomTree client={client} onOpen={open}/>
  </div> : null);
render();
`;

test("virtual session files open from the scoped tree, survive remount and never browse for pins", async (t) => {
  const { outputFiles } = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" },
    bundle: true,
    jsx: "automatic",
    outdir: "out",
    write: false,
    loader: { ".woff2": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const errors = [];
  const requests = [];
  const paths = Array.from({ length: 235 }, (_, i) => `src/file-${i}.ts`);
  page.on("pageerror", (err) => errors.push(err.message));
  await page.route("**/*", (route) => {
    const request = route.request();
    if (request.url() === "http://tree.test/")
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
    if (!request.url().endsWith("/api/network/code-room")) {
      errors.push(request.url());
      return route.abort();
    }
    const body = request.postDataJSON();
    requests.push(body);
    const matched = paths.filter((p) => p.includes(body.query));
    return route.fulfill({ json: { paths: matched.slice(body.offset, body.offset + 100), total: matched.length } });
  });
  await page.goto("http://tree.test/");
  for (const file of outputFiles) {
    if (file.path.endsWith(".css")) await page.addStyleTag({ content: file.text });
    if (file.path.endsWith(".js")) await page.addScriptTag({ content: file.text });
  }
  const row = (path) => page.locator(`[data-item-path="${path}"]`);
  const search = page.getByRole("searchbox");
  const scroll = page.locator("[data-file-tree-virtualized-scroll]");
  await row("src/").click();
  await row("src/file-0.ts").click();
  await row("src/file-1.ts").press("Enter");
  await page.locator(".room-tree-progress").waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => window.opened), paths.slice(0, 2));
  assert.ok((await page.locator('[data-item-type="file"]').count()) < 100);
  await search.fill("FILE-234");
  await row(paths.at(-1)).waitFor();
  assert.equal(await page.getByText("No matching files.").count(), 0);
  await search.press("Enter");
  await page.waitForFunction(() => client.doc.view.path === "src/file-234.ts");
  await page.waitForFunction(() => document.querySelector(".room-tree-search").value === "");
  await page.locator('[data-item-path="src/file-234.ts"][data-item-selected]').waitFor();
  await scroll.evaluate((el) => (el.scrollTop = 700));
  await row("src/file-25.ts").waitFor();
  await page.evaluate(() => render(false));
  await search.waitFor({ state: "detached" });
  await page.evaluate(() => render());
  await row("src/file-25.ts").waitFor();
  assert.equal(await scroll.evaluate((el) => el.scrollTop), 700);
  await page.evaluate(() => {
    window.client = {
      scope: { tab: "two" },
      entry: {},
      doc: {
        view: {
          files: [{ path: "docs/spec.md", saved: false }],
          members: [{ key: "peer", path: "docs/spec.md", name: "Jo" }],
          path: "docs/spec.md",
        },
        buffer: { dirty: false },
      },
    };
    render();
  });
  await row("docs/spec.md").waitFor();
  assert.equal(await row("src/").count(), 0);
  assert.match(await row("docs/spec.md").textContent(), /●.*\+1/);
  await page.evaluate(() => {
    client.doc.view.files.push({ path: "docs/new.md", saved: true });
    render();
  });
  await row("docs/new.md").click();
  await page.getByText("1 unsaved").click();
  await row("docs/new.md").waitFor({ state: "detached" });
  await row("docs/spec.md").waitFor();
  assert.deepEqual(
    requests,
    [0, 100, 200].map((offset) => ({ type: "browse", tab: "one", access: "guest", query: "", offset })),
  );
  await page.evaluate(() => {
    client.ended = true;
    render();
  });
  await search.waitFor({ state: "detached" });
  assert.equal(await page.locator("[data-item-path]").count(), 0);
  assert.deepEqual(errors, []);
});
