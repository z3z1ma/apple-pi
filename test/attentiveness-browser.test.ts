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

test("idle wake presets and ready-task quiescence are visible live", async () => {
  const { faux, readings } = scriptedProvider({ Mira: [call("task_join", { task: 1 }), say("waiting")] });
  const host = await startHost(tempDir("attention-state-"), tempDir("attention-work-"), faux);
  await host.call(null, "task_create", { title: "Quiet work" });
  await send(host, "Mira", "go");
  await settled(host);
  const count = readings.Mira!.length;
  const interval = () => host.state().trajectories.find((t) => t.name === "Mira")!.idle_wake_ms;
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.launch());
    await openTask(page, "Quiet work");
    await page.goto(new URL("/agent/Mira", server.url).href);
    const control = page.getByLabel("Idle wake interval");
    await control.waitFor();
    assert.equal(await control.inputValue(), "");
    for (const [label, ms] of [
      ["5m", 300000],
      ["15m", 900000],
      ["1h", 3600000],
      ["Off", null],
    ] as const) {
      await control.selectOption({ label });
      await until(() => interval() === ms, `idle wake interval ${label}`);
      await page.waitForFunction(
        (value) => (document.querySelector('[aria-label="Idle wake interval"]') as HTMLSelectElement).value === value,
        ms === null ? "" : String(ms),
      );
    }
    await control.selectOption({ label: "5m" });
    const estimate = page.locator(".idle-wake-estimate");
    await estimate.waitFor();
    assert.match(await estimate.innerText(), /in ~\d+m/);
    assert.match((await estimate.getAttribute("title"))!, /Earliest idle wake:/);
    await control.selectOption({ label: "Off" });
    await estimate.waitFor({ state: "hidden" });
    assert.equal(readings.Mira!.length, count, "changing the setting does not wake an idle trajectory immediately");

    await openTask(page, "Quiet work");
    const header = page.locator(".task-bar");
    const quiescence = header.getByText("Quiescent since", { exact: true });
    await header.getByRole("combobox", { name: "State", exact: true }).selectOption("ready");
    await quiescence.waitFor();
    assert.match((await quiescence.locator("..").getAttribute("title"))!, /Earliest eligible reminder:/);
    assert.ok(host.state().tasks[0]!.quiescent_since);
    // Project a previously recorded wake; do not wait ten minutes or initiate a model run.
    const at = new Date().toISOString();
    host.store.recordQuiescenceWake(1, host.store.trajectory("Mira")!.id, at);
    await host.call(null, "task_rename", { task: 1, title: "Quiet work renamed" });
    await header.getByText("Last quiescence wake", { exact: true }).waitFor();
    await header.locator(`time[datetime="${at}"]`).waitFor();
    await page.evaluate(() => (history.pushState(null, "", "/tasks"), dispatchEvent(new Event("route"))));
    await page.locator(".task-line .quiescent-tag").waitFor();
    await openTask(page, "Quiet work");
    await header.getByRole("combobox", { name: "State", exact: true }).selectOption("draft");
    await quiescence.waitFor({ state: "hidden" });
    assert.equal(host.state().tasks[0]!.quiescent_since, null);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
