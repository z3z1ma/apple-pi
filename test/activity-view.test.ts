// Entirely synthetic fixture; never opens an installed inbox.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, mkdirSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { evaluateVisibility } from "@json-render/core";
import { validateInstrument } from "../src/instruments/validate.ts";
import { install } from "../examples/activity/install.ts";
import { Inbox } from "../examples/activity/inbox.ts";
import { ReviewQueue } from "../examples/activity/review-queue.ts";
import { launchBrowser, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const template = readFileSync(new URL("../examples/activity/activity.json", import.meta.url), "utf8");
const recipe = fileURLToPath(new URL("../examples/activity", import.meta.url));
test("Activity view is portable, read-only, literal and selection-isolated", () => {
  const temp = mkdtempSync(join(tmpdir(), "activity view fixture "));
  try {
    const inbox = join(temp, "fixture.sqlite");
    const config = join(temp, "config with spaces.json");
    writeFileSync(
      config,
      JSON.stringify({
        inbox,
        sources: {
          github: { sourceKey: "fixture-github" },
          slack: { sourceKey: "fixture-slack" },
        },
      }),
    );
    const db = new DatabaseSync(inbox);
    db.exec(`CREATE TABLE items(source_key TEXT,event_id TEXT,revision TEXT,occurred_at TEXT,title TEXT,excerpt TEXT,actor TEXT,kind TEXT,url TEXT, PRIMARY KEY(source_key,event_id,revision));
      CREATE TABLE review_dispositions(source_key TEXT,event_id TEXT,revision TEXT,disposition TEXT,note TEXT,reviewed_at TEXT,PRIMARY KEY(source_key,event_id,revision));
      CREATE TABLE sources(source_key TEXT,mode TEXT,last_attempt_at TEXT,last_success_at TEXT,consecutive_errors INTEGER,retry_at TEXT,error_code TEXT);
      INSERT INTO sources VALUES('fixture-slack','list',NULL,NULL,3,NULL,'synthetic_failure');
      INSERT INTO sources VALUES('fixture-github','list',NULL,NULL,0,NULL,NULL);
      INSERT INTO sources VALUES('all','off',NULL,NULL,0,NULL,NULL);`);
    const insert = db.prepare("INSERT INTO items VALUES(?,?,?,?,?,?,?,?,?)");
    const when = "2026-01-01T00:00:00Z";
    const literal = "![remote](https://example.invalid/image) **not markup** ${/source}";
    for (let i = 55; i >= 0; i--)
      insert.run(
        "fixture-github",
        String(i).padStart(3, "0"),
        "r1",
        when,
        "Alpha",
        literal,
        "Fixture",
        "comment",
        null,
      );
    insert.run(
      "fixture-github",
      "000",
      "r2",
      when,
      "Other revision",
      "EXACT_REVISION_SENTINEL",
      "Fixture",
      "comment",
      null,
    );
    insert.run("fixture-slack", "000", "r1", when, "Beta", "Synthetic", "Fixture", "message", null);
    insert.run("all", "000", "r1", "2025-12-31T00:00:00Z", "Historical", "History", "Fixture", "message", null);
    db.prepare("INSERT INTO review_dispositions VALUES(?,?,?,?,?,?)").run(
      "fixture-github",
      "000",
      "r1",
      "consider",
      "synthetic note",
      when,
    );
    db.close();
    const before = readFileSync(inbox);
    // Resolve template sentinels as install does, and exercise exact shell command / args binding.
    const view = JSON.parse(template);
    const replacements: Record<string, string> = {
      "@NODE@": process.execPath,
      "@RECIPE@": recipe,
      "@CONFIG@": config,
      "@TASK_ID@": "42",
    };
    const substitute = (str: string) => str.replace(/@(?:NODE|RECIPE|CONFIG|TASK_ID)@/g, (v) => replacements[v]!);
    view.data.feed.args = view.data.feed.args.map((arg: any) => (typeof arg === "string" ? substitute(arg) : arg));
    view.data.related.params = view.data.related.params.map(substitute);
    assert.equal(validateInstrument(JSON.stringify(view)).ok, true);
    const run = (source = "all", page = "1", selected = "", search = "") => {
      const state: Record<string, string> = {
        "/source": source,
        "/page": page,
        "/selected": selected,
        "/search": search,
      };
      const args = view.data.feed.args.map((arg: any) => (typeof arg === "string" ? arg : state[arg.$state]));
      const p = spawnSync("bash", ["-c", view.data.feed.run, "view", ...args], { encoding: "utf8" });
      assert.equal(p.status, 0, p.stderr);
      return JSON.parse(p.stdout);
    };
    const first = run(),
      second = run("all", "2");
    assert.equal(first.total, 59);
    assert.equal(first.items.length, 50);
    assert.equal(second.items.length, 9);
    assert.equal(new Set([...first.items, ...second.items].map((x) => x.id)).size, 59);
    assert.deepEqual(first.items, run("all", "1.9").items);
    assert.deepEqual(first.items, run("all", "Infinity").items);
    assert.deepEqual(second.items, run("all", "999").items);
    assert.equal(first.items[0].id, JSON.stringify(["fixture-github", "000", "r1"]));
    assert.equal(first.items[1].id, JSON.stringify(["fixture-github", "000", "r2"]));
    assert.ok(!JSON.stringify(first).includes("EXACT_REVISION_SENTINEL"));
    const pick = first.items[0].id;
    const chosen = run("all", "1", pick);
    assert.equal(chosen.detail.excerpt, literal);
    assert.equal(chosen.detail.disposition, "consider");
    assert.equal(chosen.detail.note, "synthetic note");
    assert.ok(!JSON.stringify(chosen).includes("EXACT_REVISION_SENTINEL"));
    for (const args of [
      ["source:fixture-slack", "1", pick],
      ["all", "2", pick],
      ["all", "1", pick, "Beta"],
      ["all", "1", "not JSON"],
      ["all", "1", pick, "Other revision"],
    ])
      assert.equal(run(...args).detail, null);
    assert.equal(run("source:fixture-github").unreviewed, 56);
    assert.equal(run("source:fixture-slack").unreviewed, 1);
    assert.equal(run("source:all").total, 1);
    assert.equal(run("all", "1", "", "nomatch").total, 0);
    assert.equal(run("all", "1", "", "%").total, 0); // literal search, not LIKE wildcard
    assert.equal(run("all", "1", "", "' OR 1=1 --").total, 0);
    assert.deepEqual(first.counts, [
      { disposition: "consider", n: 1 },
      { disposition: "unreviewed", n: 58 },
    ]);
    assert.equal(
      first.byDay.reduce((n: number, x: any) => n + x.n, 0),
      59,
    );
    assert.equal(first.health.find((x: { source: string }) => x.source === "Slack").error, "synthetic_failure");
    assert.equal(first.health.find((x: { source: string }) => x.source === "all").observation, "Disabled");
    assert.deepEqual(first.sourceOptions, [
      { id: "all", label: "All sources" },
      { id: "source:all", label: "all" },
      { id: "source:fixture-github", label: "GitHub" },
      { id: "source:fixture-slack", label: "Slack" },
    ]);
    assert.equal(view.elements.dText.type, "Text");
    assert.equal(view.elements.dNote.type, "Text");
    // Renderer retains old data while another query is running. The old detail must be hidden immediately.
    const stateModel = { ...view.state, selected: pick, data: { feed: chosen } };
    assert.equal(evaluateVisibility(view.elements.body.visible, { stateModel }), true);
    for (const changed of [
      { source: "source:fixture-slack" },
      { page: 2 },
      { selected: first.items[1].id },
      { search: "Beta" },
    ]) {
      assert.equal(
        evaluateVisibility(view.elements.body.visible, { stateModel: { ...stateModel, ...changed } }),
        false,
      );
      assert.equal(evaluateVisibility(view.elements.pick.visible, { stateModel: { ...stateModel, ...changed } }), true);
    }
    for (const element of Object.values(view.elements) as any[]) {
      assert.notEqual(element.type, "Markdown");
      for (const binding of Object.values(element.on ?? {}) as any[])
        assert.ok(["setState", "open"].includes(binding.action));
    }
    assert.deepEqual(readFileSync(inbox), before);
    const relations = new DatabaseSync(":memory:");
    try {
      relations.exec(`CREATE TABLE tasks(id INTEGER,status TEXT,title TEXT);
        CREATE TABLE links(from_kind TEXT,from_key TEXT,relation TEXT,to_kind TEXT,to_key TEXT);
        INSERT INTO tasks VALUES(1,'ready','private title'),(2,'draft','other'),(3,'closed','third');
        INSERT INTO links VALUES('task','42','routes-to','task','1'),('task','42','routes-to','task','1'),('task','42','other','task','2'),('task','43','routes-to','task','3'),('task','42','routes-to','file','2');`);
      const related = relations.prepare(view.data.related.sql).all(...view.data.related.params);
      assert.deepEqual(JSON.parse(JSON.stringify(related)), [{ ref: "task:1", status: "ready" }]);
    } finally {
      relations.close();
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("installed Activity view renders in a real browser without services", async () => {
  const stateDir = tempDir("activity-view-host-");
  const work = tempDir("activity-view-work-");
  const dir = join(work, "activity");
  const home = join(stateDir, "shared");
  mkdirSync(dir);
  mkdirSync(home, { recursive: true });
  const config = join(dir, "config.json");
  const inboxPath = join(dir, "inbox.sqlite");
  writeFileSync(config, JSON.stringify({ inbox: inboxPath, intervalMs: 60000, retentionDays: 30, sources: {} }));
  // Install before host starts; quarantine the generated service directory so no service runs.
  install(config, home, "1");
  renameSync(join(home, "services"), join(dir, "disabled-services"));
  const inbox = new Inbox(inboxPath);
  const cutoff = "2026-01-01T00:00:00Z";
  const literal = "![synthetic](https://example.invalid/image) **literal**";
  try {
    inbox.registerSource({
      adapter: "local-jsonl",
      sourceKey: "fixture",
      scopeFingerprint: "synthetic",
      initialCutoff: cutoff,
      mode: "list",
      policyVersion: "v1",
    });
    inbox.commitPage("fixture", 0, {
      nextCursor: "synthetic",
      more: false,
      items: Array.from({ length: 55 }, (_, i) => ({
        eventId: String(i).padStart(3, "0"),
        revision: "1",
        conversationKey: "synthetic",
        occurredAt: cutoff,
        kind: "test",
        title: `Synthetic ${i}`,
        excerpt: literal,
        actor: "Fixture",
        direct: false,
      })),
    });
    new ReviewQueue(inbox).recordReview(
      { source_key: "fixture", event_id: "000", revision: "1" },
      { disposition: "consider", note: "Synthetic rationale" },
    );
  } finally {
    inbox.close();
  }
  const { faux, requests } = scriptedProvider({});
  const host = await startHost(stateDir, work, faux);
  await host.call(null, "create_task", { title: "Activity fixture" });
  await host.call(null, "create_task", { title: "Related fixture" });
  await host.call(null, "link", { from: "task:1", relation: "routes-to", to: "task:2" });
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(server.launch());
  // Workspace views appear in navigation, independently of the task that routed work.
  await page
    .getByRole("navigation", { name: "Views" })
    .getByRole("link", { name: /^Activity\b/ })
    .click({ timeout: 10000 });
  const canvas = page.locator(".authored .canvas");
  const noErrors = async () => assert.deepEqual(await canvas.locator(".view-error").allInnerTexts(), []);
  await canvas
    .getByRole("option", { name: /Synthetic 0 ·|Synthetic 0\b/ })
    .first()
    .waitFor({ timeout: 10000 });
  assert.equal(await canvas.getByRole("listbox").getByRole("option").count(), 50);
  const split = await canvas.locator(".view-split").boundingBox();
  const pane = await canvas.locator(".split-pane").first().boundingBox();
  assert.ok(
    split && pane && split.height > 600 && pane.height > 600,
    `full height: ${JSON.stringify({ split, pane })}`,
  );
  console.log(`Activity split ${split.height}px; master pane ${pane.height}px at 1440×1000`);
  await canvas.getByRole("listbox").getByRole("option").first().click();
  await canvas.getByText(literal, { exact: true }).waitFor();
  await canvas.getByText("Synthetic rationale", { exact: true }).waitFor();
  assert.equal(await canvas.locator('img[src="https://example.invalid/image"]').count(), 0);
  await noErrors();
  await canvas.getByRole("button", { name: "Older →" }).click();
  await canvas.getByText("Page 2 of 2", { exact: false }).waitFor();
  assert.equal(await canvas.getByRole("listbox").getByRole("option").count(), 5);
  assert.equal(await canvas.getByText(literal, { exact: true }).count(), 0);
  await canvas.getByRole("radio", { name: "Charts" }).click();
  await canvas.locator(".chart[data-mark=stacked]").waitFor();
  await canvas.locator(".chart[data-mark=donut]").waitFor();
  await noErrors();
  await canvas.getByRole("radio", { name: "Health" }).click();
  await canvas.getByText("Last poll succeeded", { exact: true }).waitFor();
  await noErrors();
  await canvas.getByRole("radio", { name: "Related work" }).click();
  await canvas.getByRole("button", { name: "task:2" }).waitFor();
  await noErrors();
  await canvas.getByRole("button", { name: "task:2" }).click();
  await page.getByText("Related fixture", { exact: true }).first().waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, {});
});
