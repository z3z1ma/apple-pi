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
} from "./harness.ts";

test("the task page displays live state and claims without waking the owner", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [
      call("task_state", { task: 1, key: "phase", value: "working", expected: null }),
      call("claim", { task: 1, resource: "file:report" }),
      say("Claimed."),
    ],
  });
  const host = await startHost(tempDir("task-state-"), tempDir("task-work-"), faux);
  await host.call(null, "create_task", { title: "Coordinate work" });
  await send(host, "Mira", "Start work.");
  await settled(host);
  assert.equal(requests.Mira!.length, 3);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await openTask(page, "Coordinate work");
    assert.equal(await page.locator(".task-coordination").count(), 0);
    await page.getByRole("tab", { name: "Coordination" }).click();
    await page.waitForURL(/part=coordination/);
    const coordination = page.locator(".task-coordination");
    await coordination.getByText('"working"', { exact: true }).waitFor();
    await coordination.getByText("file:report", { exact: true }).waitFor();
    await coordination.getByText("claimed by Mira", { exact: false }).waitFor();
    await host.call(null, "task_state", { task: 1, key: "phase", value: "review" });
    await coordination.getByText('"review"', { exact: true }).waitFor();
    await host.call(null, "claim", { resource: "file:report", release: true });
    await coordination.getByText("file:report", { exact: true }).waitFor({ state: "hidden" });
    await host.call(null, "task_state", { task: 1, key: "phase", remove: true });
    await coordination.getByText('"review"', { exact: true }).waitFor({ state: "hidden" });
    await coordination.getByText("Execution workspace:", { exact: false }).waitFor();
    await coordination.getByRole("button", { name: "Pause admission" }).click();
    await coordination.getByText("paused", { exact: true }).waitFor();
    await coordination.getByRole("button", { name: "Resume", exact: true }).click();
    await coordination.getByText("enabled", { exact: true }).waitFor();
    await coordination.getByRole("button", { name: "Set task budget" }).click();
    await page.getByLabel("Concurrent run cap").fill("2");
    await page.getByLabel("USD target").fill("1.5");
    await page.getByRole("button", { name: "Save task budget" }).click();
    await coordination.getByText("Own budget · task 1", { exact: true }).waitFor();
    assert.match(await coordination.innerText(), /0\/2 runs/);
    assert.match(await coordination.innerText(), /\$0\.0000\/\$1\.5000/);
    assert.equal(requests.Mira!.length, 3);
  } finally {
    await browser.close();
  }
});
