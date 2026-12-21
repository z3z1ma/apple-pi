import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

test("launch sessions seed independent operations and browse the target host", async () => {
  const state = tempDir("bases-state-"),
    root = tempDir("bases-root-"),
    other = join(root, "second base");
  mkdirSync(other);
  writeFileSync(join(root, "AGENTS.md"), "parent rules");
  writeFileSync(join(other, "INVARIANTS.md"), "child rules");
  const { faux, requests } = scriptedProvider({
    Child: [
      call("bash", { command: "pwd -P > here; cd .." }),
      call("bash", { command: "pwd -P >> here" }),
      say("finished"),
    ],
    Parent: [say("done")],
  });
  const host = await startHost(state, root, faux);
  const server = await serve(host, 0, () => {});
  const first = await humanToken(server),
    second = await humanToken({ url: server.url, launch: () => server.launch(other) });
  const get = (path: string, project = false) =>
    fetch(`${server.url}api/directories?path=${encodeURIComponent(path)}${project ? "&project=1" : ""}`, {
      headers: { Authorization: `Bearer ${first}` },
    });
  assert.deepEqual(await (await get(root)).json(), { path: root, parent: join(root, ".."), directories: [other] });
  assert.equal((await get("../other")).status, 400);
  assert.equal((await get(other, true)).status, 200);
  assert.equal((await get(state, true)).status, 400);
  const spawn = (name: string, token: string) =>
    fetch(`${server.url}api/tools/spawn`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name, message: "start" }),
    });
  for (const response of await Promise.all([spawn("Child", second), spawn("Parent", first)]))
    assert.ok(response.ok, await response.text());
  await settled(host);
  assert.equal(host.store.requireTrajectory("Child").cwd, other);
  assert.equal(host.store.requireTrajectory("Parent").cwd, root);
  assert.equal(readFileSync(join(other, "here"), "utf8"), `${realpathSync(other)}\n`.repeat(2));
  assert.match(JSON.stringify(requests.Child![0]), /child rules/);
  assert.doesNotMatch(JSON.stringify(requests.Child![0]), /parent rules/);
  assert.match(JSON.stringify(requests.Parent![0]), /parent rules/);
  for (const cwd of ["  ", "\0", join(root, "AGENTS.md"), join(root, "gone")])
    await assert.rejects(host.call(null, "spawn", { name: "Invalid", message: "", cwd }));
  assert.equal(existsSync(join(root, "gone")), false);
});

test("a missing or replaced base preserves history and pending mail across restart until an explicit retry", async () => {
  const state = tempDir("bases-state-"),
    root = tempDir("bases-root-"),
    cwd = join(root, "work");
  mkdirSync(cwd);
  const { faux, requests } = scriptedProvider({
    Worker: [say("prior history"), call("bash", { command: "touch ran" }), say("resumed")],
  });
  let host = await startHost(state, root, faux);
  await host.call(null, "spawn", { name: "Worker", message: "begin", cwd });
  await settled(host);
  const history = host.entries("Worker");
  renameSync(cwd, join(root, "elsewhere"));
  assert.match((await send(host, "Worker", "kept mail")).text, /Base directory unavailable/);
  const info = () => host.state().trajectories.find((t) => t.name === "Worker")!;
  assert.equal(info().pending, 1);
  assert.equal(info().cwd, cwd);
  assert.match(info().directoryError!, /unavailable/);
  assert.deepEqual(host.entries("Worker"), history);
  assert.equal(existsSync(cwd), false);
  await assert.rejects(
    host.call(null, "fork", { from: "Worker", entry: history.at(-1)!.entry.id, name: "Fork", message: "" }),
    /unavailable/,
  );
  await assert.rejects(host.call(null, "retry_directory", { agent: "Worker" }), /not a directory/);
  await host.stop();
  const replacement = tempDir("bases-new-");
  symlinkSync(replacement, cwd);
  host = await startHost(state, root, faux);
  assert.match(info().directoryError!, /replaced/);
  assert.equal(info().pending, 1);
  assert.equal(requests.Worker!.length, 1);
  await assert.rejects(host.call("Mira", "retry_directory", { agent: "Worker" }), /Only the human/);
  await assert.rejects(host.call(null, "retry_directory", { agent: "Worker", id: "old" }), /agent has been replaced/);
  await assert.rejects(host.call("Worker", "spawn", { name: "Bad", message: "" }), /directory replaced/);
  await host.call(null, "retry_directory", { agent: "Worker", id: info().id });
  await settled(host);
  assert.equal(info().directoryError, undefined);
  assert.match(JSON.stringify(requests.Worker![1]), /kept mail/);
  assert.equal(existsSync(join(replacement, "ran")), true);
  assert.equal(existsSync(join(root, "ran")), false);
});

test("extensions and Stop all are host-wide; extension cwd remains its installation directory", async () => {
  const state = tempDir("bases-state-"),
    root = tempDir("bases-root-"),
    other = tempDir("bases-other-");
  const host = await startHost(state, root, scriptedProvider({}).faux);
  await serve(host, 0, () => {});
  await host.call(null, "spawn", { name: "Second", cwd: other, message: "" });
  const home = join(state, "trajectories", host.store.requireTrajectory("Second").id);
  for (const [folder, name, script] of [
    ["operations", "probe", "pwd -P"],
    ["services", "waiter", "exec sleep 60"],
  ] as const) {
    mkdirSync(join(home, folder), { recursive: true });
    writeFileSync(join(home, folder, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  }
  await until(
    () => host.state().extensions.some((e) => e.name === "waiter" && e.state === "running"),
    "service running",
  );
  assert.equal((await host.call("Mira", "probe", {})).text, realpathSync(home));
  await host.stopAll();
  assert.ok(host.state().trajectories.every((t) => t.held));
  assert.ok(!host.state().extensions.some((e) => e.state === "running"));
  await assert.rejects(host.call(null, "probe", {}));
});
