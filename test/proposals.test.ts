import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Type } from "typebox";
import { type Page } from "playwright-core";
import { proposable } from "../src/instruments/catalog.ts";
import { proposal, validateInstrument } from "../src/instruments/validate.ts";
import { parameters } from "../src/parameters.ts";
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

const revision = (path: string) => `sha256:${createHash("sha256").update(readFileSync(path)).digest("hex")}`;
const shots = process.env.APPLE_PI_SHOTS;

// The tasks the board shows: task 1 holds the views; 2 to 4 are the work.
const GOALS = ["Plan the parser", "Write the parser", "Review the parser", "Ship the parser"] as const;

// A button per task that proposes the task ready, written by an agent as a view.
const readyButtons = {
  data: { tasks: { sql: "SELECT id, title FROM tasks WHERE id > 1 ORDER BY id" } },
  root: "list",
  elements: {
    list: { type: "Stack", props: {}, repeat: { statePath: "/data/tasks", key: "id" }, children: ["ready"] },
    ready: {
      type: "Button",
      props: { label: { $template: "Ready ${title}" } },
      on: {
        press: {
          action: "propose",
          params: { operation: "task_status", params: { task: { $template: "${id}" }, status: "ready" } },
        },
      },
    },
  },
};

// An approve button whose label says one thing; the act it proposes is what the composer prints.
const approve = {
  root: "approve",
  elements: {
    approve: {
      type: "Button",
      props: { label: "Approve" },
      on: {
        press: {
          action: "propose",
          params: { operation: "link", params: { from: "human", relation: "approves", to: "task:3" } },
        },
      },
    },
  },
};

// A Table whose status cells propose the task's status, a Form that proposes a task, and the view's own acts as it sees them.
const edits = {
  data: { tasks: { sql: "SELECT id, title, status FROM tasks WHERE id > 1 ORDER BY id" } },
  state: { title: "" },
  root: "s",
  elements: {
    s: { type: "Stack", props: {}, children: ["table", "form", "acts"] },
    table: {
      type: "Table",
      props: {
        columns: ["id", "title", { label: "status", edit: ["draft", "ready", "closed"] }],
        rows: { $state: "/data/tasks" },
        key: "id",
      },
      on: {
        edit: {
          action: "propose",
          params: {
            operation: "task_status",
            params: { task: { $state: "/event/row/id" }, status: { $state: "/event/to" } },
          },
        },
      },
    },
    form: {
      type: "Form",
      props: { title: "New task", submit: "Propose it" },
      children: ["title"],
      on: {
        submit: { action: "propose", params: { operation: "task_create", params: { title: { $state: "/title" } } } },
      },
    },
    title: { type: "TextInput", props: { label: "Title", value: { $bindState: "/title" }, required: true } },
    acts: { type: "Stack", props: {}, repeat: { statePath: "/acts" }, children: ["act"] },
    act: { type: "Text", props: { text: { $template: "${operation} ${status} ${record}${refusal}" } } },
  },
};

async function workspace(
  run: (
    page: Page,
    views: Record<"kanban" | "ready" | "approve" | "page" | "edits" | "promises", string>,
    db: (query: string) => any[][],
    server: { url: string; launch: () => string },
  ) => Promise<void>,
  extra: (count: number) => string[] = () => [],
) {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const dir = join(work, "task");
  const host = await startHost(stateDir, work, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: GOALS[0], path: dir });
  for (const goal of [...GOALS.slice(1), ...extra(GOALS.length)]) await host.call(null, "task_create", { title: goal });
  mkdirSync(join(dir, "instruments"));
  const views = {
    kanban: join(dir, "instruments", "kanban.json"),
    ready: join(dir, "instruments", "ready.json"),
    approve: join(dir, "instruments", "approve.json"),
    page: join(dir, "instruments", "page.html"),
    edits: join(dir, "instruments", "edits.json"),
    promises: join(dir, "instruments", "promises.html"),
  };
  writeFileSync(views.edits, JSON.stringify(edits));
  // A page that proposes and prints how each of its proposals ends.
  writeFileSync(
    views.promises,
    `<button id=ok disabled>Approve</button><button id=no disabled>Close</button><ol id=out></ol><script>
const said = (what) => out.insertAdjacentHTML("beforeend", "<li>" + what + "</li>");
const ask = (op, params) => applePi.propose(op, params).then((record) => said("recorded " + record), (error) => said("refused " + error.message));
ok.onclick = () => ask("link", { from: "human", relation: "approves", to: "task:2" });
no.onclick = () => ask("task_status", { task: 3, status: "closed" });
ok.disabled = no.disabled = false;
</script>`,
  );
  copyFileSync(join(import.meta.dirname, "fixtures", "views", "kanban.json"), views.kanban);
  writeFileSync(views.ready, JSON.stringify(readyButtons));
  writeFileSync(views.approve, JSON.stringify(approve));
  writeFileSync(
    views.page,
    `<button id=go>Approve</button><script>go.onclick = () => { applePi.propose("link", { from: "human", relation: "approves", to: "task:2" }); applePi.draft("Approved.", { refs: ["task:2"] }) }</script>`,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await openTask(page, GOALS[0]);
    await run(page, views, (query) => rows(stateDir, query), server);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
}

const open = async (page: Page, name: string) => {
  await page.locator(".instruments button", { hasText: new RegExp(`^${name}$`, "i") }).click();
};
const status = (db: (query: string) => any[][], task: number) =>
  db(`SELECT status FROM tasks WHERE id = ${task}`)[0]![0];
const acts = (page: Page) => page.locator(".composer .acts li");
const commit = (page: Page) => page.locator(".composer .send");

test("a card moved on a board bound to propose waits in the composer only, drawn hatched in its new column; removing the act puts it back; only the human's commit changes the task, as the human, linked to the board's revision", () =>
  workspace(async (page, views, db) => {
    await open(page, "kanban");
    const card = page.locator(".board .card", { hasText: "Write the parser" });
    await card.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await acts(page).first().waitFor();
    assert.equal(await page.getByRole("button", { name: "Draft moves" }).count(), 0, "no draft box of the board's own");
    assert.equal(await page.locator(".board .pending-bar").count(), 0);
    const moved = page.locator('.board-column[aria-label="ready"] .card[data-pending]', {
      hasText: "Write the parser",
    });
    await moved.waitFor();
    assert.match(await moved.innerText(), /from draft/);
    assert.equal(
      (await acts(page).locator(".act-line").innerText()).replace(/\s+/g, " "),
      "task_status task 2 → ready",
      "printed from the operation and its parameters",
    );
    assert.equal(await commit(page).innerText(), "Do 1");
    assert.equal(
      await page.locator(".composer .to").isVisible(),
      false,
      "with only acts pending there is no recipient line",
    );

    await acts(page).getByRole("button", { name: "Remove task_status" }).click();
    await page
      .locator('.board-column[aria-label="draft"] .card:not([data-pending])', { hasText: "Write the parser" })
      .waitFor();
    assert.equal(await acts(page).count(), 0);

    await card.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await moved.waitFor();
    await page.keyboard.press("Shift+ArrowRight");
    await until(
      async () =>
        (await acts(page).locator(".act-line").allInnerTexts()).join().replace(/\s+/g, " ") ===
        "task_status task 2 → closed",
      "a second move replaces the first",
    );
    await page.locator('.board-column[aria-label="closed"] .card[data-pending]').focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await until(
      async () =>
        (await acts(page).locator(".act-line").allInnerTexts()).join().replace(/\s+/g, " ") ===
        "task_status task 2 → ready",
      "and again",
    );
    await page.waitForTimeout(300);
    assert.equal(status(db, 2), "draft", "nothing is done before the human commits");
    assert.deepEqual(db("SELECT count(*) FROM links"), [[0]]);

    await commit(page).click();
    await page.locator(".acts-done .recorded").first().waitFor();
    assert.equal(await acts(page).count(), 0);
    assert.equal(status(db, 2), "ready");
    assert.deepEqual(db("SELECT changed_by FROM task_status WHERE task_id = 2"), [[null]], "changed by the human");
    const notice = db("SELECT id FROM messages WHERE task_id = 2 AND kind = 'notice' ORDER BY id DESC LIMIT 1")[0]![0];
    assert.deepEqual(db("SELECT from_ref, relation, to_ref, author_id FROM links"), [
      [`message:${notice}`, "proposed-by", `file:${views.kanban}@${revision(views.kanban)}`, null],
    ]);
    assert.match(
      (await page.locator(".acts-done .recorded").innerText()).replace(/\s+/g, " "),
      /^recorded task_status task 2 → ready /i,
      "the line is now a recorded mark",
    );
    await page
      .locator('.board-column[aria-label="ready"] .card:not([data-pending])', { hasText: "Write the parser" })
      .waitFor();
    if (shots) await page.screenshot({ path: join(shots, "recorded.png") });
  }));

test("a Table edit and a Form submit bound to propose wait in the composer and draw hatched in place; the view reads its own acts at /acts as pending, recorded with the record, or refused with the host's words", () =>
  workspace(async (page, _views, db) => {
    await open(page, "edits");
    const row = page.locator(".view-table tbody tr", { hasText: "Review the parser" });
    await row.locator("select").selectOption("closed");
    await acts(page).first().waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Draft changes" }).count(),
      0,
      "no draft box of the table's own",
    );
    await row.locator("td[data-pending]").waitFor();
    await page.getByLabel("Title").fill("Benchmark the parser");
    await page.getByRole("button", { name: "Propose it" }).click();
    await until(async () => (await acts(page).count()) === 2, "the form's act");
    await page.locator("form.view-form[data-pending]").waitFor();
    await page.locator(".canvas", { hasText: "task_status pending" }).waitFor();
    await page.locator(".canvas", { hasText: "task_create pending" }).waitFor();

    await commit(page).click();
    await page.locator(".canvas", { hasText: /task_create recorded task:5/ }).waitFor();
    await page
      .locator(".canvas", { hasText: "task_status refused Closing a task needs an outcome or reference." })
      .waitFor();
    assert.equal(db("SELECT title FROM tasks WHERE id = 5")[0]![0], "Benchmark the parser");
    assert.equal(await page.locator("form.view-form[data-pending]").count(), 0);
    assert.equal(await row.locator("td[data-pending]").count(), 0, "a refused edit is not drawn as waiting");
    await acts(page).getByRole("button", { name: "Remove task_status" }).click();
    await until(
      async () => !(await page.locator(".canvas").innerText()).includes("task_status"),
      "a removed act leaves /acts",
    );
  }));

test("an Approve button proposes a link the composer prints as the operation, not the button's label; the link exists only after commit, authored by the human", () =>
  workspace(async (page, views, db) => {
    await open(page, "approve");
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    const line = acts(page).locator(".act-line");
    await line.waitFor();
    const printed = (await line.innerText()).replace(/\s+/g, " ");
    assert.match(printed, /^link human approves /);
    assert.doesNotMatch(printed, /Approve\b/, "the view's label is not on the line");
    assert.equal(
      await line.locator('button.ref[data-ref="task:3"]').count(),
      1,
      "the reference is shown by what it points to",
    );
    assert.match(
      (await line.locator(".act-op").getAttribute("title")) ?? "",
      /^Approve · [0-9a-f]{8}$/,
      "the view and its revision are one step away",
    );
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    assert.equal(await acts(page).count(), 1, "the same act is pending once");
    assert.deepEqual(db("SELECT count(*) FROM links"), [[0]], "absent before commit");

    await commit(page).click();
    await page.locator(".acts-done .recorded").waitFor();
    const [id, author] = db("SELECT id, author_id FROM links WHERE relation = 'approves'")[0]!;
    assert.equal(author, null, "authored by the human");
    assert.deepEqual(db("SELECT from_ref, to_ref, author_id FROM links WHERE relation = 'proposed-by'"), [
      [`link:${id}`, `file:${views.approve}@${revision(views.approve)}`, null],
    ]);
  }));

test("three acts and typed words commit together in order; a refused act stays with the host's refusal, the others are recorded and the words wait", () =>
  workspace(async (page, _views, db) => {
    await open(page, "ready");
    for (const goal of GOALS.slice(1)) await page.getByRole("button", { name: `Ready ${goal}` }).click();
    await until(async () => (await acts(page).count()) === 3, "three pending acts");
    const field = page.locator(".composer textarea");
    await field.fill("These are ready.");
    assert.equal(await commit(page).innerText(), "Do 3 · Record");
    await commit(page).click();
    await until(
      () => db("SELECT count(*) FROM messages WHERE task_id = 1 AND kind = 'message'")[0]![0] === 1,
      "the words",
    );
    assert.deepEqual(
      GOALS.slice(1).map((_, i) => status(db, i + 2)),
      ["ready", "ready", "ready"],
    );
    const notices = db("SELECT id FROM messages WHERE kind = 'notice' AND task_id > 1 ORDER BY id").map(
      ([id]) => `message:${id}`,
    );
    assert.deepEqual(
      db("SELECT from_ref FROM links WHERE relation = 'proposed-by' ORDER BY id").flat(),
      notices,
      "the acts ran in order, each linked",
    );
    const [body] = db("SELECT body FROM messages WHERE task_id = 1 AND kind = 'message'")[0]!;
    assert.equal(
      body,
      `These are ready.\n\nReferences:\n${notices.map((ref) => `- ${ref}`).join("\n")}`,
      "the words carry the records the acts made",
    );
    assert.equal(await page.locator(".acts-done .recorded").count(), 3);

    // Back on the board: one move the host refuses (closing needs an outcome) between two it accepts.
    await page.locator(".instruments button", { hasText: /^kanban$/i }).click();
    const move = async (goal: string, steps: number) => {
      await page.locator(".board .card", { hasText: goal }).focus();
      for (let i = 0; i < steps; i++) await page.keyboard.press("Shift+ArrowLeft");
    };
    await move("Write the parser", 1);
    await page.locator(".board .card", { hasText: "Review the parser" }).focus();
    await page.keyboard.press("Shift+ArrowRight");
    await move("Ship the parser", 1);
    await until(async () => (await acts(page).count()) === 3, "three moves");
    await field.fill("Moved.");
    await commit(page).click();
    const refused = acts(page).locator(".act-refused");
    await refused.waitFor();
    assert.equal(await refused.innerText(), "Closing a task needs an outcome or reference.");
    assert.equal(await acts(page).count(), 1, "only the refused act stays");
    assert.match((await acts(page).locator(".act-line").innerText()).replace(/\s+/g, " "), /task 3 → closed/);
    assert.deepEqual(
      [status(db, 2), status(db, 3), status(db, 4)],
      ["draft", "ready", "draft"],
      "the acts after the refused one still ran",
    );
    assert.equal(await field.inputValue(), "Moved.", "the words wait while an act is refused");
    if (shots) await page.screenshot({ path: join(shots, "refused.png") });
    assert.equal(db("SELECT count(*) FROM messages WHERE task_id = 1 AND kind = 'message'")[0]![0], 1);
  }));

test("a proposal for bash or an unknown operation is refused at commit; proposals survive leaving the view; an HTML page proposes and drafts with references", () =>
  workspace(async (page, views, db, server) => {
    for (const operation of ["bash", "deploy"]) {
      const token = await humanToken(server);
      const response = await fetch(
        `${server.url}api/ops/${operation}?proposed_by=${encodeURIComponent(`file:${views.approve}@${revision(views.approve)}`)}`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ command: "true" }),
        },
      );
      assert.equal(response.status, 404);
      assert.match((await response.json()).error, new RegExp(`^No operation ${operation}`));
    }
    assert.deepEqual(db("SELECT count(*) FROM links"), [[0]]);

    await open(page, "approve");
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await acts(page).first().waitFor();
    await page.evaluate(() => (history.pushState(null, "", "/tasks"), dispatchEvent(new Event("route"))));
    await page.locator(".task-line > .t").first().waitFor();
    await openTask(page, GOALS[0]);
    await open(page, "approve");
    await acts(page).first().waitFor();
    assert.equal(await acts(page).count(), 1, "the act survives leaving the view");
    await acts(page).getByRole("button", { name: "Remove link" }).click();
    assert.equal(await acts(page).count(), 0);

    await open(page, "page");
    const frame = page.frameLocator(".instrument.whole iframe");
    await frame.locator("#go").click();
    await acts(page).first().waitFor();
    assert.match((await acts(page).locator(".act-line").innerText()).replace(/\s+/g, " "), /^link human approves /);
    assert.equal(await page.locator(".composer textarea").inputValue(), "Approved.");
    await page.locator(`.composer .refs-row button.ref[data-ref="task:2"]`).waitFor();
    assert.equal(await commit(page).innerText(), "Do 1 · Record");
    await commit(page).click();
    await until(() => db("SELECT count(*) FROM links WHERE relation = 'proposed-by'")[0]![0] === 1, "the page's act");
    assert.deepEqual(db("SELECT to_ref FROM links WHERE relation = 'proposed-by'"), [
      [`file:${views.page}@${revision(views.page)}`],
    ]);
  }));

test("the checker reads a proposal's parameters against the host's own operation schemas; the operations a view proposes are the host's, less the named ones", async () => {
  const button = (params: unknown) =>
    validateInstrument(
      JSON.stringify({
        root: "b",
        elements: { b: { type: "Button", props: { label: "Do" }, on: { press: { action: "propose", params } } } },
      }),
    );
  const errors = (params: unknown) => ((r) => (r.ok ? [] : r.errors))(button(params));
  assert.deepEqual(errors({ operation: "task_status", params: { task: 2, status: "ready" } }), []);
  assert.deepEqual(proposal("task_create", { title: "A task" }), { params: { title: "A task" } });
  assert.deepEqual(
    errors({ operation: "task_status", params: { task: 2, status: "blocked", reason: "Waiting", refs: ["task:3"] } }),
    [],
  );
  assert.ok(proposable.includes("task_status"));
  assert.deepEqual(
    errors({ operation: "task_status", params: { task: { $template: "${id}" }, status: "ready" } }),
    [],
    "a $template that reads as one value",
  );
  assert.deepEqual(
    errors({ operation: "task_status", params: { task: { $template: "task ${id}" }, status: "ready" } }),
    ["b/on/press/params/params/task: a number; a $template here is one ${…}"],
  );
  assert.deepEqual(errors({ operation: "task_status", params: { taks: 2, status: "redy" } }), [
    "b/on/press/params/params/taks: task_status takes task, status, reason, refs, outcome, completion, result",
    "b/on/press/params/params: task_status needs task",
    "b/on/press/params/params/status: must be equal to one of the allowed values",
  ]);
  assert.deepEqual(
    errors({ operation: "link", params: { from: "human", relation: "approves", to: "task:3", notes: "x" } }),
    ["b/on/press/params/params/notes: link takes from, relation, to, note"],
  );
  for (const field of [{ request: "Ada" }, { answers: 1 }]) {
    const params = { message: "Check this", to: ["Ada"], ...field };
    assert.match(errors({ operation: "send", params }).join(), /params\/(request|answers): send takes/);
  }
  for (const operation of [
    "introspect",
    "retry_directory",
    "network",
    "peers",
    "transcript",
    "task_join",
    "budget",
    "deadline",
    "select",
    "exit",
    "yield",
    "stats",
    "runs",
    "task_results",
    "task_control",
    "attentiveness",
    "task_usage",
    "lock",
    "Deploy",
  ])
    assert.match(
      errors({ operation, params: {} }).join(),
      /b\/on\/press\/params\/operation: a host operation a view proposes, or an operation an agent made/,
      operation,
    );
  for (const operation of [
    "introspect",
    "retry_directory",
    "network",
    "peers",
    "transcript",
    "budget",
    "deadline",
    "select",
    "yield",
    "exit",
    "checkpoint",
    "stats",
    "runs",
    "task_results",
    "task_control",
    "attentiveness",
    "task_usage",
    "state",
    "lock",
  ])
    assert.deepEqual(proposal(operation, { query: "SELECT 1" }), { error: `A view does not propose ${operation}.` });
  assert.deepEqual(
    errors({ operation: "request-review", params: { of: "task:1" } }),
    [],
    "an operation an agent made takes any parameters",
  );

  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  try {
    const outside = [
      "network",
      "peers",
      "transcript",
      "introspect",
      "consultation_cancel",
      "consultation_decide",
      "decision_update",
      "decision_invite",
      "decision_contribute",
      "elicit",
      "elicitation_answer",
      "elicitation_cancel",
      "elicitation_get",
      "verify",
      "task_join",
      "task_leave",
      "stop",
      "retire",
      "retry_directory",
      "budget",
      "deadline",
      "select",
      "yield",
      "exit",
      "checkpoint",
      "stats",
      "runs",
      "task_results",
      "task_control",
      "attentiveness",
      "task_usage",
      "state",
      "lock",
    ];
    const all = [...host.operations, ...host.controls];
    assert.deepEqual(
      all
        .map((o) => o.name)
        .filter((name) => !outside.includes(name))
        .sort(),
      [...proposable].sort(),
      "a new host operation is proposable or named here",
    );
    for (const name of proposable) {
      const schema = all.find((o) => o.name === name)!.parameters;
      if (name !== "send" && name !== "spawn") {
        assert.equal(schema, parameters[name], `${name} checks against the operation's own schema`);
        continue;
      }
      // Routed tools add host and also accept network receipt IDs. Views propose local calls only.
      const { host: route, ...local } = schema.properties;
      assert.ok(route);
      if (name === "send") {
        // Only agents can request or answer peer mail and publish decision advice.
        assert.ok(Type.IsUnion(local.answers));
        ["revision", "answer", "replyTo", "path", "request", "answers"].forEach((key) => {
          assert.ok(local[key]);
          delete local[key];
        });
      }
      assert.deepEqual(local, parameters[name].properties);
      assert.deepEqual(schema.required, parameters[name].required);
    }
  } finally {
    await host.stop();
  }
});

test("HTTP proposals accept task creation but refuse restricted tools and controls", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  const token = await humanToken(server);
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" };
  const propose = (path: string, body: Record<string, unknown>) =>
    fetch(`${server.url}api/${path}?proposed_by=${encodeURIComponent("file:/test@sha256:" + "0".repeat(64))}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  const created = await propose("tools/task_create", { title: "A task" });
  assert.equal(created.status, 200);
  assert.match((await created.json()).ref, /^task:/);
  for (const path of ["ops/budget", "tools/introspect", "tools/task_control", "tools/attentiveness"]) {
    const response = await propose(path, {});
    assert.equal(response.status, 400, path);
    assert.match((await response.json()).error, /A view does not propose/);
  }
  const response = await fetch(`${server.url}api/tools`, { headers });
  const { text } = await response.json();
  assert.match(text, /^task_create /m);
});

test("an HTML page's proposal is a promise: it resolves with the record when the human commits, and rejects with the host's refusal or when the human removes the act", () =>
  workspace(async (page, _views, db) => {
    await open(page, "promises");
    const frame = page.frameLocator(".instrument.whole iframe");
    await frame.locator("#ok").click();
    await acts(page).getByRole("button", { name: "Remove link" }).waitFor();
    await frame.locator("#no").click();
    await until(async () => (await acts(page).count()) === 2, "two acts");
    await commit(page).click();
    const said = frame.locator("#out li");
    await until(async () => (await said.count()) === 2, "both answered");
    const link = db("SELECT id FROM links WHERE relation = 'approves'")[0]![0];
    assert.deepEqual((await said.allInnerTexts()).sort(), [
      `recorded link:${link}`,
      "refused Closing a task needs an outcome or reference.",
    ]);
    await acts(page).getByRole("button", { name: "Remove task_status" }).click();
    await frame.locator("#ok").click();
    await acts(page).first().waitFor();
    await acts(page).getByRole("button", { name: "Remove link" }).click();
    await frame.locator("#out li", { hasText: "refused removed by the human" }).waitFor();
    assert.equal(db("SELECT count(*) FROM links WHERE relation = 'approves'")[0]![0], 1);
  }));

test("the human lets one view revision act directly from the host line: a link by the human to that revision, drawn only from the record, revoked by the same control; a rewritten file asks again; direct records fold to the last few and a count", () =>
  workspace(async (page, views, db) => {
    await open(page, "kanban");
    const control = page.locator(".view-line .view-direct");
    assert.equal(await control.getAttribute("aria-pressed"), "false", "confirming every act is the default");
    if (shots) await page.screenshot({ path: join(shots, "direct-off-1440-light.png") });
    await control.click();
    const at = `file:${views.kanban}@${revision(views.kanban)}`;
    await page.locator('.view-line .view-direct[aria-pressed="true"]').waitFor();
    assert.deepEqual(
      db("SELECT from_ref, relation, to_ref, author_id FROM links"),
      [["human", "allows-acts", at, null]],
      "readable with introspect",
    );
    await page.locator(".view-line .view-info").click();
    await page.locator(".view-info-layer .position", { hasText: "allows-acts" }).waitFor();
    await page.keyboard.press("Escape");

    const move = async (goal: string, key: string) => {
      await page.locator(".board .card", { hasText: goal }).focus();
      await page.keyboard.press(key);
    };
    await move("Write the parser", "Shift+ArrowRight");
    await until(() => status(db, 2) === "ready", "done at once");
    assert.equal(await acts(page).count(), 0, "nothing waits in the composer");
    await page.locator(".acts-done .recorded", { hasText: "task 2 → ready" }).waitFor();
    await move("Review the parser", "Shift+ArrowRight");
    await until(() => status(db, 3) === "ready", "the second");
    await move("Review the parser", "Shift+ArrowRight");
    await page
      .locator('.acts-done [data-status="refused"]', { hasText: "Closing a task needs an outcome or reference." })
      .waitFor();
    await page
      .locator('.board-column[aria-label="ready"] .card:not([data-pending])', { hasText: "Review the parser" })
      .waitFor();
    assert.equal(status(db, 3), "ready");
    await move("Ship the parser", "Shift+ArrowRight");
    await move("Plan the parser", "Shift+ArrowRight");
    await until(async () => (await page.locator(".acts-done > li.recorded").count()) === 3, "the last few");
    assert.equal(await page.locator(".acts-done .acts-more").innerText(), "2 more");
    await until(
      async () => (await page.locator('.acts-done [data-status="pending"]').count()) === 0,
      "every direct act answered",
    );
    for (const width of [1440, 420])
      for (const theme of ["light", "dark"]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
        if (shots) await page.screenshot({ path: join(shots, `direct-on-${width}-${theme}.png`) });
      }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator(".acts-done .acts-more").click();
    assert.equal(await page.locator(".acts-done > li.recorded").count(), 5);
    assert.equal(db("SELECT count(*) FROM links WHERE relation = 'proposed-by'")[0]![0], 4);

    writeFileSync(
      views.kanban,
      readFileSync(views.kanban, "utf8").replace('"draft", "ready", "closed"', '"draft", "ready", "closed", "dropped"'),
    );
    await page.locator('.board-column[aria-label="dropped"]').waitFor();
    await page.locator('.view-line .view-direct[aria-pressed="false"]').waitFor();
    await move("Ship the parser", "Shift+ArrowLeft");
    await acts(page).first().waitFor();
    assert.equal(status(db, 4), "ready", "changed content does not inherit approval");
    await acts(page).getByRole("button", { name: "Remove task_status" }).click();

    writeFileSync(views.kanban, readFileSync(views.kanban, "utf8").replace(', "dropped"', ""));
    await page.locator('.view-line .view-direct[aria-pressed="true"]').waitFor();
    await control.click();
    await page.locator('.view-line .view-direct[aria-pressed="false"]').waitFor();
    assert.deepEqual(
      db("SELECT relation FROM links WHERE from_ref = 'human' AND to_ref = '" + at + "' ORDER BY id").flat(),
      ["allows-acts", "revokes-acts"],
    );
  }));

// Check the same composer geometry at both viewport sizes and themes.
async function checkComposerLayouts(page: Page, count: number) {
  for (const width of [1440, 420]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      const box = (await page.locator(".composer").boundingBox())!;
      assert.ok(box.y >= 0 && box.y + box.height <= 900, `${count} acts at ${width}: the composer is on the page`);
      assert.ok(await page.locator(".composer .send").isVisible());
      if (shots) await page.screenshot({ path: join(shots, `acts-${count}-${width}-${theme}.png`) });
    }
  }
}

test("the composer holds one, three and twelve pending acts without leaving the page, at 1440 and 420, light and dark", () =>
  workspace(
    async (page) => {
      await open(page, "ready");
      const buttons = page.locator(".canvas .view-button");
      await buttons.first().waitFor();
      for (const [count, upto] of [
        [1, 1],
        [3, 3],
        [12, 12],
      ] as const) {
        for (let i = await acts(page).count(); i < upto; i++) await buttons.nth(i).click();
        await until(async () => (await acts(page).count()) === count, `${count} acts`);
        await checkComposerLayouts(page, count);
        await page.setViewportSize({ width: 1440, height: 900 });
      }
    },
    (from) =>
      Array.from({ length: 12 - (GOALS.length - 1) }, (_, i) => `Task number ${from + i + 1} of the parser work`),
  ));
