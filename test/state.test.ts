import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { scriptedProvider, startHost, tempDir } from "./harness.ts";

test("the launcher refuses a state directory written by another build and leaves it as it was; this build's state directory opens again after a stop", async () => {
  const foreignDir = tempDir("apple-pi-state-");
  const path = join(foreignDir, "workspace.db");
  const old = new DatabaseSync(path);
  old.exec("CREATE TABLE trajectories (id TEXT PRIMARY KEY, name TEXT NOT NULL); INSERT INTO trajectories VALUES ('t1', 'Mira');");
  old.close();
  const bytes = readFileSync(path);

  // PATH holds only node, so a launcher that got as far as opening a view could not open a browser.
  const launcher = spawnSync(process.execPath, [join(import.meta.dirname, "..", "src", "main.ts")], {
    cwd: tempDir("apple-pi-work-"),
    env: { PATH: dirname(process.execPath), APPLE_PI_STATE_DIR: foreignDir, FIREWORKS_API_KEY: "unused" },
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(launcher.status, 1);
  assert.equal(
    launcher.stderr.trim(),
    `${path} was written by a different build of Apple Pi. This build cannot open it. Move ${foreignDir} away, or start with APPLE_PI_STATE_DIR set to another directory.`,
  );
  assert.deepEqual(readFileSync(path), bytes);

  const stateDir = tempDir("apple-pi-state-");
  const { faux } = scriptedProvider({});
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  await host.stop();
  const restarted = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  assert.deepEqual(restarted.state().trajectories.map((t) => t.name), ["Mira"]);
  await restarted.stop();
});
