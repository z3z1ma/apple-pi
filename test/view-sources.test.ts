import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { serve } from "../src/server.ts";
import { descendants, openTask, rows, scriptedProvider, startHost, tempDir, until } from "./harness.ts";

const fixture = (name: string) => join(import.meta.dirname, "fixtures", "views", name);
const review = (status: string, title: string) => `---\nstatus: ${status}\ntitle: "${title}"\nauthor: Mira\n---\n# Summary\n\n${title} reads past the end.\n\n## Findings\n\n- one\n`;

test("a folder of Markdown reviews is a queue grouped by front matter; a file added or removed changes the rows without a reload, and a row opens its section's lines", async (t) => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "create_task", { goal: "Reviews", path: dir });
  mkdirSync(join(dir, "instruments"), { recursive: true });
  mkdirSync(join(dir, "reviews"));
  copyFileSync(fixture("reviews-md.json"), join(dir, "instruments", "reviews.json"));
  writeFileSync(join(dir, "reviews", "parser.md"), review("open", "Parser EOF"));
  writeFileSync(join(dir, "reviews", "docs.md"), review("approved", "Docs typo"));
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Reviews");
    await page.locator(".instruments button", { hasText: "reviews" }).click();
    const open = page.locator(".instrument .canvas details.view-section", { hasText: "Open" }).first().locator(".view-table tbody tr");
    await open.filter({ hasText: "Parser EOF" }).waitFor();
    assert.deepEqual(await open.locator("td:nth-child(1)").allInnerTexts(), ["parser"], "only open reviews are in the open group");
    await page.locator(".instrument .canvas").evaluate((canvas) => ((canvas as any).kept = true));

    const written = Date.now();
    writeFileSync(join(dir, "reviews", "lexer.md"), review("open", "Lexer tabs"));
    await open.filter({ hasText: "Lexer tabs" }).waitFor();
    t.diagnostic(`a new file reached its row in ${Date.now() - written} ms`);
    assert.equal(await page.locator(".instrument .canvas").evaluate((canvas) => (canvas as any).kept), true, "the view was not reloaded");
    rmSync(join(dir, "reviews", "lexer.md"));
    await open.filter({ hasText: "Lexer tabs" }).waitFor({ state: "detached" });

    await open.filter({ hasText: "Parser EOF" }).click();
    await page.locator(".panel .file-view .line.marked").first().waitFor();
    assert.equal(await page.locator(".panel .file-view .line.marked").count(), 7, "the Summary section, lines 6 to 12, is marked");
    assert.equal(rows(stateDir, "SELECT count(*) FROM commands")[0][0], 0, "reading files runs no command");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a run source shows a command's output as its owner, runs again for a pick and on every, one run at a time, keeps one stored run, runs with no page never, stops with its owner, and has no owner in a task the human created", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  const owner = host.state().trajectories[0].name;
  await host.call(owner, "create_task", { goal: "Runs", path: dir });
  await host.call(owner, "work_on", { task: 1 });
  await host.call(null, "create_task", { goal: "Unowned", path: join(work, "human") });
  const view = {
    state: { pick: "a" },
    data: {
      letters: { sql: "SELECT 'a' AS id, 'A' AS label UNION ALL SELECT 'b', 'B'" },
      out: {
        run: 'mkdir lock 2>/dev/null || echo overlap >> overlaps; echo "$1" >> runs.log; sleep 0.3; rmdir lock; printf \'{"arg": "%s", "runs": %s, "agent": "%s"}\' "$1" "$(wc -l < runs.log | tr -d " ")" "$APPLE_PI_TRAJECTORY"',
        args: [{ $state: "/pick" }],
        every: 1,
      },
      fail: { run: "date +%s%N >&2; exit 2", every: 1 },
    },
    root: "page",
    elements: {
      page: { type: "Stack", props: {}, children: ["pick", "shown"] },
      pick: { type: "SelectList", props: { label: "Letter", items: { $state: "/data/letters" }, selected: { $bindState: "/pick" } } },
      shown: { type: "Text", props: { text: { $template: "arg ${/data/out/arg} runs ${/data/out/runs} as ${/data/out/agent}" } } },
    },
  };
  for (const at of [dir, join(work, "human")]) {
    mkdirSync(join(at, "instruments"), { recursive: true });
    writeFileSync(join(at, "instruments", "runs.json"), JSON.stringify(view));
  }
  writeFileSync(join(dir, "instruments", "slow.json"), JSON.stringify({ data: { slow: { run: "sleep 30; echo done" } }, root: "t", elements: { t: { type: "Text", props: { text: { $state: "/data/slow" } } } } }));
  const runs = () => (existsSync(join(dir, "runs.log")) ? readFileSync(join(dir, "runs.log"), "utf8").split("\n").filter(Boolean).length : 0);
  const viewRows = () => rows(stateDir, "SELECT call_id, args, state FROM commands WHERE call_id LIKE 'view:%' ORDER BY call_id");
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(runs(), 0, "no page shows the view, so nothing ran");
    assert.deepEqual(viewRows(), []);

    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Runs");
    await page.locator(".instruments button", { hasText: "runs" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const id = host.state().trajectories[0].id;
    await canvas.getByText(new RegExp(`^arg a runs \\d+ as ${id}$`)).waitFor();
    await page.locator(".instrument .view-error", { hasText: /^data source fail: exited with code 2: \d+$/ }).waitFor();

    await canvas.locator('[role="option"]', { hasText: "B" }).click();
    await canvas.getByText(/^arg b runs \d+/).waitFor();
    for (const letter of ["A", "B", "A", "B"]) await canvas.locator('[role="option"]', { hasText: letter }).click();
    const after = runs();
    await until(() => runs() >= after + 2, "two runs on every", 5000);
    assert.equal(existsSync(join(dir, "overlaps")), false, "one run at a time");
    const [[out, args]] = viewRows().filter(([key]) => (key as string).endsWith("#out"));
    assert.equal(out, `view:${join(dir, "instruments", "runs.json")}#out`);
    assert.equal(args, '["b"]', "the row holds the latest run's arguments");
    assert.equal(viewRows().length, 2, `one stored run per source after ${runs()} runs`);
    const reports = rows(stateDir, "SELECT count(*) FROM messages WHERE kind = 'note' AND body LIKE '%failed on the human''s page: data source fail:%'")[0][0];
    assert.equal(reports, 1, "a failing source is reported once per revision, though its stderr changed every run");

    await page.close();
    const closed = runs();
    await new Promise((resolve) => setTimeout(resolve, 2500));
    assert.ok(runs() <= closed + 1, "no runs once no page shows the view");

    const slowPage = await browser.newPage();
    await slowPage.goto(server.launch());
    await openTask(slowPage, "Runs");
    await slowPage.locator(".instruments button", { hasText: "slow" }).click();
    await until(() => host.state().commands.some((c) => c.command.startsWith("sleep 30") && c.trajectory === owner && c.state === "running"), "the view command among the running commands");
    await until(() => descendants(/sleep 30/).length > 0, "the command's process");
    await host.stopTrajectory(owner);
    await slowPage.locator(".instrument .view-error", { hasText: `data source slow: the human stopped ${owner}; nothing runs as ${owner} until the human writes to it` }).waitFor();
    assert.deepEqual(descendants(/sleep 30/), [], "Stop ended the command");
    assert.match(rows(stateDir, "SELECT body FROM messages WHERE kind = 'note' AND body LIKE 'The human stopped%'").at(-1)![0], /ended command/);
    await slowPage.locator(".instruments button", { hasText: "runs" }).click();
    await slowPage.locator(".instrument .view-error", { hasText: `data source out: the human stopped ${owner}` }).waitFor();

    await openTask(slowPage, "Unowned");
    await slowPage.locator(".instruments button", { hasText: "runs" }).click();
    await slowPage.locator(".instrument .view-error", { hasText: /^data source out: the human created task 2, so no agent owns the commands of its views; nothing ran$/ }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("an HTML page reads a file, the files of a glob and a command's output with the sources' rules, and hears of a change where it read", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(host.state().trajectories[0].name, "create_task", { goal: "Page", path: dir });
  mkdirSync(join(dir, "instruments", "data"), { recursive: true });
  mkdirSync(join(dir, "reviews"));
  writeFileSync(join(dir, "instruments", "data", "a.csv"), 'name,note\nparser,"eof, again"\n');
  writeFileSync(join(dir, "reviews", "parser.md"), review("open", "Parser EOF"));
  writeFileSync(
    join(dir, "instruments", "page.html"),
    `<pre id=f></pre><pre id=g></pre><pre id=r></pre><pre id=e></pre>
<script>
async function show() {
  f.textContent = JSON.stringify(await applePi.file("instruments/data/a.csv", "csv"));
  g.textContent = (await applePi.files("reviews/*.md", "markdown")).map((row) => row.name + ":" + row.meta.status).join(",");
  r.textContent = await applePi.run('echo "$1-$2"', ["x", "y z"]);
  e.textContent = await applePi.run("exit 4").catch((error) => error.message);
}
applePi.onChange(show);
show();
</script>`,
  );
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Page");
    await page.locator(".instruments button", { hasText: "page" }).click();
    const frame = page.frameLocator(".instrument iframe");
    await frame.locator("#f", { hasText: '[{"name":"parser","note":"eof, again"}]' }).waitFor();
    await frame.locator("#g", { hasText: /^parser:open$/ }).waitFor();
    await frame.locator("#r", { hasText: /^x-y z\s*$/ }).waitFor();
    await frame.locator("#e", { hasText: /^exited with code 4$/ }).waitFor();
    writeFileSync(join(dir, "reviews", "lexer.md"), review("approved", "Lexer"));
    await frame.locator("#g", { hasText: /^lexer:approved,parser:open$/ }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the changes example is a log of the working directory's repository that the human narrows by path and opens a commit of", async () => {
  const work = tempDir("apple-pi-work-");
  const stateDir = join(work, ".apple-pi");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Mira", "-c", "user.email=mira@example.com", ...args], { cwd: work });
  git("init", "-q");
  writeFileSync(join(work, "a.txt"), "a\n");
  git("add", ".");
  git("commit", "-qm", 'Add "a", with a comma');
  mkdirSync(join(work, "src"));
  writeFileSync(join(work, "src", "b.txt"), "b\n");
  git("add", ".");
  git("commit", "-qm", "Add b");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(host.state().trajectories[0].name, "create_task", { goal: "Changes" });
  const dir = host.state().tasks.find((t) => t.goal === "Changes")!.dir;
  mkdirSync(join(dir, "instruments"), { recursive: true });
  copyFileSync(fixture("changes.json"), join(dir, "instruments", "changes.json"));
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Changes");
    await page.locator(".instruments button", { hasText: "changes" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const subjects = canvas.locator(".view-table tbody tr td:nth-child(4)");
    await subjects.filter({ hasText: "Add b" }).waitFor();
    assert.deepEqual(await subjects.allInnerTexts(), ["Add b", 'Add "a", with a comma']);
    await canvas.getByLabel("Path").fill("src");
    await subjects.filter({ hasText: "with a comma" }).waitFor({ state: "detached" });
    assert.deepEqual(await subjects.allInnerTexts(), ["Add b"]);
    await subjects.first().click();
    await canvas.locator("pre", { hasText: "src/b.txt" }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
