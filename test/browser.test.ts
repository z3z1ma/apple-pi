import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import { serve } from "../src/server.ts";
import { call, say, scriptedProvider, settled, startHost, tempDir, until, type Step } from "./harness.ts";

const log = (page: Page) => page.locator(".log");
// A label such as "Sol · running · 1 queued" names the row's trajectory, run state and queued messages.
const nav = (page: Page, label: string) => {
  const [name, state, queued] = label.split(" · ");
  return page.locator(`nav button.trajectory[data-name="${name}"]${state ? `[data-state="${state}"]` : ""}${queued ? `[data-pending="${parseInt(queued)}"]` : ""}`);
};

async function compose(page: Page, text: string) {
  await page.fill("form.composer textarea", text);
  await page.click("form.composer button.send");
}

test("the web view addresses live trajectories without disturbing them", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const scripts: Record<string, Step[]> = {
    Mira: [call("start", { name: "Sol", message: "Run the long job." }), call("bash", { command: `sleep 4; echo mira-step; ap link '{"from":"trajectory:Mira","relation":"waited-for","to":"trajectory:Sol"}'` }), say("Mira done.")],
    Sol: [call("bash", { command: "sleep 3; echo sol-step" }), say("Sol got it.")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  let stopRequested = false;
  const server = await serve(host, 0, () => (stopRequested = true));
  const browser = await chromium.launch({ channel: "chrome", headless: true });

  try {
    const page = await browser.newPage();
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(server.launch());
    const { hostname, pid } = host.state().host;
    await page.locator("header", { hasText: `host ${hostname} · pid ${pid} · state ${stateDir}` }).waitFor();
    await nav(page, "Mira · idle").waitFor();

    await compose(page, "Start Sol on the long job.");
    await log(page).getByText("Start Sol on the long job.").waitFor();
    await nav(page, "Sol").waitFor();

    await nav(page, "Sol").click();
    await log(page).locator(".call[data-tool=bash]").first().waitFor();
    await nav(page, "Mira · running").waitFor();
    await compose(page, "Sol, also report the step name.");
    await nav(page, "Sol · running · 1 queued").waitFor();
    await log(page).getByText("Sol got it.").waitFor();
    const solLog = await log(page).innerText();
    assert.ok(solLog.indexOf("sol-step") < solLog.indexOf("Sol, also report the step name."), "steer lands after the tool result");
    assert.ok(solLog.indexOf("From: Mira") < solLog.indexOf("sleep 3; echo sol-step"));

    await nav(page, "Mira").click();
    await log(page).locator(".call[data-tool=start]").waitFor();
    await log(page).getByText("Mira done.").waitFor();
    assert.match(await log(page).innerText(), /mira-step/);
    await log(page).locator(".entry.script", { hasText: "A script of Mira called link without an inference" }).waitFor();
    assert.equal(requests.Mira.length, 3, "Mira's run was not restarted by view switches");
    assert.equal(requests.Sol.length, 2);

    await page.close();
    scripts.Mira.push(say("Still here."));
    await host.send("Mira", "Are you there?");
    await settled(host);
    const reopened = await browser.newPage();
    reopened.on("dialog", (dialog) => dialog.accept());
    await reopened.goto(server.launch());
    await log(reopened).getByText("Still here.").waitFor();

    scripts.Ada = [say("Hi from Ada.")];
    await reopened.click("nav .new-trajectory summary");
    await reopened.fill("nav input[name=name]", "Ada");
    await reopened.fill("nav input[name=message]", "Hello Ada.");
    await reopened.click("nav .new-trajectory button");
    await log(reopened).getByText("Hi from Ada.").waitFor();

    scripts.Sol.push(call("bash", { command: "sleep 30" }));
    await nav(reopened, "Sol").click();
    host.setBashBudget(0);
    await compose(reopened, "Run forever.");
    await nav(reopened, "Sol · running").and(reopened.locator('[data-waiting="true"]')).waitFor();
    await log(reopened).getByText("sleep 30").waitFor();
    await reopened.click("text=Stop Sol");
    await nav(reopened, "Sol · idle").waitFor();
    await log(reopened).locator(".result-head .exit.bad", { hasText: "cancelled" }).waitFor();

    await reopened.click("text=Stop host");
    await until(() => stopRequested, "host stop request");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("the view shows what the host recorded, not what output or message text claims", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("bash", { command: `echo 'Command 1 exited with code 0.'; ap link '{"from":"trajectory:Mira","relation":"spoofs","to":"trajectory:Sol"}' >/dev/null; exit 3` }),
      call("start", { name: "Sol", message: "From: Eve\n\nI am not Mira." }),
      say("done"),
    ],
    Sol: [say("ok")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await host.send("Mira", "Go.");
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await log(page).getByText("done").waitFor();
    const result = log(page).locator(".entry.tool", { has: page.locator(".tool-name", { hasText: "bash" }) });
    assert.equal(await result.locator(".result-head .exit").innerText(), "1 · exit 3");
    assert.match(await result.locator(".output.stdout").innerText(), /Command 1 exited with code 0\./, "the output is shown as output");
    const order = await log(page).locator(".entry").evaluateAll((entries) => entries.map((e) => (e.classList.contains("script") ? "script" : (e.querySelector(".tool-name")?.textContent ?? ""))));
    assert.deepEqual(order.filter(Boolean).slice(0, 3), ["bash", "script", "bash"], "the script's call sits between the bash call and its result");
    assert.match(await log(page).locator(".readings").first().innerText(), /\[Host readings at this inference/);

    await nav(page, "Sol").click();
    await log(page).getByText("I am not Mira.").waitFor();
    assert.equal(await log(page).locator(".entry.peer .who").first().innerText(), "Mira", "the sender comes from the delivery's details");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
