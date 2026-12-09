import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeDeadline, deadlineText } from "../src/time.ts";
import { call, say, scriptedProvider, send, settled, startHost, tempDir, rows } from "./harness.ts";

test("deadlines are explicit wall clock instants", () => {
  assert.equal(normalizeDeadline("2026-12-08T22:00:00+01:00"), "2026-12-08T21:00:00.000Z");
  assert.equal(normalizeDeadline(null), null);
  for (const bad of ["tomorrow", "2026-12-08T22:00:00", "2026-02-30T00:00:00Z", "2026-12-08T24:00:00Z"])
    assert.throws(() => normalizeDeadline(bad));
  assert.match(deadlineText("2026-12-08T21:00:00Z", Date.parse("2026-12-08T21:01:00Z")), /1m 0s overdue/);
});

test("deadlines and clocks reach readings but never gate work", async () => {
  const deadline = "2000-01-01T00:00:00.000Z";
  const state = tempDir("time-");
  const { faux, readings } = scriptedProvider({
    Mira: [call("work_on", { task: 1 }), call("start", { name: "Kid", message: "go", deadline }), say("done")],
    Kid: [say("finished")],
  });
  const host = await startHost(state, tempDir("time-work-"), faux);
  await assert.rejects(host.call(null, "create_task", { title: "bad", deadline: "tomorrow" }));
  await host.call(null, "create_task", { title: "work", deadline });
  await host.call(null, "set_deadline", { name: "Mira", deadline });
  assert.equal(host.state().trajectories[0]!.state, "idle", "deadline does not wake");
  await send(host, "Mira", "go");
  await settled(host);
  assert.match(
    readings.Mira![0]!,
    /UTC now \d{4}-\d\d-\d\dT.*current run \d+s elapsed.*advisory trajectory deadline .*overdue/,
  );
  assert.match(readings.Mira![1]!, /focused task 1:.*advisory task 1 deadline .*overdue/);
  assert.match(readings.Kid![0]!, /advisory trajectory deadline .*overdue/);
  assert.match(readings.Kid![0]!, /advisory ancestor Mira deadline .*overdue/);
  await assert.rejects(host.call("Kid", "set_deadline", { name: "Mira", deadline: null }));
  assert.equal(host.state().trajectories.find((t) => t.name === "Kid")?.deadline, deadline);
  assert.equal(host.state().tasks[0]!.deadline, deadline);
  await host.call(null, "set_deadline", { task: 1, deadline: null });
  assert.equal(host.state().tasks[0]!.deadline, null);
  assert.equal(rows(state, "SELECT count(*) FROM deadline_events")[0]![0], 4);
  assert.equal(
    rows(
      state,
      "SELECT count(*) FROM deadline_events WHERE changed_by IS NOT NULL AND source_entry_id IS NOT NULL",
    )[0]![0],
    1,
  );
});
