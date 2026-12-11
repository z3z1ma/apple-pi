import assert from "node:assert/strict";
import { test } from "node:test";
import { BufferStore, dirty } from "../src/ui/codebase-buffers.ts";
import type { CodebaseFile, CodebaseSave } from "../src/core/codebase.ts";

const file = (path: string, text: string, revision = text): CodebaseFile => ({ path, text, revision });
const defer = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
};
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function fixture() {
  const disk = new Map([
    ["a", file("a", "A")],
    ["b", file("b", "B")],
    ["c", file("c", "C")],
  ]);
  const store = new BufferStore({
    read: async (path) => {
      const found = disk.get(path);
      if (!found) throw new Error("Missing file");
      return found;
    },
    save: async (path, text, revision) => {
      const current = disk.get(path)!;
      if (current.revision !== revision)
        return { ok: false, conflict: true, text: current.text, revision: current.revision };
      const next = file(path, text);
      disk.set(path, next);
      return { ok: true, revision: next.revision };
    },
  });
  return { store, disk };
}

test("preview tabs are replaced, editing pins, and dirty tabs require discard", async () => {
  const { store } = fixture();
  store.open("a", false);
  await tick();
  store.open("b", false);
  await tick();
  assert.deepEqual(
    store.snapshot().tabs.map((tab) => tab.path),
    ["b"],
  );
  store.change("b", "draft");
  store.open("c", false);
  await tick();
  assert.deepEqual(
    store.snapshot().tabs.map((tab) => tab.path),
    ["b", "c"],
  );
  assert.equal(store.get("b")?.pinned, true);
  assert.equal(store.close("b"), false);
  assert.equal(store.close("b", true), true);
  assert.equal(store.snapshot().active, "c");
});

test("clean disk changes record one revision pair and a dismissible notice", async () => {
  const { store, disk } = fixture();
  store.open("a", true);
  await tick();
  const initial = store.get("a")!;
  assert.equal(initial.externalChangedAt, null);
  assert.equal(initial.previous, null);
  assert.equal(initial.previousSource, null);

  const edited = file("a", "disk edit", "rev-2");
  disk.set("a", edited);
  const before = Date.now();
  await store.refresh("a");
  const changed = store.get("a")!;
  assert.deepEqual(changed.file, edited);
  assert.equal(changed.text, edited.text);
  assert.deepEqual(changed.previous, initial.file);
  assert.equal(changed.previousSource, "disk");
  assert.ok(changed.externalChangedAt !== null && changed.externalChangedAt >= before);
  assert.ok(changed.externalChangedAt <= Date.now());

  await store.refresh("a");
  assert.strictEqual(store.get("a"), changed);
  store.acknowledgeExternal("a");
  const acknowledged = store.get("a")!;
  assert.deepEqual(acknowledged, { ...changed, externalChangedAt: null });
  await store.refresh("a");
  assert.strictEqual(store.get("a"), acknowledged);

  const next = file("a", "another disk edit", "rev-3");
  disk.set("a", next);
  await store.refresh("a");
  assert.deepEqual(store.get("a")?.previous, edited);
  assert.deepEqual(store.get("a")?.file, next);
  assert.notEqual(store.get("a")?.externalChangedAt, null);
});

test("saving resets the disk notice and records the saved revision as a local write", async () => {
  const { store, disk } = fixture();
  store.open("a", true);
  await tick();
  const beforeSave = file("a", "disk edit", "rev-2");
  disk.set("a", beforeSave);
  await store.refresh("a");
  store.change("a", "saved draft");
  await store.save("a");
  await tick();
  const saved = store.get("a")!;
  assert.deepEqual(saved.previous, beforeSave);
  assert.deepEqual(saved.file, file("a", "saved draft"));
  assert.equal(saved.previousSource, "save");
  assert.equal(saved.externalChangedAt, null);
  await store.refresh("a");
  assert.strictEqual(store.get("a"), saved);
});

test("external revisions replace clean buffers; dirty buffers retain their draft and conflict", async () => {
  const { store, disk } = fixture();
  store.open("a", true);
  await tick();
  disk.set("a", file("a", "agent edit"));
  await store.refresh("a");
  assert.equal(store.get("a")!.text, "agent edit");
  assert.equal(store.get("a")!.previous?.text, "A");
  store.change("a", "human draft");
  disk.set("a", file("a", "new agent edit"));
  await store.refresh("a");
  assert.equal(store.get("a")!.text, "human draft");
  assert.equal(store.get("a")!.disk?.text, "new agent edit");
  await store.save("a");
  assert.equal(disk.get("a")!.text, "new agent edit");
  store.resolve("a", true);
  assert.equal(store.get("a")!.text, "human draft");
  assert.equal(store.get("a")!.file?.text, "new agent edit");
  assert.equal(store.get("a")!.previous?.text, "agent edit");
  assert.equal(store.get("a")!.externalChangedAt, null);
  assert.equal(store.get("a")!.previousSource, "disk");
  await store.save("a");
  await tick();
  assert.equal(disk.get("a")!.text, "human draft");
  assert.equal(dirty(store.get("a")!), false);
});

test("a revision conflict returned by save preserves a draft even before a watch event", async () => {
  const { store, disk } = fixture();
  store.open("a", true);
  await tick();
  store.change("a", "human draft");
  disk.set("a", file("a", "agent edit"));
  await store.save("a");
  await tick();
  assert.equal(store.get("a")?.text, "human draft");
  assert.equal(store.get("a")?.disk?.text, "agent edit");
  assert.equal(store.get("a")?.externalChangedAt, null);
  store.resolve("a", false);
  assert.equal(store.get("a")?.text, "agent edit");
  assert.equal(dirty(store.get("a")!), false);
  assert.equal(store.get("a")?.previous?.text, "A");
  assert.equal(store.get("a")?.previousSource, "disk");
  assert.equal(store.get("a")?.externalChangedAt, null);
});

test("typing during save remains dirty relative to the exact text that was written", async () => {
  let disk = file("a", "A");
  const pending = defer<CodebaseSave>();
  const store = new BufferStore({ read: async () => disk, save: () => pending.promise });
  store.open("a", true);
  await tick();
  store.change("a", "first");
  const saving = store.save("a");
  store.change("a", "second");
  disk = file("a", "first");
  pending.resolve({ ok: true, revision: "first" });
  await saving;
  await tick();
  assert.equal(store.get("a")?.text, "second");
  assert.equal(store.get("a")?.file?.text, "first");
  assert.equal(dirty(store.get("a")!), true);
  assert.equal(store.get("a")?.disk, null);
});

test("reverting during a conflicting save preserves the edit and requires explicit resolution", async () => {
  let disk = file("a", "A");
  const pending = defer<CodebaseSave>();
  const store = new BufferStore({ read: async () => disk, save: () => pending.promise });
  store.open("a", true);
  await tick();
  store.change("a", "submitted draft");
  const saving = store.save("a");
  store.change("a", "A");
  disk = file("a", "disk edit");
  pending.resolve({ ok: false, conflict: true, revision: disk.revision, text: disk.text });
  await saving;
  await tick();
  assert.equal(store.get("a")?.text, "A");
  assert.equal(store.get("a")?.externalChangedAt, null);
  assert.equal(dirty(store.get("a")!), true);
  assert.equal(store.close("a"), false);

  disk = file("a", "another disk edit");
  await store.refresh("a");
  assert.equal(store.get("a")?.text, "A");
  assert.deepEqual(store.get("a")?.disk, disk);
  store.resolve("a", true);
  assert.equal(store.get("a")?.text, "A");
  assert.equal(dirty(store.get("a")!), true);
  assert.deepEqual(store.get("a")?.file, disk);
});

test("a missing file retains its draft and prevents resolving against a stale disk version", async () => {
  const { store, disk } = fixture();
  store.open("a", true);
  await tick();
  const beforeConflict = store.get("a")!.file;
  store.change("a", "draft");
  const observed = file("a", "disk edit");
  disk.set("a", observed);
  await store.refresh("a");
  disk.delete("a");
  await store.refresh("a");
  const missing = store.get("a")!;
  assert.equal(missing.error, "Missing file");
  assert.deepEqual(missing.file, beforeConflict);
  assert.equal(missing.text, "draft");
  assert.deepEqual(missing.disk, observed);
  assert.equal(missing.externalChangedAt, null);
  store.resolve("a", true);
  store.resolve("a", false);
  assert.strictEqual(store.get("a"), missing);
  store.change("a", observed.text);
  assert.deepEqual(store.get("a")?.file, beforeConflict);
  assert.equal(store.get("a")?.error, "Missing file");

  const returned = file("a", "replacement");
  disk.set("a", returned);
  await store.refresh("a");
  assert.equal(store.get("a")?.error, null);
  assert.equal(store.get("a")?.text, observed.text);
  assert.deepEqual(store.get("a")?.disk, returned);
  store.resolve("a", false);
  assert.equal(store.get("a")?.text, returned.text);
});

test("reappearance of the same revision does not create another disk notice", async () => {
  const { store, disk } = fixture();
  store.open("a", true);
  await tick();
  const observed = file("a", "disk edit");
  disk.set("a", observed);
  await store.refresh("a");
  store.acknowledgeExternal("a");
  const acknowledged = store.get("a")!;
  disk.delete("a");
  await store.refresh("a");
  assert.deepEqual(store.get("a"), { ...acknowledged, error: "Missing file" });
  disk.set("a", observed);
  await store.refresh("a");
  assert.deepEqual(store.get("a"), acknowledged);
});

test("a stale load cannot overwrite a closed and reopened preview", async () => {
  const first = defer<CodebaseFile>();
  const second = defer<CodebaseFile>();
  let called = 0;
  const store = new BufferStore({
    read: () => (++called === 1 ? first.promise : second.promise),
    save: async () => ({ ok: true, revision: "unused" }),
  });
  store.open("a", false);
  store.close("a");
  store.open("a", false);
  second.resolve(file("a", "new"));
  await tick();
  first.resolve(file("a", "old"));
  await tick();
  assert.equal(store.get("a")?.text, "new");
});
