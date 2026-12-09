import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { agentViews, homeFiles, homeViews } from "../src/instruments/files.ts";
import { rows, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

test("extension scans retain metadata on an unresolved path, but remove absent and ineligible entries", () => {
  const dir = tempDir("extension-observation-");
  const services = join(dir, "services");
  mkdirSync(services);
  const service = join(services, "watch");
  const gone = join(services, "gone");
  const disabled = join(services, "disabled");
  for (const path of [service, gone, disabled]) writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 });
  const known = homeFiles(dir);
  assert.equal(known.length, 3);
  rmSync(service);
  symlinkSync(service, service); // ELOOP, even when running as root.
  rmSync(gone);
  chmodSync(disabled, 0o644);
  assert.deepEqual(
    homeFiles(dir, known),
    known.filter((file) => file.path === service),
  );
  assert.deepEqual(homeFiles(dir), [], "never invent metadata for unknown files");

  // A folder's contents cannot currently be enumerated. Other folders are still scanned.
  renameSync(services, join(dir, "saved-services"));
  symlinkSync(services, services);
  mkdirSync(join(dir, "instruments"));
  writeFileSync(join(dir, "instruments", "board.json"), "{}");
  const refreshed = homeFiles(dir, known);
  assert.deepEqual(
    refreshed.filter((file) => file.folder === "services"),
    known,
  );
  assert.equal(refreshed.filter((file) => file.folder === "instruments").length, 1);
  rmSync(services);
  writeFileSync(services, "not a directory");
  assert.deepEqual(
    homeFiles(dir, refreshed).map((file) => file.folder),
    ["instruments"],
  );
});

for (const kind of ["agent", "shared"] as const) {
  test(`${kind} watch retains last observed revision and recovers after an unresolved entry`, async () => {
    const root = tempDir("extension-watch-");
    const dir = kind === "agent" ? join(root, "agent") : root;
    mkdirSync(join(dir, "instruments"), { recursive: true });
    const path = join(dir, "instruments", "board.json");
    writeFileSync(path, "{}");
    let changes = 0;
    const changed = () => changes++;
    const found = kind === "agent" ? agentViews(root, changed) : homeViews(root, changed);
    try {
      const known = found.all();
      assert.equal(known.length, 1);
      // Ensure the recursive watcher has attached before changing the target.
      await until(() => {
        if (found.all()[0]?.revision !== known[0]!.revision) return true;
        writeFileSync(path, "{ } ");
        return false;
      }, "watch ready");
      const last = found.all();
      changes = 0;
      rmSync(path);
      symlinkSync(path, path);
      await until(() => changes > 0, "watch observed unresolved entry");
      assert.deepEqual(found.all(), last);
      rmSync(path);
      writeFileSync(path, "[]");
      await until(() => found.all()[0]?.revision !== last[0]!.revision && found.all().length, "recovery");
      rmSync(path);
      await until(() => found.all().length === 0, "removal");
    } finally {
      found.close();
    }
  });
}

test("task service survives an unresolved file observation and stops upon confirmed removal", async () => {
  const state = tempDir("extension-state-");
  const work = tempDir("extension-work-");
  const dir = join(work, "task");
  mkdirSync(dir);
  const host = await startHost(state, work, scriptedProvider({}).faux);
  const server = await serve(host, 0, () => {});
  try {
    await host.call(null, "create_task", { title: "Task", path: dir });
    mkdirSync(join(dir, "services"));
    const path = join(dir, "services", "watch");
    writeFileSync(path, "#!/bin/sh\ntouch started\nwhile :; do sleep 1; done\n", { mode: 0o755 });
    const service = () => rows(state, "SELECT id, revision, state FROM extension_files WHERE kind = 'service'");
    await until(() => service()[0]?.[2] === "running", "task service running");
    await until(() => existsSync(join(dir, "started")), "script opened by shell");
    const known = service();
    rmSync(path);
    symlinkSync(path, path);
    // A new view in the same directory forces a full task rescan with the unresolved service.
    mkdirSync(join(dir, "instruments"));
    writeFileSync(join(dir, "instruments", "board.json"), "{}");
    await until(() => rows(state, "SELECT id FROM extension_files WHERE kind = 'view'").length, "task rescan");
    assert.deepEqual(service(), known);
    rmSync(path);
    await until(() => service().length === 0, "confirmed removal");
    await until(() => !host.state().commands.some((command) => command.state === "running"), "service stopped");
  } finally {
    await host.stop();
    await server.close();
  }
});
