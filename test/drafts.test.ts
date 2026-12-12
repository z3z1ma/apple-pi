import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY, listDrafts, readDraft, saveDraft } from "../src/ui/drafts.ts";

test("composer and palette share existing per-place draft keys and records", () => {
  sessionStorage.clear();
  try {
    assert.deepEqual(readDraft("agent:Mira"), EMPTY);
    const saved = {
      ...EMPTY,
      text: "Half a thought",
      to: ["Sol"],
      task: 3,
      broadcast: false,
      refs: ["task:3"],
      fresh: { cwd: "/work", name: "Ada", model: "", effort: "" },
    };
    saveDraft("agent:Mira", saved);
    assert.equal(sessionStorage.getItem("apple-pi-draft:agent:Mira"), JSON.stringify(saved));
    // Existing partial drafts retain the composer's previous default-merging behavior.
    sessionStorage.setItem("apple-pi-draft:task:3", JSON.stringify({ text: "Task draft" }));
    sessionStorage.setItem("apple-pi-written", "[]");
    assert.deepEqual(readDraft("agent:Mira"), saved);
    assert.deepEqual(readDraft("task:3"), { ...EMPTY, text: "Task draft" });
    assert.deepEqual(listDrafts(), [
      { context: "agent:Mira", draft: saved },
      { context: "task:3", draft: { ...EMPTY, text: "Task draft" } },
    ]);
    saveDraft("agent:Mira", EMPTY);
    assert.equal(sessionStorage.getItem("apple-pi-draft:agent:Mira"), null);
    assert.deepEqual(listDrafts(), [{ context: "task:3", draft: { ...EMPTY, text: "Task draft" } }]);
  } finally {
    sessionStorage.clear();
  }
});
