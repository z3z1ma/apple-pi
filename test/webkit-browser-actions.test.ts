import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { webkit, type Page } from "playwright-core";

// Exercise the exact callAsyncJavaScript body, passing commands as data. This
// tests WebKit DOM behavior, not the native WKContentWorld or grant policy.
const source = readFileSync(new URL("../src-tauri/src/browser-actions.js", import.meta.url), "utf8");
type Result = { text?: string; value?: string | null; error?: string; nextOffset?: number };
type Run = (command: Record<string, unknown>) => Promise<Result>;
async function driver(page: Page) {
  const body = await page.evaluateHandle<Run>(`(async function(command) {${source}\n})`);
  return (action: string, args = {}) => body.evaluate((run, cmd) => run(cmd), { action, grant: "first", ...args });
}
function refFor(snapshot: Result, name: string) {
  const match = new RegExp(`(@\\d+-[a-f0-9]+) \\w+ "${name}"`).exec(snapshot.text ?? "");
  assert.ok(match, JSON.stringify(snapshot));
  return match[1]!;
}
const options = { skip: !process.env.APPLE_PI_TEST_WEBKIT && !existsSync(webkit.executablePath()), timeout: 30000 };

test(
  "WebKit snapshots hide field values and refs follow live nodes only in their grant and document",
  options,
  async (t) => {
    const browser = await webkit.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.setContent(`<h1>Example</h1><div hidden><button>Invisible</button></div>
    <label>Name<input value="Old"></label><input type=password value="Secret" aria-label="Private">
    <input aria-label="PIN" autocomplete="one-time-code" value="987654"><label>Notes<textarea>Draft</textarea></label><div contenteditable aria-label="Editor"><p>OtherDraft</p></div>
    <button onclick="this.replaceWith(this.cloneNode(true))">Replace</button>`);
    const run = await driver(page);
    const full = await run("snapshot");
    assert.match(full.text!, /Example/);
    assert.doesNotMatch(full.text!, /Old|Secret|987654|Draft|Invisible/);
    const snap = await run("snapshot", { interactive: true });
    assert.doesNotMatch(snap.text!, /Example|Old|Secret|Draft|Invisible/);
    const name = refFor(snap, "Name"),
      privateRef = refFor(snap, "Private"),
      button = refFor(snap, "Replace");
    assert.equal(refFor(full, "Name"), name);
    assert.match((await run("get", { ref: privateRef, field: "value" })).error!, /password/);
    assert.match((await run("get", { ref: refFor(snap, "PIN"), field: "value" })).error!, /sensitive/);
    assert.deepEqual(await run("get", { ref: name, field: "value" }), { value: "Old" });
    assert.deepEqual(await run("click", { ref: button }), {});
    assert.match((await run("click", { ref: button })).error!, /stale/);
    assert.notEqual(refFor(await run("snapshot"), "Replace"), button);
    assert.match((await run("get", { ref: name, field: "value", grant: "second" })).error!, /stale/);
    const after = refFor(await run("snapshot"), "Name");
    assert.notEqual(name, after);
    await page.goto("data:text/html,<input aria-label=Name>");
    const next = await driver(page);
    assert.notEqual(refFor(await next("snapshot"), "Name"), after);
    assert.match((await next("get", { ref: after, field: "value" })).error!, /stale/);
  },
);

test("WebKit editing, keyboard defaults, pointer targets, scroll and native select", options, async (t) => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<form onsubmit="event.preventDefault();document.title='submitted'"><input aria-label="Search"><input aria-label="Next"></form>
    <input aria-label="Locked" readonly><div contenteditable aria-label="Editor">Old</div>
    <select aria-label="Color" onchange="document.title=this.value"><option>red</option><option>blue</option><option disabled>green</option></select>
    <button onmouseover="document.title='hover'" onclick="document.title='click'">Press</button>
    <button disabled>Blocked</button><div style="height:3000px"></div>`);
  const run = await driver(page);
  const snap = await run("snapshot", { interactive: true });
  const ref = refFor(snap, "Search"),
    editor = refFor(snap, "Editor"),
    color = refFor(snap, "Color"),
    button = refFor(snap, "Press");
  const text = `'"; document.title='wrong'; \` 🥧`;
  assert.deepEqual(await run("fill", { ref, text }), {});
  assert.deepEqual(await run("type", { text: "ab" }), {});
  await run("press", { key: "ArrowLeft" });
  await run("press", { key: "Backspace" });
  assert.deepEqual(await run("get", { ref, field: "value" }), { value: text + "b" });
  await run("press", { key: "Tab" });
  assert.match((await run("snapshot")).text!, /"Next" focused=true/);
  await run("press", { key: "Shift+Tab" });
  await run("press", { key: "Enter" });
  assert.equal(await page.title(), "submitted");
  await run("fill", { ref, text: "" });
  assert.deepEqual(await run("get", { ref, field: "value" }), { value: "" });
  assert.match((await run("fill", { ref: refFor(snap, "Locked"), text })).error!, /read-only/);
  assert.deepEqual(await run("fill", { ref: editor, text: "Edited" }), {});
  assert.deepEqual(await run("get", { ref: editor, field: "text" }), { value: "Edited" });
  assert.deepEqual(await run("select", { ref: color, value: "blue" }), {});
  assert.equal(await page.title(), "blue");
  assert.match((await run("select", { ref: color, value: "green" })).error!, /enabled/);
  await page.locator("select").focus();
  assert.deepEqual(await run("press", { key: "ArrowUp" }), {});
  assert.equal(await page.title(), "red");
  const rect = await page.getByText("Press", { exact: true }).boundingBox();
  assert.ok(rect);
  for (const args of [{ ref: button }, { x: rect.x + 3, y: rect.y + 3 }]) {
    for (const action of ["hover", "click"]) {
      assert.deepEqual(await run(action, args), {});
      assert.equal(await page.title(), action);
    }
  }
  assert.match((await run("click", { ref: refFor(snap, "Blocked") })).error!, /disabled/);
  await page.evaluate(() => {
    const cover = document.body.appendChild(document.createElement("div"));
    cover.style.cssText = "position: fixed; inset: 0; z-index: 100;";
  });
  assert.match((await run("click", { ref: button })).error!, /covered/);
  assert.deepEqual(await run("scroll", { dy: 100 }), {});
  assert.equal(await page.evaluate(() => window.scrollY), 100);
});

test("WebKit validates commands and paginates bounded results", options, async (t) => {
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<p>${"x".repeat(10001)}</p>` + "<button>More</button>".repeat(505));
  const run = await driver(page);
  const first = await run("snapshot", { interactive: true });
  assert.equal(first.nextOffset, 500);
  const more = await run("snapshot", { interactive: true, offset: first.nextOffset });
  assert.equal(more.text!.split("\n").length, 5);
  assert.equal((await run("text")).nextOffset, 10000);
  assert.match((await run("text", { offset: 10000 })).text!, /^x\s+More/);
  assert.match((await run("text", { offset: -1 })).error!, /offset/);
  assert.match((await run("scroll", { dy: "1" })).error!, /pixel/);
  assert.match((await run("press", { key: "Meta+Q" })).error!, /Shift/);
  assert.match((await run("snapshot", { grant: "" })).error!, /grant/);
  assert.match((await run("eval")).error!, /Unknown/);
  await page.setContent(`<button>${"🥧".repeat(512)}</button>`.repeat(60));
  const unicode = await run("snapshot", { interactive: true });
  assert.ok(unicode.nextOffset && unicode.nextOffset < 60);
  assert.ok(Buffer.byteLength(unicode.text!) < 32100);
});
