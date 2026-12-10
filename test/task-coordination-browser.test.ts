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
    const coordination = page.locator(".task-coordination");
    await coordination.getByText('"working"', { exact: true }).waitFor();
    await coordination.getByText("file:report", { exact: true }).waitFor();
    await coordination.getByText("claimed by Mira", { exact: false }).waitFor();
    await host.call(null, "task_state", { task: 1, key: "phase", value: "review" });
    await coordination.getByText('"review"', { exact: true }).waitFor();
    await host.call(null, "claim", { resource: "file:report", release: true });
    await coordination.getByText("file:report", { exact: true }).waitFor({ state: "hidden" });
    await host.call(null, "task_state", { task: 1, key: "phase", remove: true });
    await coordination.waitFor({ state: "hidden" });
    assert.equal(requests.Mira!.length, 3);
  } finally {
    await browser.close();
  }
});
