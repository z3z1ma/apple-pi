import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { hostRoster } from "../src/host-roster.ts";
import { reference } from "../src/references.ts";
import { openStore } from "../src/store.ts";

function fixture(t: TestContext) {
  const store = openStore(":memory:");
  t.after(() => store.close());
  for (const id of ["a", "b"])
    store.addTrajectory(
      { id, name: id, cwd: "/", started_by: id === "a" ? null : "a" },
      { base_seq: -1, messages: [], origin: "start", note: null },
    );
  const errors = new Map<string, string>();
  const flight = new Set<string>();
  const read = hostRoster(store, new Date().toISOString(), flight, errors);
  const row = () => read([]).trajectories.find((r) => r.id === "b")!;
  const arm = (events: unknown[]) =>
    store.armSelect({
      trajectory_id: "b",
      mode: "any",
      events: JSON.stringify(events),
      deadline_ms: null,
      armed_at: new Date().toISOString(),
    });
  return { store, errors, flight, read, row, arm };
}

test("host roster reuses unchanged rows without mutating published snapshots; marks and local inputs stay fresh", (t) => {
  const { store, errors, flight, read, row } = fixture(t);
  const mark = (relation: string, author_id: string | null = null) =>
    store.addLink({
      from: reference("human", (name) => store.requireTrajectory(name)),
      relation,
      to: reference("trajectory:b", (name) => store.requireTrajectory(name)),
      note: null,
      author_id,
      source_entry_id: null,
      script_call_id: null,
    });
  const initial = read([]);
  assert.equal(read([]).trajectories, initial.trajectories);
  mark("pinned");
  const pinned = read([]);
  assert.equal(pinned.names, initial.names);
  assert.equal(pinned.trajectories[0], initial.trajectories[0]);
  assert.equal(initial.trajectories[1]?.pinned, null);
  assert.equal(row().pinned, true);
  mark("unpinned", "b");
  assert.equal(row().pinned, true);
  mark("unpinned");
  mark("detached");
  assert.equal(row().pinned, false);
  assert.equal(row().started_by, null);
  errors.set("b", "offline");
  assert.equal(row().directoryError, "offline");
  errors.clear();
  assert.equal(row().directoryError, undefined);
  store.setBudget("a", { usd: 2 });
  assert.equal(row().budgets[0]?.in_flight, 0);
  flight.add("a");
  assert.equal(row().budgets[0]?.in_flight, 1);
  store.setBudget("a", {});
  assert.deepEqual(row().budgets, []);
});

test("cached waits resolve live lock and command owners and invalidate on rearm, retirement and cancellation", (t) => {
  const { store, read, row, arm } = fixture(t);
  arm([{ any: [{ lock_release: "shared" }, { command_exit: 1 }] }]);
  assert.deepEqual(row().select_wait?.agents, []);
  store.acquireClaim("shared", null, { actor: "a", entryId: null, callId: null });
  assert.deepEqual(row().select_wait?.agents, ["a"]);
  store.releaseClaim("shared", "a");
  assert.deepEqual(row().select_wait?.agents, []);
  const active = read([
    {
      id: 1,
      trajectory: "a",
      command: "test",
      background: 1,
      steer_lines: 0,
      load: 1,
      state: "running",
      pgid: 1,
      queued_at: "",
      started_at: null,
    },
  ]);
  assert.deepEqual(active.trajectories[1]?.select_wait?.agents, ["a"]);
  assert.deepEqual(row().select_wait?.agents, []);
  arm([{ message: { from: "a" } }]);
  const waiting = row();
  assert.deepEqual(waiting.select_wait?.agents, ["a"]);
  store.setTrajectoryState("a", "running");
  assert.equal(row(), waiting);
  store.retire(["a"]);
  assert.deepEqual(row().select_wait?.agents, []);
  store.cancelSelect("b");
  assert.equal(row().select_wait, null);
});
