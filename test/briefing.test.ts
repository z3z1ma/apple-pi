import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { briefingBytes, readBriefing } from "../src/briefing.ts";
import { scriptedProvider, startHost, tempDir, until } from "./harness.ts";

test("briefings accept bounded UTF-8 Markdown, never symlinks, pipes or invalid revisions", () => {
  const root = tempDir("apple-pi-briefings-");
  const dir = join(root, "a");
  const path = join(dir, "briefing.md");
  const read = () => readBriefing(root, "a");
  mkdirSync(dir);
  assert.equal(read(), undefined);
  const text = "π".repeat(briefingBytes / 2);
  writeFileSync(path, text);
  assert.deepEqual(read(), { text, updatedAt: statSync(path).mtime.toISOString() });
  symlinkSync(dir, join(root, "b"));
  assert.equal(readBriefing(root, "b"), undefined);
  for (const invalid of [text + "!", "\n ", "NUL\0", Buffer.from([0xff])]) {
    writeFileSync(path, invalid);
    assert.equal(read(), undefined);
  }
  const other = join(root, "other.md");
  writeFileSync(other, "not a briefing");
  rmSync(path);
  symlinkSync(other, path);
  assert.equal(read(), undefined);
  rmSync(path);
  execFileSync("mkfifo", [path]);
  assert.equal(read(), undefined);
});

test("an idle trajectory publishes edits, replacements and removals, including edits while stopped", async () => {
  const state = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const { faux } = scriptedProvider({});
  const host = await startHost(state, work, faux);
  await host.call(null, "spawn", { name: "Sol", message: "" });
  const original = host.state().trajectories;
  const a = original.find((t) => t.name === "Mira")!;
  const b = original.find((t) => t.name === "Sol")!;
  const path = join(host.agentsRoot, a.id, "briefing.md");
  let latest = original;
  const off = host.subscribe((event) => {
    if (event.type === "state") latest = event.state.trajectories;
  });
  const row = () => latest.find((t) => t.id === a.id)!;
  writeFileSync(path, "# First\n");
  await until(() => row().briefing?.text === "# First\n", "first briefing event");
  const first = row();
  assert.equal(a.briefing, undefined);
  assert.equal(host.state().trajectories, latest);
  assert.equal(
    latest.find((t) => t.id === b.id),
    b,
  );
  writeFileSync(path, "Changed");
  await until(() => row().briefing?.text === "Changed", "in-place edit");
  assert.equal(first.briefing?.text, "# First\n");
  writeFileSync(`${path}.new`, "Replaced");
  renameSync(`${path}.new`, path);
  await until(() => row().briefing?.text === "Replaced", "atomic replacement");
  rmSync(path);
  await until(() => !row().briefing, "deletion");
  assert.equal(row().state, "idle");
  off();
  await host.stop();
  writeFileSync(path, "While stopped");
  const restarted = await startHost(state, work, faux);
  assert.equal(restarted.state().trajectories.find((t) => t.id === a.id)?.briefing?.text, "While stopped");
});
