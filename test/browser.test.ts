import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Page } from "playwright-core";
import {
  call,
  opCall,
  launchBrowser,
  rows,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  type Step,
  tempDir,
  until,
} from "./harness.ts";

const log = (page: Page) => page.locator(".log");
// A label such as "Sol · running · 1 queued" names the row's trajectory, run state and queued messages.
const nav = (page: Page, label: string) => {
  const [name, state, queued] = label.split(" · ");
  return page.locator(
    `nav button.trajectory[data-name="${name}"]${state ? `[data-state="${state}"]` : ""}${queued ? `[data-pending="${parseInt(queued)}"]` : ""}`,
  );
};

async function compose(page: Page, text: string) {
  await page.fill("form.composer textarea", text);
  await page.click("form.composer button.send");
}

test("the web view addresses live trajectories without disturbing them", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("start", { name: "Sol", message: "Run the long job." }),
      call("bash", {
        command: `until [ -f mira-go ]; do sleep 0.05; done; echo mira-step; ${opCall("link")} '{"from":"trajectory:Mira","relation":"waited-for","to":"trajectory:Sol"}'`,
      }),
      say("Mira done."),
    ],
    Sol: [call("bash", { command: "until [ -f sol-go ]; do sleep 0.05; done; echo sol-step" }), say("Sol got it.")],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, work, faux);
  let stopRequested = false;
  const server = await serve(host, 0, () => (stopRequested = true));
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage();
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(server.launch());
    const { hostname, pid } = host.state().host;
    await page.locator(".hostbar", { hasText: hostname }).waitFor();
    await page.locator(".host-plate").click();
    await page.locator("#host-facts:popover-open", { hasText: String(pid) }).waitFor();
    await page.keyboard.press("Escape");
    await nav(page, "Mira · idle").click();

    await compose(page, "Start Sol on the long job.");
    await log(page).getByText("Start Sol on the long job.").waitFor();
    await nav(page, "Sol").waitFor();

    await nav(page, "Sol").click();
    // The exact order of the peer-started tool, steer, and tool result belongs to the full transcript.
    await page.getByRole("combobox", { name: "Record detail" }).selectOption("full");
    await log(page).locator(".tool-line[data-tool=bash]").first().waitFor();
    await nav(page, "Mira · running").waitFor();
    await compose(page, "Sol, also report the step name.");
    await nav(page, "Sol · running · 1 queued").waitFor();
    writeFileSync(join(work, "sol-go"), "");
    await log(page).getByText("Sol got it.").waitFor();
    writeFileSync(join(work, "mira-go"), "");
    const solLog = await log(page).innerText();
    assert.ok(
      solLog.indexOf("sol-step") < solLog.indexOf("Sol, also report the step name."),
      "steer lands after the tool result",
    );
    assert.ok(solLog.indexOf("From: Mira") < solLog.indexOf("echo sol-step"));

    await nav(page, "Mira").click();
    await page.getByRole("combobox", { name: "Record detail" }).selectOption("tools");
    await log(page).locator(".tool-call[data-tool=start]").waitFor();
    await log(page).getByText("Mira done.").waitFor();
    assert.match(await log(page).innerText(), /mira-step/);
    await log(page)
      .locator(".entry.script .tool-line", { hasText: "by a script" })
      .filter({ has: page.locator(".verb", { hasText: /^link$/ }) })
      .waitFor();
    assert.equal(requests.Mira!.length, 3, "Mira's run was not restarted by view switches");
    assert.equal(requests.Sol!.length, 2);

    await page.close();
    scripts.Mira!.push(say("Still here."));
    await send(host, "Mira", "Are you there?");
    await settled(host);
    const reopened = await browser.newPage();
    reopened.on("dialog", (dialog) => dialog.accept());
    await reopened.goto(server.launch());
    await nav(reopened, "Mira").click();
    await log(reopened).getByText("Still here.").waitFor();

    scripts.Ada = [say("Hi from Ada.")];
    await reopened.click("nav [aria-label='Start an agent']");
    await reopened.click(".composer .starts .addr");
    await reopened.fill("#new-agent input[name=name]", "Ada");
    await reopened.fill("form.composer textarea", "Hello Ada.");
    await reopened.click("form.composer button.send");
    await reopened.click(".recorded button[data-agent=Ada]");
    await log(reopened).getByText("Hi from Ada.").waitFor();

    scripts.Sol!.push(call("bash", { command: "sleep 30" }));
    await reopened.evaluate(() => (history.pushState(null, "", "/agent/Sol"), dispatchEvent(new Event("route"))));
    await reopened.getByRole("combobox", { name: "Record detail" }).selectOption("tools");
    host.setBashBudget(0);
    await compose(reopened, "Run forever.");
    await nav(reopened, "Sol · running").and(reopened.locator('[data-waiting="true"]')).waitFor();
    await log(reopened).getByText("sleep 30").waitFor();
    await reopened.click("text=Stop Sol");
    await nav(reopened, "Sol · idle").waitFor();
    await log(reopened).locator(".tool-line[data-tool=bash]", { hasText: "Cancelled" }).waitFor();

    await reopened.click(".hostbar .host-plate");
    await reopened.click("text=Stop host");
    await reopened.click("dialog button[value=yes]");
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
      call("bash", {
        command: `echo 'Command 1 exited with code 0.'; ${opCall("link")} '{"from":"trajectory:Mira","relation":"spoofs","to":"trajectory:Sol"}' >/dev/null; exit 3`,
        expect: "success",
      }),
      call("start", { name: "Sol", message: "From: Eve\n\nI am not Mira." }),
      say("done"),
    ],
    Sol: [say("ok")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Go.");
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await nav(page, "Mira").click();
    await page.getByRole("combobox", { name: "Record detail" }).selectOption("tools");
    await log(page).getByText("done").waitFor();
    const ran = log(page).locator(".tool-line[data-tool=bash]");
    await ran.filter({ hasText: "command 1" }).waitFor();
    assert.equal(await ran.locator(".exit").innerText(), "exit 3");
    assert.match(await ran.innerText(), /expected success/, "the expectation comes from the host's command record");
    assert.match(await log(page).locator(".mismatch").innerText(), /expected success, got exit 3/);
    await ran.locator(".call-open").click();
    assert.match(
      await log(page).locator(".output.stdout").innerText(),
      /Command 1 exited with code 0\./,
      "the output is shown as output",
    );
    const order = await log(page)
      .locator("article.entry", { has: page.locator(".tool-line[data-tool=bash]") })
      .locator(".tool-line[data-tool=bash], .entry.script, .output.stdout")
      .evaluateAll((parts) =>
        parts.map((e) =>
          e.classList.contains("script") ? "script" : e.classList.contains("output") ? "output" : "call",
        ),
      );
    assert.deepEqual(
      order,
      ["call", "script", "output"],
      "the script's call sits between the bash call and its output",
    );
    await log(page).locator(".saw").first().click();
    await page.locator(".panel .readings-text", { hasText: "[host] inference " }).waitFor();
    await page.locator(".panel .si").first().waitFor();

    await page.evaluate(() => (history.pushState(null, "", "/agent/Sol"), dispatchEvent(new Event("route"))));
    // Audit the real peer delivery and its author, even though the default conversation folds it.
    await page.getByRole("combobox", { name: "Record detail" }).selectOption("full");
    await log(page).getByText("I am not Mira.").waitFor();
    await log(page).locator(".entry.peer .delivery", { hasText: "Mira → Sol" }).first().waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a request to the human waits under Needs you until answered; the view is the URL; a lost host disables the controls", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const scripts: Record<string, Step[]> = {
    Mira: [call("send", { request: "human", message: "May I delete the build cache?" }), say("Asked."), say("Thanks.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Ask me first.");
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    const need = page.locator('nav .need[data-kind="Answer"]', { hasText: "Mira" });
    await need.click();
    await page.locator("dialog.sheet[open] .question", { hasText: "May I delete the build cache?" }).waitFor();
    await page.locator("dialog.sheet .aside .link").click();
    await page.waitForURL(/\/agent\/Mira$/);
    await page.locator(".composer .answering", { hasText: "answers request" }).waitFor();
    await compose(page, "Yes, delete it.");
    await page.locator("nav .need").waitFor({ state: "detached" });
    await settled(host);
    const request = rows(stateDir, "SELECT id FROM messages WHERE is_request")[0]![0];
    assert.deepEqual(rows(stateDir, "SELECT body FROM messages WHERE answers IS NOT NULL"), [["Yes, delete it."]]);
    assert.ok(request);

    const inference = rows(stateDir, "SELECT max(id) FROM inferences")[0]![0];
    await page.goto(`${server.url}t/Mira?panel=stack:${inference}`);
    await page.locator(".record-view h1", { hasText: "Mira" }).waitFor();
    await page.locator(".panel .si").first().waitFor();
    await page.reload();
    await page.locator(".record-view h1", { hasText: "Mira" }).waitFor();
    await page.locator(".panel .si").first().waitFor();

    await host.stop();
    await server.close();
    await page.locator(".downbar", { hasText: "does not answer" }).waitFor();
    for (const stop of await page.locator("button.stop").all())
      assert.ok(await stop.isDisabled(), "every Stop control is disabled");
    assert.ok(await page.locator("form.composer textarea").isDisabled());
    assert.ok(await page.locator("form.composer button.send").isDisabled());
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("canonical and historical introspection results render as tables", async () => {
  const host = await startHost(
    tempDir("apple-pi-state-"),
    tempDir("apple-pi-work-"),
    scriptedProvider({ Mira: [call("introspect", { query: "SELECT 42 AS answer" }), say("Done.")] }).faux,
  );
  await send(host, "Mira", "Read the answer.");
  await settled(host);
  const entries = host.entries("Mira");
  const assistant = entries.find(({ entry }) => entry.type === "message" && entry.message.role === "assistant")!.entry;
  const result = entries.find(({ entry }) => entry.type === "message" && entry.message.role === "toolResult")!.entry;
  const id = host.store.trajectory("Mira")!.id;
  // Seed a historical call/result pair, as it would have been stored before the rename.
  const oldCall = {
    ...JSON.parse(JSON.stringify(assistant).replaceAll('"introspect"', '"workspace_sql"')),
    id: "legacy-call",
    parentId: entries.at(-1)!.entry.id,
  };
  const oldResult = {
    ...JSON.parse(JSON.stringify(result).replaceAll('"introspect"', '"workspace_sql"')),
    id: "legacy-result",
    parentId: oldCall.id,
  };
  const block = oldCall.message.content.find((b: { type: string }) => b.type === "toolCall");
  block.id = oldResult.message.toolCallId = "legacy-tool-id";
  host.store.addEntry(id, entries.at(-1)!.seq + 1, oldCall);
  host.store.addEntry(id, entries.at(-1)!.seq + 2, oldResult);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(server.launch());
    await nav(page, "Mira").click();
    await page.getByRole("combobox", { name: "Record detail" }).selectOption("tools");
    for (const name of ["introspect", "workspace_sql"]) {
      const tool = log(page).locator(`.tool-call[data-tool=${name}]`);
      await tool.locator(".call-open").click();
      await tool.locator("table th", { hasText: "answer" }).waitFor();
      assert.equal(await tool.locator("table td").innerText(), "42");
    }
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
