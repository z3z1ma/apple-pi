// node --test test/machine-rail.test.mjs (installed Chrome; no relay or account required)
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const entry = `
import {createRoot} from 'react-dom/client';
import './src/ui/tokens.css';
import './src/ui/base.css';
import {RemoteDirectory} from './src/ui/remote-directory.tsx';
import {useRemoteRail} from './src/ui/remote-rail.tsx';
import './src/ui/rail.css';
import "./src/ui/rail-compact.css";
function Rail() {
  const rail = useRemoteRail({network:true,host:{hostname:'laptop'}},'',{view:'trajectory'},1);
  return <aside className="rail"><div className="rail-spine"/><div className="rail-scroll" data-custom>
    <section className="roster" data-busy-workspace><div className="agents">
      {rail.header}{rail.localOpen && <div id="local"/>}{rail.rows}
    </div></section>
  </div></aside>;
}
createRoot(document.body).render(<RemoteDirectory enabled><Rail/></RemoteDirectory>);
`;
function peer(id, owner, host, user) {
  const cwd = owner === "me" ? "/projects/code" : undefined;
  return {
    id,
    owner,
    host,
    user,
    online: true,
    agents: [
      { id: "lead", name: "Lead", cwd, state: "idle", visibility: "read" },
      {
        id: "child",
        name: "Child",
        ...(id === "one" ? { startedBy: "lead" } : { parent: "lead" }),
        cwd,
        state: "idle",
        visibility: "read",
      },
    ],
  };
}

test("machines remain sibling disclosures across owners, with independent directory and agent folds", async (t) => {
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
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.setDefaultTimeout(5000);
  await page.route("**/*", (route) =>
    route.request().url().endsWith("/api/network")
      ? route.fulfill({
          json: {
            online: true,
            self: { id: "home", host: "laptop", owner: "me", user: "me" },
            peers: [
              peer("mine", "me", "box", "a_long_personal_username"),
              peer("one", "lee", "pool", "lee"),
              peer("two", "sam", "pool", "sam"),
            ],
          },
        })
      : route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }),
  );
  await page.goto("http://rail.test/");
  for (const file of outputFiles) {
    if (file.path.endsWith(".css")) await page.addStyleTag({ content: file.text });
    if (file.path.endsWith(".js")) await page.addScriptTag({ content: file.text });
  }
  const headings = page.locator(".machine-fold");
  await headings.nth(3).waitFor({ timeout: 5000 });
  assert.deepEqual(await page.locator(".machine-name").allTextContents(), ["laptop", "box", "lee@pool", "sam@pool"]);
  assert.deepEqual(await page.locator(".rail-owner .rail-label").allTextContents(), [
    "Mine",
    "Shared by lee",
    "Shared by sam",
  ]);
  for (const width of [220, 268, 360]) {
    await page.locator(".rail").evaluate((el, w) => (el.style.width = w + 48 + "px"), width);
    const boxes = await headings.evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = (sel) => node.querySelector(sel).getBoundingClientRect();
        const box = node.parentElement.getBoundingClientRect();
        // Measure the center, not the animated bounding edge of the rotating caret.
        const caret = rect(".machine-chevron");
        return [box.x, box.width, box.height, rect(".machine-name").x, Math.round(caret.x + caret.width / 2)];
      }),
    );

    for (const box of boxes) assert.deepEqual(box, boxes[0]);
    assert.ok(
      await headings.evaluateAll((nodes) =>
        nodes.every((node) => {
          const name = node.querySelector(".machine-name").getBoundingClientRect();
          const status = node.parentElement.querySelector(".machine-status").getBoundingClientRect();
          return name.right <= status.left && name.width > 0;
        }),
      ),
    );
    assert.ok(await page.locator(".rail-scroll").evaluate((el) => el.scrollWidth <= el.clientWidth));
  }
  const shared = page.locator('[data-remote-host="one"]');
  const mine = page.locator('[data-remote-host="mine"]');
  assert.equal(await shared.locator(".machine-actions").count(), 0);
  assert.equal(await mine.locator(".machine-actions button").count(), 2);
  for (const host of [shared, mine]) {
    const marks = await host
      .locator(".trajectory .mark")
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().x));
    assert.ok(marks[1] > marks[0]);
  }
  await shared.locator(".rollup .fold").click();
  await shared.locator(".agent-row").nth(1).waitFor({ state: "detached", timeout: 2000 });
  assert.equal(await shared.locator(".agent-row").count(), 1);
  assert.equal(await shared.locator(".directory-heading").count(), 0);
  await mine.locator(".directory-heading button").click();
  await mine.locator(".agent-row").first().waitFor({ state: "detached", timeout: 2000 });
  await mine.locator(".directory-heading button").click();
  await mine.locator(".agent-row").nth(1).waitFor();
  await shared.locator(".machine-chevron").click();
  await shared.locator(".machine-contents").waitFor({ state: "detached", timeout: 2000 });
  assert.equal(await shared.locator(".machine-contents").count(), 0);
  assert.equal(await mine.locator(".agent-row").count(), 2);
  await headings.first().locator(".machine-chevron").click();
  await page.locator("#local").waitFor({ state: "detached", timeout: 2000 });
  assert.equal(await page.locator("#local").count(), 0);
  assert.equal(await mine.locator(".agent-row").count(), 2);
  await mine.locator(".machine-name").click();
  await mine.locator(".machine-contents").waitFor({ state: "detached" });
  await mine.locator(".machine-chevron").click();
  await mine.locator(".agent-row").nth(1).waitFor();
  assert.deepEqual(errors, []);
});
