import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { choose, dismissChoice, openChoices, readTaskFile, viewChoices } from "../src/instruments/files.ts";
import { rows, say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

const example = JSON.parse(readFileSync(join(import.meta.dirname, "..", "src", "instruments", "example.json"), "utf8"));
const withOptions = (text: string, options: { id: string; label: string }[]) => ({
  ...example,
  elements: {
    ...example.elements,
    intro: { ...example.elements.intro, props: { text } },
    pick: { ...example.elements.pick, props: { ...example.elements.pick.props, options } },
  },
});

test("Needs you lists a view's open choice once, not after the human chose an option it still offers, and not on a closed task", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const dir = tempDir("apple-pi-task-");
  const view = join(dir, "instruments", "pick.json");
  const write = (text: string, options: { id: string; label: string }[]) =>
    writeFileSync(view, JSON.stringify(withOptions(text, options)));
  const ab = [
    { id: "A", label: "Layout A" },
    { id: "B", label: "Layout B" },
  ];
  try {
    for (const goal of ["one", "two", "three"]) await host.call(null, "create_task", { title: goal, path: dir });
    mkdirSync(join(dir, "instruments"));
    write("first", ab);
    assert.deepEqual(
      (await openChoices(host)).map((c) => [c.task, c.path, c.questions]),
      [[3, view, ["Which layout?"]]],
      "one item for a view three tasks share, on the newest",
    );

    await choose(host, { path: view, revision: (await readTaskFile(host, view)).revision, option: "A" });
    assert.deepEqual(await openChoices(host), []);
    write("rewritten after the choice", ab);
    assert.deepEqual(await openChoices(host), [], "a rewrite with the same options asks nothing new");
    write("new options", [{ id: "C", label: "Layout C" }, ...ab.slice(1)]);
    assert.equal((await openChoices(host)).length, 1, "a rewrite that drops the chosen option asks again");

    for (const task of [1, 2, 3]) await host.call(null, "set_task_status", { task, status: "closed", outcome: "done" });
    assert.deepEqual(await openChoices(host), [], "a view on a closed task asks nothing");
  } finally {
    await host.stop();
  }
});

test("a view in a task directory inside another task's directory belongs to the inner task: Needs you lists it there and a choice clears it", async () => {
  const work = tempDir("apple-pi-work-");
  const host = await startHost(tempDir("apple-pi-state-"), work, scriptedProvider({}).faux);
  const view = join(work, "docs", "instruments", "pick.json");
  try {
    await host.call(null, "create_task", { title: "the repository", path: "." });
    await host.call(null, "create_task", { title: "the docs", path: "docs" });
    mkdirSync(join(view, ".."));
    writeFileSync(view, JSON.stringify(example));
    assert.deepEqual(
      (await openChoices(host)).map((c) => [c.task, c.path]),
      [[2, view]],
    );
    await choose(host, { path: view, revision: (await readTaskFile(host, view)).revision, option: "A" });
    assert.deepEqual(await openChoices(host), []);
  } finally {
    await host.stop();
  }
});

test("a choice is recorded on the task the page names; without one, on the open task with the longest directory, the newest on a tie", async () => {
  const work = tempDir("apple-pi-work-");
  const host = await startHost(tempDir("apple-pi-state-"), work, scriptedProvider({}).faux);
  const view = join(work, "docs", "instruments", "pick.json");
  const chosenOn = () =>
    host.store
      .mentions(`file:${view}@`)
      .messages.filter((m) => m.body.startsWith("Chose "))
      .map((m) => [m.task_id, m.body.slice(0, "Chose Layout A".length)]);
  try {
    await host.call(null, "create_task", { title: "the repository", path: "." });
    for (const goal of ["the docs", "the docs again", "the docs, closed"])
      await host.call(null, "create_task", { title: goal, path: "docs" });
    await host.call(null, "set_task_status", { task: 4, status: "closed", outcome: "done" });
    mkdirSync(join(view, ".."));
    writeFileSync(view, JSON.stringify(example));
    const revision = (await readTaskFile(host, view)).revision;
    assert.deepEqual(
      (await openChoices(host)).map((c) => c.task),
      [3],
    );

    await choose(host, { path: view, revision, option: "A", task: 2 });
    assert.deepEqual(chosenOn(), [[2, "Chose Layout A"]], "the named task");
    await choose(host, { path: view, revision, option: "B" });
    assert.deepEqual(
      chosenOn(),
      [
        [2, "Chose Layout A"],
        [3, "Chose Layout B"],
      ],
      "the newest open task of the longest directory",
    );
    assert.deepEqual(await openChoices(host), []);
    await assert.rejects(
      choose(host, { path: view, revision, option: "A", task: 1 }),
      /is not a view of task 1/,
      "a task whose instruments folder does not hold the file",
    );
  } finally {
    await host.stop();
  }
});

const queue = {
  root: "q",
  data: {
    changes: {
      sql: "SELECT 'c1' AS id, 'Rename the parser' AS label UNION ALL SELECT 'c2', 'Clamp the slice' UNION ALL SELECT 'c3', 'Drop the flag'",
    },
  },
  elements: {
    q: {
      type: "Choice",
      props: {
        question: "Merge each change?",
        options: [
          { id: "merge", label: "Merge" },
          { id: "hold", label: "Hold" },
        ],
        items: { $state: "/data/changes" },
      },
      on: { select: { action: "choose" } },
    },
  },
};

test("a queue records one attributed choice per item, Needs you lists it once with the count still open, and an item it no longer offers is refused", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const dir = tempDir("apple-pi-task-");
  const view = join(dir, "instruments", "queue.json");
  const chosen = () =>
    host.store
      .mentions(`file:${view}@`)
      .messages.filter((m) => m.body.startsWith("Chose "))
      .map((m) => [m.author, m.task_id, m.body.split(": file:")[0]]);
  try {
    await host.call(null, "create_task", { title: "Merge the parser changes", path: dir });
    mkdirSync(join(dir, "instruments"));
    writeFileSync(view, JSON.stringify(queue));
    const revision = (await readTaskFile(host, view)).revision;
    assert.deepEqual(
      (await openChoices(host)).map((c) => c.questions),
      [["Merge each change? (3 of 3 open)"]],
    );

    await choose(host, { path: view, revision, option: "merge", item: "c1", note: " first " });
    assert.deepEqual(
      (await openChoices(host)).map((c) => c.questions),
      [["Merge each change? (2 of 3 open)"]],
      "one item per view, counting down",
    );
    await choose(host, { path: view, revision, option: "hold", item: "c2" });
    assert.deepEqual(chosen(), [
      [null, 1, "Chose Merge for Rename the parser (option merge, item c1)"],
      [null, 1, "Chose Hold for Clamp the slice (option hold, item c2)"],
    ]);
    assert.match(
      host.store.mentions(`file:${view}@`).messages[1]!.body,
      new RegExp(`file:${view}@${revision}#option=hold&item=c2$`),
    );
    // The choice itself is the human's link to the option's exact reference.
    const links = await host.call(null, "introspect", {
      query:
        "SELECT from_ref, author_id, to_ref, to_revision, to_fragment, note FROM links WHERE relation = 'chose' AND to_kind = 'file' AND to_key = ? ORDER BY id",
      params: [view],
    });
    assert.deepEqual(JSON.parse(links.text).rows, [
      ["human", null, `file:${view}@${revision}#option=merge&item=c1`, revision, "option=merge&item=c1", "first"],
      ["human", null, `file:${view}@${revision}#option=hold&item=c2`, revision, "option=hold&item=c2", null],
    ]);
    assert.deepEqual(
      (await openChoices(host)).map((c) => c.questions),
      [["Merge each change? (1 of 3 open)"]],
    );

    await assert.rejects(choose(host, { path: view, revision, option: "merge", item: "c9" }), /offers no item c9/);
    await assert.rejects(choose(host, { path: view, revision, option: "merge" }), /names none/);
    await choose(host, { path: view, revision, option: "merge", item: "c3" });
    assert.deepEqual(await openChoices(host), [], "every item answered");
  } finally {
    await host.stop();
  }
});

test("passing hides only that revision across restarts, without answering or notifying anyone", async () => {
  const state = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const start = () => startHost(state, work, scriptedProvider({}).faux);
  const host = await start();
  await host.call(null, "create_task", { title: "Review", path: work });
  const view = join(work, "instruments", "queue.json");
  mkdirSync(join(work, "instruments"));
  writeFileSync(view, JSON.stringify(queue));
  const { revision } = (await openChoices(host))[0]!;
  const activity = () => rows(state, "SELECT (SELECT count(*) FROM links), (SELECT count(*) FROM messages)");
  const before = activity();
  await assert.rejects(dismissChoice(host, view, ""), /no longer open/);
  await dismissChoice(host, view, revision);
  await dismissChoice(host, view, revision);
  assert.deepEqual(await openChoices(host), []);
  assert.deepEqual(activity(), before);
  await host.stop();

  const restarted = await start();
  assert.deepEqual(await openChoices(restarted), []);
  writeFileSync(view, JSON.stringify(queue, null, 2));
  const current = (await openChoices(restarted))[0]!;
  assert.notEqual(current.revision, revision);
  assert.deepEqual(current.questions, ["Merge each change? (3 of 3 open)"]);
  writeFileSync(view, JSON.stringify(queue));
  await assert.rejects(dismissChoice(restarted, view, current.revision), /no longer open/);
  assert.deepEqual(await openChoices(restarted), []);
});

test("passing one inline block leaves the other block in the same entry open", async () => {
  const { items: _items, ...props } = queue.elements.q.props;
  const block = "```view\n" + JSON.stringify({ root: "q", elements: { q: { ...queue.elements.q, props } } }) + "\n```";
  const { faux } = scriptedProvider({ Mira: [say(`${block}\n\n${block}`)] });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  await send(host, "Mira", "Ask twice");
  await settled(host);
  const choices = await openChoices(host);
  assert.equal(choices.length, 2);
  const first = choices[0]!;
  assert.equal(first.revision, "");
  await dismissChoice(host, first.path, first.revision);
  assert.deepEqual(await openChoices(host), choices.slice(1));
  assert.deepEqual(viewChoices(host, first.path), []);
});
