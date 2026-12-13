import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { restoreCheckpoint } from "../src/checkpoint.ts";
import { call, rows, say, scriptedProvider, settled, startHost, tempDir } from "./harness.ts";

test("opt-in task namespaces select spawn and fork working directories without changing artifact paths", async () => {
  const state = tempDir("apple-pi-state-");
  const repo = tempDir("apple-pi-work-");
  const artifact = join(repo, "artifact");
  const custom = join(repo, "custom");
  mkdirSync(custom);
  const { faux } = scriptedProvider({
    Source: [call("bash", { command: "echo namespace > evidence.txt" }), say("Ready.")],
  });
  const host = await startHost(state, repo, faux);
  const cwd = (name: string) => rows(state, `SELECT cwd FROM trajectories WHERE name='${name}'`)[0]?.[0];
  try {
    await host.call(null, "task_create", { title: "Default", path: artifact });
    await host.call(null, "task_create", { title: "Custom", workspace: "custom" });
    await host.call(null, "task_create", { title: "Missing", workspace: "missing" });
    await host.call(null, "task_create", { title: "Collision" });
    assert.equal(existsSync(join(artifact, "workspace")), false);
    await host.call(null, "spawn", { task: 1, name: "Plain", message: "" });
    assert.equal(cwd("Plain"), repo);
    await host.call(null, "spawn", { task: 1, namespace: true, name: "Source", message: "Go." });
    await settled(host);
    assert.equal(cwd("Source"), join(artifact, "workspace"));
    assert.ok(existsSync(join(artifact, "task.md")));
    assert.equal(readFileSync(join(artifact, "workspace", "evidence.txt"), "utf8"), "namespace\n");
    const cut = rows(
      state,
      "SELECT e.id FROM entries e JOIN trajectories t ON t.id=e.trajectory_id WHERE t.name='Source' AND role='assistant' ORDER BY seq DESC LIMIT 1",
    )[0]![0];
    await host.call(null, "fork", {
      task: 2,
      namespace: true,
      name: "Custom",
      from: "Source",
      entry: cut,
      message: "",
    });
    assert.equal(cwd("Custom"), custom);
    await assert.rejects(
      host.call(null, "spawn", { namespace: true, name: "MissingTask", message: "" }),
      /explicit task/,
    );
    await assert.rejects(
      host.call(null, "spawn", { task: 1, namespace: true, cwd: repo, name: "Conflict", message: "" }),
      /cannot be combined/,
    );
    await assert.rejects(host.call(null, "spawn", { task: 3, namespace: true, name: "MissingDir", message: "" }));
    assert.equal(existsSync(join(repo, "missing")), false);
    writeFileSync(join(state, "tasks", "4", "workspace"), "not a directory");
    await assert.rejects(host.call(null, "spawn", { task: 4, namespace: true, name: "Collision", message: "" }));
    assert.equal(cwd("MissingTask"), undefined);
    assert.equal(cwd("Conflict"), undefined);
    assert.equal(cwd("MissingDir"), undefined);
    assert.equal(cwd("Collision"), undefined);
    assert.deepEqual(rows(state, "SELECT task_id, path FROM task_workspaces ORDER BY task_id"), [
      [2, custom],
      [3, join(repo, "missing")],
    ]);
  } finally {
    await host.stop();
  }
});

test("checkpoint relocates default execution workspaces for existing agents and new launches, not explicit configured references", async () => {
  const state = tempDir("apple-pi-state-");
  const repo = tempDir("apple-pi-work-");
  const custom = join(repo, "custom");
  mkdirSync(custom);
  const checkpoint = join(tempDir("apple-pi-checkpoint-"), "cut");
  const host = await startHost(state, repo, scriptedProvider({}).faux);
  try {
    await host.call(null, "task_create", { title: "Default" });
    await host.call(null, "task_create", { title: "Explicit", workspace: custom });
    await host.call(null, "spawn", { task: 1, namespace: true, name: "Before", message: "" });
    writeFileSync(join(state, "tasks", "1", "workspace", "note.txt"), "copied");
    await host.checkpoint(checkpoint);
  } finally {
    await host.stop();
  }
  rmSync(custom, { recursive: true });
  const dest = tempDir("apple-pi-restored-");
  const destRepo = tempDir("apple-pi-work-");
  restoreCheckpoint(checkpoint, dest, destRepo);
  const restored = await startHost(dest, destRepo, scriptedProvider({}).faux);
  const cwd = (name: string) => rows(dest, `SELECT cwd FROM trajectories WHERE name='${name}'`)[0]?.[0];
  try {
    const workspace = join(dest, "tasks", "1", "workspace");
    assert.equal(cwd("Before"), workspace);
    assert.equal(readFileSync(join(workspace, "note.txt"), "utf8"), "copied");
    await restored.call(null, "spawn", { task: 1, namespace: true, name: "After", message: "" });
    assert.equal(cwd("After"), workspace);
    await assert.rejects(restored.call(null, "spawn", { task: 2, namespace: true, name: "Explicit", message: "" }));
    assert.equal(existsSync(custom), false);
  } finally {
    await restored.stop();
  }
});
