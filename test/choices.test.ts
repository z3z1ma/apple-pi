import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { choose, openChoices, readTaskFile } from "../src/instruments/files.ts";
import { scriptedProvider, startHost, tempDir } from "./harness.ts";

const example = JSON.parse(readFileSync(join(import.meta.dirname, "..", "src", "instruments", "example.json"), "utf8"));
const withOptions = (text: string, options: { id: string; label: string }[]) => ({
  ...example,
  elements: { ...example.elements, intro: { ...example.elements.intro, props: { text } }, pick: { ...example.elements.pick, props: { ...example.elements.pick.props, options } } },
});

test("Needs you lists a view's open choice once, not after the human chose an option it still offers, and not on a closed task", async () => {
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  const dir = tempDir("apple-pi-task-");
  const view = join(dir, "instruments", "pick.json");
  const write = (text: string, options: { id: string; label: string }[]) => writeFileSync(view, JSON.stringify(withOptions(text, options)));
  const ab = [{ id: "A", label: "Layout A" }, { id: "B", label: "Layout B" }];
  try {
    for (const goal of ["one", "two", "three"]) await host.call(null, "create_task", { goal, path: dir });
    mkdirSync(join(dir, "instruments"));
    write("first", ab);
    assert.deepEqual((await openChoices(host)).map((c) => [c.task, c.path, c.questions]), [[1, view, ["Which layout?"]]], "one item for a view three tasks share");

    await choose(host, { path: view, revision: (await readTaskFile(host, view)).revision, option: "A" });
    assert.deepEqual(await openChoices(host), []);
    write("rewritten after the choice", ab);
    assert.deepEqual(await openChoices(host), [], "a rewrite with the same options asks nothing new");
    write("new options", [{ id: "C", label: "Layout C" }, ...ab.slice(1)]);
    assert.equal((await openChoices(host)).length, 1, "a rewrite that drops the chosen option asks again");

    await host.call(null, "set_task_status", { task: 1, status: "closed", outcome: "done" });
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
    await host.call(null, "create_task", { goal: "the repository", path: "." });
    await host.call(null, "create_task", { goal: "the docs", path: "docs" });
    mkdirSync(join(view, ".."));
    writeFileSync(view, JSON.stringify(example));
    assert.deepEqual((await openChoices(host)).map((c) => [c.task, c.path]), [[2, view]]);
    await choose(host, { path: view, revision: (await readTaskFile(host, view)).revision, option: "A" });
    assert.deepEqual(await openChoices(host), []);
  } finally {
    await host.stop();
  }
});
