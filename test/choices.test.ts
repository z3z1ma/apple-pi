import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { choose, readTaskFile, viewChoices } from "../src/instruments/files.ts";
import { scriptedProvider, startHost, tempDir } from "./harness.ts";

const example = JSON.parse(readFileSync(join(import.meta.dirname, "..", "src", "instruments", "example.json"), "utf8"));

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
    await host.call(null, "task_create", { title: "the repository", path: "." });
    for (const goal of ["the docs", "the docs again", "the docs, closed"])
      await host.call(null, "task_create", { title: goal, path: "docs" });
    await host.call(null, "task_status", { task: 4, status: "closed", outcome: "done" });
    mkdirSync(join(view, ".."));
    writeFileSync(view, JSON.stringify(example));
    const revision = (await readTaskFile(host, view)).revision;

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

test("a queue records one attributed choice per item, refuses unknown items and reads back each selection", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const dir = tempDir("apple-pi-task-");
  const view = join(dir, "instruments", "queue.json");
  const chosen = () =>
    host.store
      .mentions(`file:${view}@`)
      .messages.filter((m) => m.body.startsWith("Chose "))
      .map((m) => [m.author, m.task_id, m.body.split(": file:")[0]]);
  try {
    await host.call(null, "task_create", { title: "Merge the parser changes", path: dir });
    mkdirSync(join(dir, "instruments"));
    writeFileSync(view, JSON.stringify(queue));
    const revision = (await readTaskFile(host, view)).revision;

    await choose(host, { path: view, revision, option: "merge", item: "c1", note: " first " });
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

    await assert.rejects(choose(host, { path: view, revision, option: "merge", item: "c9" }), /offers no item c9/);
    await assert.rejects(choose(host, { path: view, revision, option: "merge" }), /names none/);
    await choose(host, { path: view, revision, option: "merge", item: "c3" });
    assert.deepEqual(
      viewChoices(host, view).map(({ item, option }) => [item, option]),
      [
        ["c1", "merge"],
        ["c2", "hold"],
        ["c3", "merge"],
      ],
    );
  } finally {
    await host.stop();
  }
});
