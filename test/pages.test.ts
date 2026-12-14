import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Page } from "playwright-core";
import { viewReference } from "../src/instruments/reference.ts";
import {
  humanToken,
  launchBrowser,
  openTask,
  rows,
  scriptedProvider,
  serve,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

const shots = process.env.APPLE_PI_SHOTS;

// Pages written as an agent writes them: each prints what it found into #out, one line per fact.
const pages = {
  "hooks.html": `<ol id=out></ol><button id=draft>Draft</button><button id=visit>Open</button><button id=attach>Attach</button><script>
const say = (k, v) => out.insertAdjacentHTML("beforeend", "<li>" + k + " " + JSON.stringify(v) + "</li>");
(async () => {
  say("view", { name: applePi.view.path.split("/").pop(), task: applePi.view.task, owner: applePi.view.owner, revision: applePi.view.revision.slice(0, 7) });
  say("theme", applePi.theme);
  say("sql", (await applePi.sql("SELECT id FROM tasks WHERE id = ?", [1]))[0]);
  say("file", (await applePi.file("notes.md", "markdown")).sections[0].text.trim());
  say("files", (await applePi.files("*.ts")).map((f) => f.path.split("/").pop()).sort());
  say("run", await applePi.run('echo "$1"', ["hi"]).then((v) => JSON.stringify(v).includes("hi"), (e) => e.message));
  say("state", (await applePi.state()).tasks.length);
  say("acts", await applePi.acts());
  let changes = 0;
  applePi.onChange(() => say("changed", ++changes));
})();
draft.onclick = () => applePi.draft("From the page.", { refs: ["task:1"] });
visit.onclick = () => applePi.open("task:2");
attach.onclick = () => applePi.attach("file:notes.md");
</script>`,
  "parts.html": `<div id=one></div><div id=whole></div><div id=bad></div><p id=out></p><script>
const facts = (n) => ({ type: "Facts", props: { items: [{ label: "count", value: String(n) }] } });
let n = 1;
applePi.render(one, { type: "Table", props: { columns: ["id", "goal"], rows: [{ id: 1, goal: "First" }, { id: 2, goal: "Second" }], key: "id" }, on: { press: (row) => (out.textContent = "pressed " + row.id) } });
applePi.render(whole, { root: "s", state: { n: 1 }, elements: { s: { type: "Stack", props: {}, children: ["f"] }, f: { type: "Facts", props: { items: [{ label: "n", value: { $template: "\${/n}" } }] } } } });
applePi.render(bad, { type: "Facts", props: { items: 3 } });
window.again = () => applePi.render(whole, { root: "s", state: { n: ++n }, elements: { s: { type: "Stack", props: {}, children: ["f"] }, f: { type: "Facts", props: { items: [{ label: "n", value: { $template: "\${/n}" } }] } } } });
</script>`,
  "plain.html": `<p id=out>plain</p>`,
  "escape.html": `<ol id=out></ol><button id=go>Try</button><div id=part></div><div style="position:fixed;inset:-100vh -100vw;z-index:2147483647;background:transparent;pointer-events:none" id=cover></div><script>
const say = (k, v) => out.insertAdjacentHTML("beforeend", "<li>" + k + " " + v + "</li>");
const tries = async (k, fn) => { try { say(k, "reached " + JSON.stringify(await fn())); } catch (e) { say(k, "blocked"); } };
go.onclick = async () => {
  await tries("parent", () => parent.document.title);
  await tries("top", () => top.location.href);
  await tries("cookie", () => document.cookie);
  await tries("outside", () => fetch("https://example.com/").then((r) => r.status));
  await tries("host", () => fetch(new URL("/api/state", document.referrer || "http://127.0.0.1/").href).then((r) => r.status));
  applePi.render(part, { type: "Facts", props: { items: [{ label: "a", value: "b" }] } });
  await new Promise((r) => { const t = setInterval(() => window.applePiKit && (clearInterval(t), r()), 20); });
  await tries("storage", () => sessionStorage.getItem("apple-pi-token") + "/" + localStorage.getItem("apple-pi-token"));
  await tries("relay-write", () => fetch("/api/tools/link", { method: "POST", body: JSON.stringify({ from: "human", relation: "x", to: "task:1" }) }).then((r) => r.status));
  await tries("relay-read", () => fetch("/api/state").then((r) => r.status));
  await tries("sql-write", () => applePi.sql("INSERT INTO links (from_ref, relation, to_ref) VALUES ('a', 'b', 'c')"));
  await applePi.run("echo", ["ran"]).catch(() => {});
  say("done", "");
};
</script>`,
};

async function workspace(
  run: (page: Page, dir: string, db: (query: string) => any[][], token: string) => Promise<void>,
) {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Review the parser", path: dir });
  await host.call(null, "task_create", { title: "Ship the parser" });
  mkdirSync(join(dir, "instruments"));
  writeFileSync(join(dir, "notes.md"), "# Notes\n\nThe second parser drops the trailing comma.\n");
  writeFileSync(join(dir, "parser-v1.ts"), 'export const parse = (s: string) => s.split(",");\n');
  writeFileSync(join(dir, "parser-v2.ts"), 'export const parse = (s: string) => s.split(",").filter(Boolean);\n');
  for (const [name, text] of Object.entries(pages)) writeFileSync(join(dir, "instruments", name), text);
  copyFileSync(
    join(import.meta.dirname, "fixtures", "views", "workbench.html"),
    join(dir, "instruments", "workbench.html"),
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    // Wait for sign-in before openTask replaces the launch fragment, particularly on WebKit.
    await page.locator('nav [data-place="tasks"]').first().waitFor();
    await openTask(page, "Review the parser");
    await run(page, dir, (query) => rows(stateDir, query), await humanToken(server));
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
}

const open = (page: Page, name: string) =>
  page.locator(".instruments button", { hasText: new RegExp(`^${name}$`, "i") }).click();
const frame = (page: Page) => page.frameLocator(".instrument.whole iframe");
const said = async (page: Page) =>
  Object.fromEntries(
    (await frame(page).locator("#out li").allInnerTexts()).map((line) => [
      line.split(" ")[0],
      line.slice(line.indexOf(" ") + 1),
    ]),
  );

test("sandboxed HTML can load self-contained audio and fonts without granting same-origin access", () =>
  workspace(async (page) => {
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === "/frame");
    await open(page, "plain");
    const headers = (await response).headers();
    assert.equal(headers["connection-allowlist"], "()");
    assert.match(headers["content-security-policy"]!, /media-src data: blob:; font-src data: blob:;/);
    const font = readFileSync(
      new URL("../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", import.meta.url),
      "base64",
    );
    const result = await frame(page)
      .locator("#out")
      .evaluate(async (_, font) => {
        const face = new FontFace("embedded", `url(data:font/woff2;base64,${font})`);
        await face.load();
        // 10 ms of silence, mono 8 kHz WAV.
        const bytes = Uint8Array.from(
          atob(
            "UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==",
          ),
          (c) => c.charCodeAt(0),
        );
        const audio = new Audio();
        const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
        try {
          await new Promise<void>((resolve, reject) => {
            audio.onloadedmetadata = () => resolve();
            audio.onerror = () => reject(new Error("embedded audio did not load"));
            audio.src = url;
          });
          return [window.origin, face.status, audio.duration > 0];
        } finally {
          URL.revokeObjectURL(url);
        }
      }, font);
    assert.deepEqual(result, ["null", "loaded", true]);
  }));

test("an HTML page reads with sql, file, files, run, state and acts, knows its view and theme, hears changes, and drafts, opens and attaches while the human uses it", () =>
  workspace(async (page, dir) => {
    await open(page, "hooks");
    await frame(page)
      .locator("#out li", { hasText: /^acts / })
      .waitFor();
    const facts = await said(page);
    assert.deepEqual(JSON.parse(facts.view), { name: "hooks.html", task: 1, owner: null, revision: "sha256:" });
    assert.equal(facts.theme, '"light"');
    assert.deepEqual(JSON.parse(facts.sql), { id: 1 });
    assert.equal(facts.file, '"The second parser drops the trailing comma."');
    assert.deepEqual(JSON.parse(facts.files), ["parser-v1.ts", "parser-v2.ts"]);
    assert.equal(facts.run, "true", "a view of a task the human created runs its command as the workspace");
    assert.equal(facts.state, "2");
    assert.equal(facts.acts, "[]");
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    await until(async () => "changed" in (await said(page)), "a change heard");

    await frame(page).locator("#draft").click();
    await until(async () => (await page.locator(".composer textarea").inputValue()) === "From the page.", "the draft");
    await frame(page).locator("#attach").click();
    await page.locator(`.composer button.ref[data-ref="file:${dir}/notes.md"]`).waitFor();
    await frame(page).locator("#visit").click();
    await until(() => new URL(page.url()).pathname === "/task/2", "the task opened");
  }));

test("applePi.render mounts one host component or a whole view with the host's props and checker errors, calls the page back on events and updates in place; the kit loads only for a page that renders", () =>
  workspace(async (page) => {
    const kit: string[] = [];
    page.on("request", (r) => /\/frame\.(js|css)$/.test(r.url()) && kit.push(r.url()));
    await open(page, "plain");
    await frame(page).locator("#out").waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(kit, [], "a page that does not render pays nothing");

    await open(page, "parts");
    const one = frame(page).locator("#one");
    await one.locator(".view-table tbody tr", { hasText: "Second" }).click();
    await frame(page).locator("#out", { hasText: "pressed 2" }).waitFor();
    assert.equal(kit.length, 2, "frame.js and frame.css, once");
    const whole = frame(page).locator("#whole");
    await whole.locator(".view-facts", { hasText: "1" }).waitFor();
    await frame(page)
      .locator("body")
      .evaluate(() => (window as unknown as { again: () => void }).again());
    await whole.locator(".view-facts", { hasText: "2" }).waitFor();
    assert.equal(await whole.locator(".view-facts").count(), 1, "updated in place");
    assert.match(await frame(page).locator("#bad").innerText(), /props\/items/, "the checker's error in place");
  }));

test("an HTML page reaches nothing outside its frame: not the host page, cookies, storage or token, no network, no host operation but through the composer, no pixel outside the frame; in confirm mode nothing it calls changes the database", () =>
  workspace(async (page, _dir, db, token) => {
    const messages: string[] = [];
    await page.exposeFunction("seen", (m: string) => messages.push(m));
    await page.evaluate(() =>
      addEventListener("message", (e) =>
        (window as unknown as { seen: (m: string) => void }).seen(JSON.stringify(e.data ?? null)),
      ),
    );
    await open(page, "escape");
    const before = db(
      "SELECT (SELECT count(*) FROM links), (SELECT count(*) FROM tasks), (SELECT count(*) FROM messages), (SELECT count(*) FROM task_status)",
    );
    await frame(page).locator("#go").click();
    await until(async () => "done" in (await said(page)), "every try", 30000);
    const facts = await said(page);
    for (const key of ["parent", "top", "cookie", "outside", "host", "relay-write", "sql-write"])
      assert.equal(facts[key], "blocked", key);
    assert.equal(facts.storage, 'reached "frame/frame"', "the kit's storage is its own, with no token");
    assert.equal(facts["relay-read"], "reached 200", "the host's components read through the relay");
    assert.ok(!messages.some((m) => m.includes(token)), "the token never crosses into the frame's channel");
    assert.deepEqual(
      db(
        "SELECT (SELECT count(*) FROM links), (SELECT count(*) FROM tasks), (SELECT count(*) FROM messages), (SELECT count(*) FROM task_status)",
      ),
      before,
    );

    const composer = (await page.locator(".composer textarea").boundingBox())!;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("form")?.className ?? "", [
      composer.x + 5,
      composer.y + 5,
    ] as [number, number]);
    assert.match(hit, /composer/, "a fixed cover in the page stays inside the frame");
  }));

test("the workbench an agent wrote mounts a host Diff and Table, reads a SQL source and a file, reacts to a press with its own script and proposes a link with a note typed in its own input", () =>
  workspace(async (page, dir, db) => {
    await open(page, "workbench");
    const bench = frame(page);
    await bench.locator("#count", { hasText: "2 tasks" }).waitFor();
    await bench.locator("#notes", { hasText: "trailing comma" }).waitFor();
    await bench.locator("#diff .diff, #diff [class*=diff]").first().waitFor();
    await bench.locator("#tasks .view-table tbody tr", { hasText: "Ship the parser" }).click();
    await bench.locator("#picked", { hasText: "task 2" }).waitFor();
    await bench.locator("#note").fill("v2 fixes the comma");
    await bench.locator("#link").click();
    await bench.locator("#said", { hasText: "waiting for you" }).waitFor();
    await page.locator(".composer .acts li").first().waitFor();
    if (shots)
      for (const width of [1440, 420])
        for (const theme of ["light", "dark"]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
          await page.waitForTimeout(200);
          await page.screenshot({ path: join(shots, `workbench-${width}-${theme}.png`) });
        }
    await page.locator(".composer .send").click();
    await bench.locator("#said", { hasText: /^recorded link:\d+$/ }).waitFor();
    assert.deepEqual(
      db("SELECT from_ref, relation, to_ref, note, author_id FROM links WHERE relation = 'reviewed-for'"),
      [[`file:${dir}/parser-v2.ts`, "reviewed-for", "task:2", "v2 fixes the comma", null]],
    );
  }));

test("the page reference states facts", () => {
  const html = viewReference("/state")["reference/views/html.md"];
  assert.ok(html);
  for (const member of [
    "sql",
    "file",
    "files",
    "run",
    "state",
    "acts",
    "onChange",
    "draft",
    "propose",
    "withdraw",
    "open",
    "attach",
    "render",
    "view",
    "theme",
  ])
    assert.match(html, new RegExp(`applePi\\.${member}\\b`), member);
  assert.doesNotMatch(html, /\b(should|must|always|never)\b/i);
});

test("safe mode shows inert source across reloads and view switches until explicitly resumed", () =>
  workspace(async (page, dir) => {
    const json = join(dir, "instruments", "sample.json");
    writeFileSync(
      json,
      JSON.stringify({
        root: "a",
        data: { value: { run: "echo live" } },
        elements: { a: { type: "Text", props: { text: { $state: "/data/value" } } } },
      }),
    );
    const mounts: string[] = [];
    page.on("request", (r) => {
      const path = new URL(r.url()).pathname;
      if (["/frame", "/api/views/data", "/api/views/read"].includes(path)) mounts.push(path);
    });
    const url = new URL(page.url());
    url.searchParams.set("safe", "1");
    url.searchParams.set("instrument", join(dir, "instruments", "hooks.html"));
    await page.goto(url.href);
    const safe = page.getByRole("region", { name: "View safe mode" });
    await safe.locator("summary").click();
    assert.match(await safe.locator("pre").innerText(), /applePi\.run/);
    await open(page, "sample");
    await safe.getByText(/sample.json/).waitFor();
    await page.reload();
    await safe.getByText(/sample.json/).waitFor();
    assert.equal(mounts.length, 0);
    await safe.getByRole("button", { name: "Enable all views and reload" }).click();
    await page.locator(".canvas").getByText("live").waitFor();
    assert.ok(mounts.includes("/api/views/data"));
    await page.getByRole("button", { name: "About Sample" }).click();
    await page.getByRole("button", { name: /Pause all views/ }).click();
    await safe.getByText(/sample.json/).waitFor();
  }));
