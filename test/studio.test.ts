import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  call,
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  until,
} from "./harness.ts";

test("Studio follows team replies and task dispositions; a follow-up is an unsent draft for the owner", async () => {
  const state = tempDir("studio-state-");
  const { faux } = scriptedProvider({
    Mira: [call("spawn", { name: "Kai", message: "Check the parser." }), say("Handed off.")],
    Kai: [
      call("send", { request: "human", message: "Accept a trailing comma?" }),
      say("One failing case: <img src=x>."),
    ],
  });
  const host = await startHost(state, tempDir("studio-work-"), faux);
  const web = await serve(host, 0, () => {});
  const dir = join(state, "trajectories", host.store.requireTrajectory("Mira").id, "instruments");
  mkdirSync(dir, { recursive: true });
  const view = join(dir, "studio.json");
  copyFileSync(join(import.meta.dirname, "../examples/studio/studio.json"), view);
  await until(() => host.state().views.some((v) => v.path === view), "Studio listed");
  const page = await (await launchBrowser()).newPage({ viewport: { width: 1400, height: 960 } });
  page.setDefaultTimeout(30000);
  await page.goto(web.launch());
  await page.locator(".hostbar").waitFor();
  await page.goto(new URL("/view/Mira/studio", web.url).href);
  const desk = page.locator(".authored .canvas");
  await desk.getByText("No recent runs.").waitFor();
  await send(host, "Mira", "Check the parser.");
  await settled(host);
  await desk.locator(".live-request", { hasText: "Accept a trailing comma?" }).waitFor();
  await desk.locator(".feed-item", { hasText: "One failing case: <img src=x>." }).click();
  const drawer = page.getByRole("dialog", { name: /Kai · run/ });
  await drawer.getByText("One failing case: <img src=x>.").waitFor();
  const messages = () => rows(state, "SELECT count(*) FROM messages");
  const before = messages();
  await drawer.getByRole("button", { name: "Draft a follow-up" }).click();
  const draft = page.locator(".composer textarea");
  assert.match(await draft.inputValue(), /^Review run \d+\./);
  assert.deepEqual(messages(), before);
  await page.locator(".composer .send", { hasText: "Send to Mira" }).waitFor();
  await drawer.locator(".view-drawer-close").click();
  await host.call(null, "task_create", { title: "Grammar" });
  await host.call(null, "task_status", { task: 1, status: "blocked", reason: "Awaiting fixture" });
  await desk.getByText("Awaiting fixture").waitFor();
  await host.call(null, "task_status", {
    task: 1,
    status: "closed",
    completion: "failure",
    result: { summary: "Missing newline" },
  });
  await desk.getByText("Awaiting fixture").waitFor({ state: "hidden" });
  await desk.getByText("Closed tasks").click();
  await desk.locator(".feed-item", { hasText: "Missing newline" }).waitFor();
  await host.call(null, "task_status", { task: 1, status: "ready" });
  await desk.getByText("No closed tasks.").waitFor();
  await host.call(null, "task_status", { task: 1, status: "blocked", reason: "Second review" });
  await desk.locator(".view-list li", { hasText: "Second review" }).locator('.ref[title="task:1"]').click();
  await page.waitForURL(/\/task\/1$/);
});
