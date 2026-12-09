import assert from "node:assert/strict";
import { test } from "node:test";
import {
  call,
  launchBrowser,
  openTask,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

test("task and agent deadline pickers stage, set, reopen and clear UTC targets without waking agents", async () => {
  const { faux, readings } = scriptedProvider({ Mira: [call("work_on", { task: 1 }), say("waiting")] });
  const host = await startHost(tempDir("deadline-state-"), tempDir("deadline-work-"), faux);
  const original = "2000-02-29T09:07:42.123Z";
  await host.call(null, "create_task", { title: "Deadline work" });
  await host.call(null, "set_deadline", { name: "Mira", deadline: original });
  await send(host, "Mira", "go");
  await settled(host);
  const count = readings.Mira!.length;
  const taskDeadline = () => host.state().tasks[0]!.deadline;
  const agentDeadline = () => host.state().trajectories.find((t) => t.name === "Mira")!.deadline;
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    // A non-UTC viewer near midnight at year-end exercises calendar and preset date rollovers.
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: "America/Los_Angeles" });
    const now = new Date("2026-12-31T23:50:17.123Z");
    await page.clock.setFixedTime(now);
    await page.goto(server.launch());
    const picker = page.locator(".deadline-picker:popover-open");
    const button = (name: string) => picker.getByRole("button", { name, exact: true });
    const hour = picker.getByRole("combobox", { name: "Hour (UTC)" });
    const minute = picker.getByRole("combobox", { name: "Minute (UTC)" });
    const preview = (iso: string) => picker.locator(".deadline-preview", { hasText: iso }).waitFor();
    const trigger = (iso: string | null) =>
      page.getByRole("button", {
        name: iso === null ? "Set deadline" : new RegExp(`^${iso.replaceAll(".", "\\.")} `),
        exact: iso === null,
      });
    async function open(iso: string | null) {
      await trigger(iso).click();
      await picker.waitFor();
    }
    async function save(iso: string | null, read: () => string | null) {
      await button(iso === null ? "Clear deadline" : "Set deadline").click();
      await picker.waitFor({ state: "hidden" });
      await trigger(iso).waitFor();
      await until(() => read() === iso, `host deadline ${iso}`);
    }
    async function selection(iso: string) {
      await preview(iso);
      assert.equal(await button(iso.slice(0, 10)).getAttribute("aria-pressed"), "true");
      assert.equal(Number(await hour.inputValue()), Number(iso.slice(11, 13)));
      assert.equal(Number(await minute.inputValue()), Number(iso.slice(14, 16)));
    }

    await openTask(page, "Deadline work");
    await open(null);
    assert.equal(await button("Clear deadline").count(), 0);
    let selected = "";
    for (const [label, minutes] of [
      ["+15m", 15],
      ["+1h", 60],
      ["+4h", 240],
      ["Tomorrow", 1440],
    ] as const) {
      await button(label).click();
      selected = new Date(now.getTime() + minutes * 60_000).toISOString();
      await selection(selected);
      assert.equal(taskDeadline(), null, "preset changes are staged, not immediately saved");
    }
    await save(selected, taskDeadline);
    assert.equal(agentDeadline(), original);
    await open(selected);
    await selection(selected);
    await button("Next month").click();
    await button("2027-02-28").waitFor();
    await button("Previous month").click();
    await button("2027-01-20").click();
    await hour.selectOption("18");
    await minute.selectOption("42");
    const custom = "2027-01-20T18:42:00.000Z";
    await selection(custom);
    // Dismissing the form leaves the saved target intact; re-opening discards the draft.
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    assert.equal(taskDeadline(), selected);
    await open(selected);
    await selection(selected);
    await button("2027-01-20").click();
    await hour.selectOption("18");
    await minute.selectOption("42");
    await save(custom, taskDeadline);
    await open(custom);
    await selection(custom);
    await save(null, taskDeadline);
    await open(null);
    assert.equal(await button("Clear deadline").count(), 0);
    await button("2027-01-01").waitFor();
    assert.equal(await button("2027-01-20").getAttribute("aria-pressed"), "false");
    await page.keyboard.press("Escape");

    await page.goto(new URL("/agent/Mira", server.url).href);
    await open(original);
    await selection(original);
    // Saving without editing must not truncate existing seconds or milliseconds.
    await save(original, agentDeadline);
    await open(original);
    await button("+15m").click();
    const quick = new Date(now.getTime() + 15 * 60_000).toISOString();
    await selection(quick);
    await save(quick, agentDeadline);
    await open(quick);
    await selection(quick);
    await save(null, agentDeadline);
    await open(null);
    assert.equal(await button("Clear deadline").count(), 0);
    await page.keyboard.press("Escape");

    assert.equal(taskDeadline(), null);
    assert.equal(agentDeadline(), null);
    assert.equal(host.state().trajectories[0]!.state, "idle");
    assert.equal(readings.Mira!.length, count);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
