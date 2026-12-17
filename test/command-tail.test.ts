import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { inspection } from "../src/inspection-reports.ts";
import { openStore } from "../src/store.ts";
import { commandActivity } from "../src/ui/record-tail.ts";
import { tempDir } from "./harness.ts";

test("command activity revisits outstanding launches, late fork links and reusable view rows, not settled history", async (t) => {
  const dir = tempDir("command-tail-");
  const store = openStore(join(dir, "record.db"));
  const db = new DatabaseSync(store.path);
  t.after(() => {
    db.close();
    store.close();
  });
  store.claimHost({ id: "host", hostname: "local", pid: 1, state_dir: dir }, () => false);
  for (const name of ["Ada", "Bob"])
    store.addTrajectory(
      { id: name, name, started_by: null, cwd: dir },
      { base_seq: -1, messages: [], origin: "start", note: null },
    );
  const base = { trajectory_id: "Ada", host_id: "host", dir, command: "true" };
  const add = (call_id: string) =>
    store.addCommand({ ...base, call_id, background: false, steer_lines: false, load: 1, expect: "success" }).id;
  const first = add("first");
  const view = { ...base, call_id: "view:one", args: [] };
  const source = store.viewCommand(view).id;
  store.endCommand(source, "exited", 0, null);
  const settled = add("settled");
  store.endCommand(settled, "exited", 0, false);
  const published: ReturnType<typeof store.commands>[] = [];
  let ids: number[] = [];
  const reader = commandActivity(
    async (after, pending) => {
      const batch = inspection.commandTail(db, "Ada", after, pending);
      ids = batch.rows.map(({ id }) => id);
      return batch;
    },
    (rows) => published.push(rows),
  );
  async function check(expected: number[]) {
    await reader.refresh();
    assert.deepEqual(ids, expected);
    assert.deepEqual(published.at(-1), store.commands("Ada"));
  }
  await check([first, source, settled]);
  await check([first, source]);
  assert.equal(published.length, 1);
  store.endCommand(first, "exited", 1, true);
  store.viewCommand({ ...view, command: "false" });
  await check([first, source]);
  assert.equal(published[0]![2], published[1]![2]);
  db.prepare("UPDATE commands SET fork_entry_id = 'later' WHERE id = ?").run(first);
  await check([first, source]);
  store.viewCommand({ ...view, trajectory_id: "Bob" });
  await check([]);
  assert.deepEqual(inspection.commandTail(db, "Ada", settled, [source]).rows, []);
  store.viewCommand(view);
  await check([source, add("new")]);
});
