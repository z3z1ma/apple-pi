import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { isSideThreadName } from "../src/core/trajectory-name.ts";
import { call, rows, say, scriptedProvider, send, settled, startHost, tempDir, until } from "./harness.ts";

function toolNames(messages: NonNullable<ReturnType<typeof scriptedProvider>["requests"][string]>[number]) {
  return [
    ...new Set(
      messages.flatMap((message) =>
        message.role === "system" ? (message.toolsAdded ?? []).map((tool) => tool.name) : [],
      ),
    ),
  ].sort();
}

test("Side-Thread is a normal fork at an exact committed cut with full identical runtime and ordinary evidence refs", async () => {
  const state = tempDir("side-fork-state-");
  const cwd = tempDir("side-fork-work-");
  writeFileSync(join(cwd, "fact.txt"), "LIVE-FILE-FACT\n");
  const { faux, requests } = scriptedProvider({
    Mira: [say("Source first answer"), say("Source later answer")],
    "Side-*": [call("bash", { command: "cat fact.txt" }), say("Checked the current file.")],
    Normal: [say("Ordinary fork answer")],
  });
  const host = await startHost(state, cwd, faux);
  await send(host, "Mira", "COMMITTED-CUT-QUESTION");
  await settled(host);
  const source = host.store.trajectory("Mira")!;
  const cut = host.entries(source.id).at(-1)!;
  await send(host, "Mira", "LATER-QUESTION-NOT-AT-CUT");
  await settled(host);
  const before = host.entries(source.id);
  const ref = `file:${join(cwd, "fact.txt")}@sha256:retained`;
  await assert.rejects(
    host.call("Mira", "fork", { from: source.id, entry: cut.entry.id, message: "Not human", sideThread: true }),
    /Only the human/,
  );
  await assert.rejects(
    host.call(null, "fork", { from: source.id, entry: "missing", message: "Bad cut", sideThread: true }),
    /has no entry/,
  );
  await assert.rejects(
    host.call(null, "spawn", { name: "Side-00000000-0000-0000-0000-000000000000", message: "Reserved" }),
    /reserved/,
  );
  const side = (await host.call(null, "fork", {
    from: source.id,
    entry: cut.entry.id,
    message: "Examine the file.",
    refs: [ref],
    sideThread: true,
  })) as unknown as { id: string; name: string; entry: string; ref: string };
  await host.call(null, "fork", { name: "Normal", from: "Mira", entry: cut.entry.id, message: "A normal question" });
  await settled(host);
  assert.ok(isSideThreadName(side.name));
  assert.equal(side.entry, cut.entry.id);
  assert.equal(side.ref, `trajectory:${side.id}`);
  assert.equal(host.store.trajectoryById(side.id)?.parent_id, source.id);
  assert.equal(host.store.trajectoryById(side.id)?.parent_seq, cut.seq);
  assert.equal(host.state().trajectories.find(({ id }) => id === side.id)?.sideThread, true);
  assert.equal(host.state().trajectories.find(({ name }) => name === "Normal")?.sideThread, undefined);
  const first = requests[side.name]![0]!;
  assert.match(JSON.stringify(first), /COMMITTED-CUT-QUESTION/);
  assert.doesNotMatch(JSON.stringify(first), /LATER-QUESTION-NOT-AT-CUT/);
  assert.match(JSON.stringify(first), /ordinary tools, but make no edits/);
  assert.match(JSON.stringify(first), /fact.txt@sha256:retained/);
  assert.deepEqual(toolNames(first), toolNames(requests.Normal![0]!));
  assert.ok(toolNames(first).includes("bash"));
  assert.ok(toolNames(first).includes("send"));
  assert.ok(toolNames(first).includes("fork"));
  assert.match(JSON.stringify(requests[side.name]![1]), /LIVE-FILE-FACT/);
  assert.deepEqual(rows(state, `SELECT trajectory_id FROM commands`), [[side.id]]);
  assert.deepEqual(host.entries(source.id), before);
  assert.equal(readFileSync(join(cwd, "fact.txt"), "utf8"), "LIVE-FILE-FACT\n");
  assert.equal(host.state().trajectories.find(({ id }) => id === side.id)?.last_text, "Checked the current file.");
  const ordinaryEntry = host.entries(side.id).at(-1)!;
  await host.stop();
  const reopened = await startHost(state, cwd, faux);
  assert.equal(reopened.state().trajectories.find(({ id }) => id === side.id)?.sideThread, true);
  assert.equal(reopened.entries(side.id).at(-1)?.entry.id, ordinaryEntry.entry.id);
});

test("latest and empty Side-Thread cuts use normal fork lifecycle and stop", async () => {
  const state = tempDir("side-lifecycle-");
  const { faux } = scriptedProvider({
    Mira: [say("Now recorded")],
    "Side-*": [say("First question"), call("bash", { command: "sleep 30" })],
  });
  const host = await startHost(state, tempDir("side-work-"), faux);
  const source = host.store.trajectory("Mira")!;
  const empty = (await host.call(null, "fork", {
    sideThread: true,
    from: source.id,
    message: "At empty cut",
  })) as unknown as {
    id: string;
    entry: string | null;
  };
  await settled(host);
  assert.equal(empty.entry, null);
  assert.equal(host.store.trajectoryById(empty.id)?.parent_seq, -1);
  await send(host, "Mira", "Latest");
  await settled(host);
  const latest = host.entries(source.id).at(-1)!;
  const side = (await host.call(null, "fork", {
    sideThread: true,
    from: source.id,
    message: "Validate",
  })) as unknown as {
    id: string;
    name: string;
    entry: string;
  };
  assert.equal(side.entry, latest.entry.id);
  await until(
    () => host.state().commands.some((command) => command.trajectory === side.name || command.trajectory === side.id),
    "ordinary side command",
  );
  await host.call(null, "stop", { names: [side.name] });
  assert.equal(host.store.trajectoryById(side.id)?.held, 1);
  assert.equal(host.store.trajectoryById(source.id)?.held, 0);
  assert.equal(host.state().bash.reserved, 0);
});

test("a previously released ephemeral-record schema remains readable on upgrade without running custom branches", async () => {
  const state = tempDir("side-fork-migrate-");
  const cwd = tempDir("side-work-");
  const { faux } = scriptedProvider({ Mira: [say("Retained source")] });
  const host = await startHost(state, cwd, faux);
  await send(host, "Mira", "Before upgrade");
  await settled(host);
  const id = host.store.trajectory("Mira")!.id;
  const entries = host.entries(id);
  await host.stop();
  const old = new DatabaseSync(join(state, "workspace.db"));
  old.exec(
    "CREATE TABLE ephemeral_branches(id INTEGER PRIMARY KEY,source_id TEXT,record TEXT); PRAGMA user_version=-1728100590;",
  );
  old.close();
  const reopened = await startHost(state, cwd, faux);
  assert.deepEqual(reopened.entries(id), entries);
  assert.ok(!reopened.operations.some((op) => op.name.startsWith("ephemeral_")));
  assert.ok(!reopened.controls.some((op) => op.name.startsWith("ephemeral_")));
});
