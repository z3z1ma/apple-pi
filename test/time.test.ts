import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeDeadline, deadlineText } from "../src/time.ts";
import {
  call,
  say,
  scriptedProvider,
  send,
  settled,
  startHost,
  tempDir,
  rows,
  serve,
  launchBrowser,
  openTask,
} from "./harness.ts";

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

test("task and trajectory deadline forms show, edit and clear targets without waking", async () => {
  const state = tempDir("time-browser-");
  const { faux, readings } = scriptedProvider({ Mira: [call("work_on", { task: 1 }), say("waiting")] });
  const host = await startHost(state, tempDir("time-browser-work-"), faux);
  const past = "2000-01-01T00:00:00.000Z";
  const future = "2099-01-01T00:00:00.000Z";
  await host.call(null, "create_task", { title: "Deadline work", deadline: past });
  await host.call(null, "set_deadline", { name: "Mira", deadline: past });
  await send(host, "Mira", "go");
  await settled(host);
  const count = readings.Mira!.length;
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    async function change(from: string | RegExp, to: string) {
      await page.getByRole("button", { name: from }).click();
      const form = page.locator("div.model-form:popover-open form");
      await form.locator('input[name="deadline"]').fill(to);
      await form.getByRole("button", { name: "Set", exact: true }).click();
      await form.waitFor({ state: "hidden" });
    }
    await openTask(page, "Deadline work");
    await change(/^2000-01-01.*overdue/, future);
    await page.getByRole("button", { name: /^2099-01-01.*remaining/ }).waitFor();
    assert.equal(host.state().tasks[0]!.deadline, future);
    await change(/^2099-01-01.*remaining/, "");
    await page.getByRole("button", { name: "Set deadline", exact: true }).waitFor();
    assert.equal(host.state().tasks[0]!.deadline, null);
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    await change(/^2000-01-01.*overdue/, future);
    await page.getByRole("button", { name: /^2099-01-01.*remaining/ }).waitFor();
    assert.equal(host.state().trajectories[0]!.deadline, future);
    await change(/^2099-01-01.*remaining/, "");
    await page.getByRole("button", { name: "Set deadline", exact: true }).waitFor();
    assert.equal(host.state().trajectories[0]!.deadline, null);
    assert.equal(host.state().trajectories[0]!.state, "idle");
    assert.equal(readings.Mira!.length, count);
    assert.equal(rows(state, "SELECT count(*) FROM deadline_events")[0]![0], 6);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
