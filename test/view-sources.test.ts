import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Browser, type Page } from "playwright-core";
import {
  descendants,
  launchBrowser,
  openTask,
  rows,
  scriptedProvider,
  serve,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

const fixture = (name: string) => join(import.meta.dirname, "fixtures", "views", name);
const review = (status: string, title: string) =>
  `---\nstatus: ${status}\ntitle: "${title}"\nauthor: Mira\ntask: 1\n---\n# Summary\n\n${title} reads past the end.\n\n## Findings\n\n- one\n`;

test("a folder of Markdown reviews joined with the workspace's tasks in SQL is grouped by front matter; a file added or removed, or a task's change, changes the flat rows without a reload, and a row opens its section's lines", async (t) => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Reviews", path: dir });
  mkdirSync(join(dir, "instruments"), { recursive: true });
  mkdirSync(join(dir, "reviews"));
  copyFileSync(fixture("reviews-md.json"), join(dir, "instruments", "reviews.json"));
  writeFileSync(join(dir, "reviews", "parser.md"), review("open", "Parser EOF"));
  writeFileSync(join(dir, "reviews", "docs.md"), review("approved", "Docs typo"));
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Reviews");
    await page.locator(".instruments button", { hasText: "reviews" }).click();
    const open = page
      .locator(".instrument .canvas details.view-section", { hasText: "Open" })
      .first()
      .locator(".view-table tbody tr");
    await open.filter({ hasText: "Parser EOF" }).waitFor();
    assert.deepEqual(
      await open.locator("td:nth-child(1)").allInnerTexts(),
      ["parser"],
      "only open reviews are in the open group",
    );
    assert.deepEqual(
      (await open.first().locator("td").allInnerTexts()).slice(0, 4),
      ["parser", "Parser EOF", "Mira", "draft"],
      "a flat row: file, front matter and the joined task",
    );
    await host.call(null, "task_status", { task: 1, status: "ready" });
    await open.filter({ hasText: "ready" }).waitFor();
    await page.locator(".instrument .canvas").evaluate((canvas) => ((canvas as any).kept = true));

    const written = Date.now();
    writeFileSync(join(dir, "reviews", "lexer.md"), review("open", "Lexer tabs"));
    await open.filter({ hasText: "Lexer tabs" }).waitFor();
    t.diagnostic(`a new file reached its row in ${Date.now() - written} ms`);
    assert.equal(
      await page.locator(".instrument .canvas").evaluate((canvas) => (canvas as any).kept),
      true,
      "the view was not reloaded",
    );
    rmSync(join(dir, "reviews", "lexer.md"));
    await open.filter({ hasText: "Lexer tabs" }).waitFor({ state: "detached" });

    await open.filter({ hasText: "Parser EOF" }).locator("button.ref").click();
    await page.locator(".panel .file-view .line.marked").first().waitFor();
    assert.equal(
      await page.locator(".panel .file-view .line.marked").count(),
      7,
      "the Summary section, lines 6 to 12, is marked",
    );
    assert.equal(rows(stateDir, "SELECT count(*) FROM commands")[0]![0], 0, "reading files runs no command");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a run source shows a command's output as its owner, runs again for a pick and on every, one run at a time, keeps one stored run, runs with no page never, stops with its owner without a failure, and runs as the workspace in a task the human created", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  const owner = host.state().trajectories[0]!.name;
  await host.call(owner, "task_create", { title: "Runs", path: dir });
  await host.call(owner, "task_join", { task: 1 });
  await host.call(null, "task_create", { title: "Unowned", path: join(work, "human") });
  const view = {
    state: { pick: "a" },
    data: {
      letters: { sql: "SELECT 'a' AS id, 'A' AS label UNION ALL SELECT 'b', 'B'" },
      out: {
        run: '[ -f pid ] && kill -0 "$(cat pid)" 2>/dev/null && echo overlap >> overlaps; echo $$ > pid; echo "$1" >> runs.log; sleep 0.3; printf \'{"arg": "%s", "runs": %s, "agent": "%s"}\' "$1" "$(wc -l < runs.log | tr -d " ")" "$APPLE_PI_TRAJECTORY"',
        args: [{ $state: "/pick" }],
        every: 1,
      },
      fail: { run: "date +%s%N >&2; exit 2", every: 1 },
    },
    root: "page",
    elements: {
      page: { type: "Stack", props: {}, children: ["pick", "shown"] },
      pick: {
        type: "SelectList",
        props: { label: "Letter", items: { $state: "/data/letters" }, selected: { $bindState: "/pick" } },
      },
      shown: {
        type: "Text",
        props: { text: { $template: "arg ${/data/out/arg} runs ${/data/out/runs} as ${/data/out/agent}" } },
      },
    },
  };
  for (const at of [dir, join(work, "human")]) {
    mkdirSync(join(at, "instruments"), { recursive: true });
    writeFileSync(join(at, "instruments", "runs.json"), JSON.stringify(view));
  }
  writeFileSync(
    join(dir, "instruments", "slow.json"),
    JSON.stringify({
      data: { slow: { run: "sleep 30; echo done" } },
      root: "t",
      elements: { t: { type: "Text", props: { text: { $state: "/data/slow" } } } },
    }),
  );
  const runs = () =>
    existsSync(join(dir, "runs.log"))
      ? readFileSync(join(dir, "runs.log"), "utf8").split("\n").filter(Boolean).length
      : 0;
  const viewRows = () =>
    rows(stateDir, "SELECT call_id, args, state FROM commands WHERE call_id LIKE 'view:%' ORDER BY call_id");
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(runs(), 0, "no page shows the view, so nothing ran");
    assert.deepEqual(viewRows(), []);

    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Runs");
    await page.locator(".instruments button", { hasText: "runs" }).click();
    const canvas = page.locator(".instrument .authored .canvas");
    const id = host.state().trajectories[0]!.id;
    await canvas.getByText(new RegExp(`^arg a runs \\d+ as ${id}$`)).waitFor();
    await page.locator(".instrument .view-error", { hasText: /^data source fail: exited with code 2: \d+$/ }).waitFor();

    await canvas.locator('[role="option"]', { hasText: "B" }).click();
    await canvas.getByText(/^arg b runs \d+/).waitFor();
    for (const letter of ["A", "B", "A", "B"]) await canvas.locator('[role="option"]', { hasText: letter }).click();
    const after = runs();
    await until(() => runs() >= after + 2, "two runs on every", 5000);
    assert.equal(existsSync(join(dir, "overlaps")), false, "one run at a time");
    const [out, args] = viewRows().filter(([key]) => (key as string).endsWith("#out"))[0]!;
    assert.equal(out, `view:${join(dir, "instruments", "runs.json")}#out`);
    assert.equal(args, '["b"]', "the row holds the latest run's arguments");
    assert.equal(viewRows().length, 2, `one stored run per source after ${runs()} runs`);
    const reports = rows(
      stateDir,
      "SELECT count(*) FROM messages WHERE kind = 'note' AND body LIKE '%failed on the human''s page: data source fail:%'",
    )[0]![0];
    assert.equal(reports, 1, "a failing source is reported once per revision, though its stderr changed every run");

    await page.close();
    const closed = runs();
    await new Promise((resolve) => setTimeout(resolve, 2500));
    assert.ok(runs() <= closed + 1, "no runs once no page shows the view");

    const slowPage = await browser.newPage();
    await slowPage.goto(server.launch());
    await openTask(slowPage, "Runs");
    await slowPage.locator(".instruments button", { hasText: "slow" }).click();
    await until(
      () =>
        host
          .state()
          .commands.some((c) => c.command.startsWith("sleep 30") && c.trajectory === owner && c.state === "running"),
      "the view command among the running commands",
    );
    await until(() => descendants(/sleep 30/).length > 0, "the command's process");
    const notes = () =>
      rows(
        stateDir,
        "SELECT count(*) FROM messages WHERE kind = 'note' AND body LIKE '%failed on the human''s page%'",
      )[0]![0];
    const before = notes();
    await host.stopTrajectory(owner);
    await slowPage.locator(".instrument .canvas.reading", { hasText: new RegExp(`^${owner} is stopped$`) }).waitFor();
    assert.deepEqual(descendants(/sleep 30/), [], "Stop ended the command");
    assert.match(
      rows(stateDir, "SELECT body FROM messages WHERE kind = 'note' AND body LIKE 'The human stopped%'").at(-1)![0],
      /ended command/,
    );
    await slowPage.locator(".instruments button", { hasText: "runs" }).click();
    await slowPage.locator(".instrument .canvas.reading", { hasText: `${owner} is stopped` }).waitFor();
    assert.equal(
      await slowPage.locator(".instrument .view-error", { hasText: "data source out" }).count(),
      0,
      "a stopped owner is no failure",
    );
    assert.equal(notes(), before, "no view failure is told");

    await openTask(slowPage, "Unowned");
    await slowPage.locator(".instruments button", { hasText: "runs" }).click();
    await slowPage.locator(".instrument .canvas", { hasText: /as workspace$/ }).waitFor();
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
  await host.call(host.state().trajectories[0]!.name, "task_create", { title: "Page", path: dir });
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
  const browser = await launchBrowser();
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
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Mira", "-c", "user.email=mira@example.com", ...args], { cwd: work });
  git("init", "-q");
  writeFileSync(join(work, "a.txt"), "a\n");
  git("add", ".");
  git("commit", "-qm", 'Add "a", with a comma');
  mkdirSync(join(work, "src"));
  writeFileSync(join(work, "src", "b.txt"), "b\n");
  git("add", ".");
  git("commit", "-qm", "Add b");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(host.state().trajectories[0]!.name, "task_create", { title: "Changes" });
  const dir = host.state().tasks.find((t) => t.title === "Changes")!.dir;
  mkdirSync(join(dir, "instruments"), { recursive: true });
  copyFileSync(fixture("changes.json"), join(dir, "instruments", "changes.json"));
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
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

// A view in a task an agent created, on a page of its own; the browser and host end in the test's finally.
async function viewPage(browser: Browser, server: { launch: () => string }, goal: string, view: string) {
  const page = await browser.newPage();
  await page.goto(server.launch());
  await openTask(page, goal);
  await page.locator(".instruments button", { hasText: view }).click();
  return page;
}

test("a run on every second for a minute evaluates no other source and fires no HTML page's onChange; a derived source evaluates again for its input file and for a host change, and two pages share each evaluation", async (t) => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(host.state().trajectories[0]!.name, "task_create", { title: "Ticks", path: dir });
  mkdirSync(join(dir, "instruments"), { recursive: true });
  mkdirSync(join(dir, "data"));
  writeFileSync(join(dir, "data", "a.json"), "[1, 2]");
  const view = {
    data: {
      tick: { run: "echo tick >> ticks.log; wc -l < ticks.log", every: 1 },
      once: { run: "echo run >> once.log; echo once" },
      r: { sql: "SELECT abs(random() % 1000000000) AS r, count(*) AS tasks FROM tasks" },
      f: { file: "data/a.json" },
      d: {
        sql: "SELECT abs(random() % 1000000000) AS r, count(*) AS n, (SELECT count(*) FROM tasks) AS tasks FROM f",
        from: ["f"],
      },
    },
    root: "t",
    elements: {
      t: {
        type: "Text",
        props: {
          text: {
            $template: "r ${/data/r/0/r} d ${/data/d/0/r} n ${/data/d/0/n} tasks ${/data/r/0/tasks} ${/data/d/0/tasks}",
          },
        },
      },
    },
  };
  writeFileSync(join(dir, "instruments", "ticks.json"), JSON.stringify(view));
  writeFileSync(
    join(dir, "instruments", "loop.html"),
    `<p id=n>0</p><script>let count = 0; applePi.onChange(async () => { n.textContent = String(++count); await applePi.run("true"); }); applePi.run("true");</script>`,
  );
  const ticks = () =>
    existsSync(join(dir, "ticks.log"))
      ? readFileSync(join(dir, "ticks.log"), "utf8").split("\n").filter(Boolean).length
      : 0;
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const pages = [
      await viewPage(browser, server, "Ticks", "ticks"),
      await viewPage(browser, server, "Ticks", "ticks"),
    ] as const;
    const loop = await viewPage(browser, server, "Ticks", "loop");
    // SQL sources publish independently. Wait for both to reflect the same host change on
    // each page before comparing the random markers that identify shared evaluations.
    const shared = async (n: number, tasks: number) => {
      const pattern = new RegExp(`^r \\d+ d \\d+ n ${n} tasks ${tasks} ${tasks}$`);
      const shown = (page: Page) => page.locator(".instrument .authored .canvas").getByText(pattern).innerText();
      const [first, second] = await Promise.all(pages.map(shown));
      assert.ok(first !== undefined && second !== undefined);
      assert.equal(first, second, "two pages show one evaluation");
      return first;
    };
    const first = await shared(2, 1);
    assert.equal(readFileSync(join(dir, "once.log"), "utf8"), "run\n", "two pages ran the command once");

    const start = ticks();
    await new Promise((resolve) => setTimeout(resolve, 60_000));
    t.diagnostic(`${ticks() - start} runs in a minute`);
    assert.ok(ticks() - start >= 50, "the run ran every second");
    assert.equal(await shared(2, 1), first, "no sql, file or derived source was evaluated again");
    assert.equal(await loop.frameLocator(".instrument iframe").locator("#n").innerText(), "0", "no onChange fired");

    const [, r] = /^r (\d+) d (\d+)/.exec(first)!;
    writeFileSync(join(dir, "data", "a.json"), "[1, 2, 3]");
    assert.match(await shared(3, 1), new RegExp(`^r ${r} `), "the file change did not reevaluate r");
    await host.call(null, "task_create", { title: "A record" });
    assert.doesNotMatch(await shared(3, 2), new RegExp(`^r ${r} `), "the host change reevaluated r");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a change of one file in a folder of 2,000 reaches the page having read that file only", async (t) => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(host.state().trajectories[0]!.name, "task_create", { title: "Notes", path: dir });
  mkdirSync(join(dir, "instruments"), { recursive: true });
  mkdirSync(join(dir, "notes"));
  const note = (i: number, status: string) =>
    writeFileSync(
      join(dir, "notes", `${i}.md`),
      `---\nstatus: ${status}\n---\n# Note ${i}\n\n${"words ".repeat(200)}\n`,
    );
  for (let i = 0; i < 2000; i++) note(i, "open");
  const view = {
    data: {
      notes: { files: "notes/*.md", as: "markdown" },
      done: {
        sql: "SELECT count(*) FILTER (WHERE meta->>'status' = 'done') AS n, count(*) AS of FROM notes",
        from: ["notes"],
      },
    },
    root: "t",
    elements: { t: { type: "Text", props: { text: { $template: "${/data/done/0/n} of ${/data/done/0/of} done" } } } },
  };
  writeFileSync(join(dir, "instruments", "notes.json"), JSON.stringify(view));
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const opened = Date.now();
    const page = await viewPage(browser, server, "Notes", "notes");
    const canvas = page.locator(".instrument .authored .canvas");
    await canvas.getByText("0 of 2000 done").waitFor();
    t.diagnostic(`2,000 files reached the page ${Date.now() - opened} ms after it opened`);
    // A file read again would now fail: only the changed one can be read.
    for (let i = 1; i < 2000; i++) chmodSync(join(dir, "notes", `${i}.md`), 0);
    for (const [i, done] of [
      [0, 1],
      [0, 0],
      [0, 1],
    ] as const) {
      const written = Date.now();
      note(i, done ? "done" : "open");
      await canvas.getByText(`${done} of 2000 done`).waitFor();
      t.diagnostic(`a change of one file reached the page in ${Date.now() - written} ms`);
    }
    assert.equal(await page.locator(".instrument .view-error").count(), 0);
  } finally {
    for (let i = 1; i < 2000; i++) chmodSync(join(dir, "notes", `${i}.md`), 0o644);
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a streamed test run reaches the page as each line is printed, with pass and fail counts derived by SQL over its lines, and ends when the page closes", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(host.state().trajectories[0]!.name, "task_create", { title: "Live", path: dir });
  mkdirSync(join(dir, "instruments"), { recursive: true });
  copyFileSync(fixture("tests-live.json"), join(dir, "instruments", "tests.json"));
  writeFileSync(
    join(dir, "tests.sh"),
    'echo "ok 1 - parses"; echo "not ok 2 - scans at EOF"; while [ ! -e go ]; do sleep 0.05; done; echo "ok 3 - prints"; exec sleep 3600\n',
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await viewPage(browser, server, "Live", "tests");
    const stat = (label: string) => page.locator(".instrument .stat", { hasText: label }).locator(".stat-number");
    await page.locator(".instrument .view-table td", { hasText: "scans at EOF" }).waitFor();
    assert.deepEqual([await stat("passed").innerText(), await stat("failed").innerText()], ["1", "1"]);
    writeFileSync(join(dir, "go"), "");
    await stat("passed").filter({ hasText: /^2$/ }).waitFor();
    await until(() => descendants(/sleep 3600/).length > 0, "the command still running");
    assert.equal(
      rows(stateDir, "SELECT count(*) FROM commands WHERE call_id LIKE 'view:%'")[0]![0],
      1,
      "one stored row",
    );
    await page.close();
    await until(() => descendants(/sleep 3600/).length === 0, "the command ended with the page");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
