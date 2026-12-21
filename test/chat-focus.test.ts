import { detailButton, showDetail } from "./record-detail.ts";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import {
  call,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  type Step,
  until,
} from "./harness.ts";

test("agent conversation stays human-first amid peer traffic; the full record and exact entry links retain that traffic", async () => {
  const scripts: Record<string, Step[]> = { Mira: [say("Your review is underway.")], Sol: [], Ada: [] };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Sol", message: "" });
    await host.call(null, "spawn", { name: "Ada", message: "" });
    await send(host, "Mira", "Please review the report.");
    await settled(host);
    const peerTraffic = async (n: number, ...steps: Step[]) => {
      scripts.Mira!.push(...steps, say(`Internal acknowledgment ${n}.`));
      await host.call(n % 2 ? "Sol" : "Ada", "send", { to: ["Mira"], wake: true, message: `Internal handoff ${n}.` });
      await settled(host);
    };
    for (let n = 1; n <= 30; n++) await peerTraffic(n);
    await peerTraffic(
      31,
      call("elicit", { notice: "The report is ready for your review." }),
      call("elicit", { title: "Should I publish the report?" }),
    );
    for (let n = 32; n <= 34; n++) await peerTraffic(n);
    assert.ok(host.entries("Mira").length > 50, "the storm crosses the record page boundary");

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    const detail = detailButton(page);
    await page.locator(".record-view[data-detail=conversation]").waitFor({ state: "attached" });
    await log.getByText("Please review the report.", { exact: true }).waitFor();
    await log.getByText("Your review is underway.", { exact: true }).waitFor();
    await log.getByText("The report is ready for your review.", { exact: true }).waitFor();
    await log
      .locator("[data-decision-anchor]")
      .getByRole("heading", { name: "Should I publish the report?" })
      .waitFor();
    assert.equal(await log.locator(".end-state.needs").count(), 0, "the inline decision replaces the answer strip");
    assert.doesNotMatch(await log.innerText(), /Internal handoff 1\.|Internal acknowledgment 1\./);
    const summaries = log.locator("button.activity-fold", { hasText: "Agent coordination" });
    await summaries.first().waitFor();
    assert.ok((await summaries.count()) <= 4, "consecutive peer turns share a summary rather than a row per turn");
    const earlySummary = summaries.first();
    assert.match(await earlySummary.innerText(), /30 messages/);
    assert.match(await earlySummary.innerText(), /30 turns/);
    await earlySummary.click();
    await earlySummary.and(page.locator('[aria-expanded="true"]')).waitFor();
    await log.getByText("Internal handoff 1.", { exact: true }).waitFor();
    await log.getByText("Internal acknowledgment 1.", { exact: true }).waitFor();
    assert.equal(await detail.getAttribute("value"), "conversation", "local reveal keeps conversation mode");
    await earlySummary.click();
    await log.getByText("Internal handoff 1.", { exact: true }).waitFor({ state: "hidden" });

    // While the conversation is open, continued peer activity must not turn it back into a raw transcript.
    await peerTraffic(35);
    await peerTraffic(36);
    scripts.Mira!.push(say("Your instructions are noted."));
    await send(host, "Mira", "Please keep the draft for now.");
    await settled(host);
    await log.getByText("Your instructions are noted.", { exact: true }).waitFor();
    await log.getByText("Please keep the draft for now.", { exact: true }).waitFor();
    assert.doesNotMatch(await log.innerText(), /Internal handoff 36\.|Internal acknowledgment 36\./);

    await showDetail(page, "full");
    await page.locator(".record-view[data-detail=full]").waitFor({ state: "attached" });
    await log.getByText("Internal handoff 1.", { exact: true }).waitFor();
    await log.getByText("Internal acknowledgment 1.", { exact: true }).waitFor();
    await log.getByText("Internal handoff 36.", { exact: true }).waitFor();
    await log.getByText("Internal acknowledgment 36.", { exact: true }).waitFor();
    await showDetail(page, "conversation");
    await log.getByText("Internal handoff 1.", { exact: true }).waitFor({ state: "hidden" });
    await log.getByText("Your instructions are noted.", { exact: true }).waitFor();

    const hidden = host
      .entries("Mira")
      .find(({ entry, source }) => source === "peer" && JSON.stringify(entry).includes("Internal handoff 1."));
    assert.ok(hidden);
    await page.goto(`${server.url}agent/Mira?entry=${hidden.entry.id}`);
    await page.locator(".record-view[data-detail=full]").waitFor({ state: "attached" });
    await log.locator("article.entry.highlight").getByText("Internal handoff 1.", { exact: true }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("human steering and the relevant final reply stay visible in a peer-started turn", async () => {
  const work = tempDir("apple-pi-work-");
  // Exercise the live steering transition separately from the final reply. The faux
  // provider can otherwise finish before the browser observes the steered turn.
  const steeringVisible = Promise.withResolvers<void>();
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", { command: "while [ ! -f proceed ]; do sleep 0.05; done" }),
      async (messages) => {
        await steeringVisible.promise;
        return say("I am keeping the draft unpublished.")(messages);
      },
    ],
    Sol: [],
  });
  const host = await startHost(tempDir("apple-pi-state-"), work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Sol", message: "" });
    await host.call("Sol", "send", { to: ["Mira"], wake: true, message: "Peer-only preparation for publishing." });
    await until(
      () => host.state().commands.some((command) => command.trajectory === "Mira" && command.state === "running"),
      "the peer-started run to wait",
    );
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    await log.locator("button.activity-fold").first().waitFor();

    await send(host, "Mira", "Do not publish until I approve.");
    await until(
      () => host.state().trajectories.find((trajectory) => trajectory.name === "Mira")?.pending === 1,
      "the human steer to queue within the peer-started run",
    );
    writeFileSync(join(work, "proceed"), "");
    await log.getByText("Do not publish until I approve.", { exact: true }).waitFor();
    steeringVisible.resolve();
    await settled(host);
    await log.getByText("Do not publish until I approve.", { exact: true }).waitFor();
    await log.getByText("I am keeping the draft unpublished.", { exact: true }).waitFor();
    assert.doesNotMatch(await log.innerText(), /Peer-only preparation/);
    assert.equal((await log.locator("button.activity-fold[aria-expanded=false]").count()) > 0, true);
  } finally {
    steeringVisible.resolve();
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a delegated worker without a human exchange still previews its latest settled reply", async () => {
  const scripts: Record<string, Step[]> = {
    Mira: [call("spawn", { name: "Sol", message: "Peer request to review the draft." }), say("Delegated the review.")],
    Sol: [say("Internal draft review."), say("The final review found no missing references.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Delegate the review.");
    await settled(host);
    await host.call("Mira", "send", { to: ["Sol"], wake: true, message: "Peer request for final review." });
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Sol"]').click();
    const log = page.locator(".log");
    const summary = log.locator("button.activity-fold");
    const result = log.getByText("The final review found no missing references.", { exact: true });
    await result.waitFor();
    assert.doesNotMatch(await log.innerText(), /Peer request|Internal draft review/);
    await summary.click();
    await log.getByText("Internal draft review.", { exact: true }).waitFor();
    assert.equal(await result.count(), 1, "expanding the original record does not duplicate the preview");
    await summary.click();
    await log.getByText("Internal draft review.", { exact: true }).waitFor({ state: "hidden" });
    await result.waitFor();

    scripts.Sol!.push(say("I will keep the report as is."));
    await send(host, "Sol", "Please keep the report as is.");
    await settled(host);
    await log.getByText("I will keep the report as is.", { exact: true }).waitFor();
    await result.waitFor({ state: "hidden" });
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("monitor bursts stay folded in conversation while alerts, failures and the exact record remain accessible", async () => {
  const work = tempDir("apple-pi-work-");
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("monitor", {
        wake: "lines",
        command: `until [ -f burst ]; do sleep 0.05; done
for n in 1 2 3; do printf 'sensor-pulse-%s\\n' "$n"; done
for n in 4 5 6 7; do
  until [ -f "pulse-$n" ]; do sleep 0.05; done
  printf 'sensor-pulse-%s\\n' "$n"
done
until [ -f finish ]; do sleep 0.05; done
exit 7`,
      }),
      call("bash", { command: "until [ -f proceed ]; do sleep 0.05; done" }),
      call("bash", { command: "printf sensor-check-one" }),
      call("send", { to: ["Sol"], quiet: true, message: "Internal sensor check complete." }),
      call("bash", { command: "printf sensor-check-two" }),
      say("The sensor is being watched."),
    ],
    Sol: [],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(tempDir("apple-pi-state-"), work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Sol", message: "" });
    await send(host, "Mira", "Keep watching the sensor.");
    await until(
      () =>
        host
          .state()
          .commands.some(
            (command) =>
              command.trajectory === "Mira" && command.state === "running" && command.command.includes("proceed"),
          ),
      "the human-started turn to block",
    );
    writeFileSync(join(work, "burst"), "");
    // A burst is delivered within the human-started turn, not as three separate turns.
    await until(
      () => host.state().trajectories.find((trajectory) => trajectory.name === "Mira")?.pending === 3,
      "the monitor burst to queue",
    );
    await host.call("Sol", "send", { to: ["Mira"], wake: true, message: "Internal sensor check requested." });
    await until(
      () => host.state().trajectories.find((trajectory) => trajectory.name === "Mira")?.pending === 4,
      "the peer message to queue in the same turn",
    );
    writeFileSync(join(work, "proceed"), "");
    await settled(host);

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    const detail = detailButton(page);
    await page.locator(".record-view[data-detail=conversation]").waitFor({ state: "attached" });
    await log.getByText("Keep watching the sensor.", { exact: true }).waitFor();
    await log.getByText("The sensor is being watched.", { exact: true }).waitFor();
    const folds = log.locator("button.activity-fold");
    const burst = folds.filter({ has: page.getByText("Activity", { exact: true }) });
    await burst.waitFor();
    assert.equal(await folds.count(), 1, "routine tools, peer messages and monitor lines share the gap");
    assert.match(await burst.innerText(), /3 monitor lines/);
    assert.match(await burst.innerText(), /2 messages/);
    const checks = log.locator(".tool-line[data-tool=bash]", { hasText: "sensor-check-" });
    const checkRequest = log.getByText("Internal sensor check requested.", { exact: true });
    assert.equal(await checks.count(), 0);
    assert.equal(await checkRequest.count(), 0);
    const firstPulse = log.locator(".host-note.watcher", { hasText: "sensor-pulse-1" });
    assert.equal(await firstPulse.count(), 0);
    await burst.click();
    await firstPulse.waitFor();
    await log.locator(".host-note.watcher", { hasText: "sensor-pulse-3" }).waitFor();
    await checkRequest.waitFor();
    await checks.filter({ hasText: "sensor-check-two" }).waitFor();
    assert.equal(await checks.count(), 2);
    await log.locator(".tool-call[data-tool=send]").waitFor();
    assert.equal(await detail.getAttribute("value"), "conversation");
    await burst.click();
    await firstPulse.waitFor({ state: "hidden" });
    await checkRequest.waitFor({ state: "hidden" });
    await checks.first().waitFor({ state: "hidden" });

    // Subsequent stdout deliveries start independent runs while the page is open.
    const pulse = async (n: number, ...steps: Step[]) => {
      scripts.Mira!.push(...steps);
      writeFileSync(join(work, `pulse-${n}`), "");
      await until(
        () =>
          host
            .entries("Mira")
            .some(({ entry, source }) => source === "watcher" && JSON.stringify(entry).includes(`sensor-pulse-${n}`)),
        `pulse ${n} to be delivered`,
      );
      await settled(host);
    };
    await pulse(4, say("Internal sensor acknowledgment four."));
    const monitorRun = folds.filter({ hasText: "Monitor activity" }).filter({ hasText: "1 monitor line" });
    await monitorRun.waitFor();
    assert.match(await monitorRun.innerText(), /1 turn/);
    await pulse(5, say("Internal sensor acknowledgment five."));
    const monitorRuns = folds.filter({ hasText: "Monitor activity" }).filter({ hasText: "2 turns" });
    await monitorRuns.waitFor();
    assert.match(await monitorRuns.innerText(), /2 monitor lines/);
    scripts.Mira!.push(say("Internal peer acknowledgment."));
    await host.call("Sol", "send", { to: ["Mira"], wake: true, message: "Internal sensor handoff." });
    await settled(host);
    await pulse(6, say("Internal sensor acknowledgment six."));
    const mixed = folds.filter({ hasText: "Background activity" }).filter({ hasText: "4 turns" });
    await mixed.waitFor();
    assert.match(await mixed.innerText(), /3 monitor lines/);
    assert.match(await mixed.innerText(), /1 message/);
    assert.match(await mixed.innerText(), /4 turns/);
    assert.doesNotMatch(await log.innerText(), /Internal (?:sensor|peer) acknowledgment|Internal sensor handoff/);

    await mixed.click();
    const internal = log.getByText("Internal sensor acknowledgment five.", { exact: true });
    await internal.waitFor();
    await log.getByText("Internal sensor handoff.", { exact: true }).waitFor();
    await mixed.click();
    await internal.waitFor({ state: "hidden" });

    await pulse(7, call("elicit", { notice: "Sensor needs your attention." }), say("Alert sent."));
    await log.getByText("Sensor needs your attention.", { exact: true }).waitFor();
    scripts.Mira!.push(say("Sensor monitoring has ended."));
    writeFileSync(join(work, "finish"), "");
    await log.getByText(/Process \d+ exited with code 7\./).waitFor();
    await settled(host);

    await showDetail(page, "full");
    await page.locator(".record-view[data-detail=full]").waitFor({ state: "attached" });
    await firstPulse.waitFor();
    await log.locator(".host-note.watcher", { hasText: "sensor-pulse-7" }).waitFor();
    assert.equal(await log.locator(".host-note.watcher").count(), 7);
    await log.getByText("Internal sensor acknowledgment four.", { exact: true }).waitFor();
    await log.getByText("Internal sensor handoff.", { exact: true }).waitFor();
    await showDetail(page, "conversation");
    await firstPulse.waitFor({ state: "hidden" });
    const hidden = host
      .entries("Mira")
      .find(({ entry, source }) => source === "watcher" && JSON.stringify(entry).includes("sensor-pulse-1"));
    assert.ok(hidden);
    await page.goto(`${server.url}agent/Mira?entry=${hidden.entry.id}`);
    await page.locator(".record-view[data-detail=full]").waitFor({ state: "attached" });
    await log.locator("article.entry.highlight .host-note.watcher", { hasText: "sensor-pulse-1" }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("conversation folds routine tools locally; Tools shows the calls and Full reveals background traffic", async () => {
  const scripts: Record<string, Step[]> = {
    Mira: [
      say("Internal-only acknowledgment."),
      call("bash", { command: "printf 'routine-output-one\\n'" }),
      call("bash", { command: "printf 'routine-output-two\\n'" }),
      call("elicit", { notice: "The checks are complete." }),
      call("elicit", { title: "Do you want the details?" }),
      call("bash", { command: "printf 'critical-output\\n' >&2; exit 3" }),
      say("The report is complete."),
    ],
    Sol: [],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "spawn", { name: "Sol", message: "" });
    await host.call("Sol", "send", { to: ["Mira"], wake: true, message: "Internal-only handoff." });
    await settled(host);
    await send(host, "Mira", "Check the report.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    const detail = detailButton(page);
    await page.locator(".record-view[data-detail=conversation]").waitFor({ state: "attached" });
    const routine = log.locator(".tool-line[data-tool=bash]", { hasText: "routine-output" });
    const first = routine.filter({ hasText: "routine-output-one" });
    const activity = log.getByRole("button", { name: /Tool activity.*2 tool calls/ });
    const background = log.getByRole("button", { name: /Agent coordination/ });
    const handoff = log.getByText("Internal-only handoff.", { exact: true });
    for (const words of [
      "Check the report.",
      "The checks are complete.",
      "Do you want the details?",
      "The report is complete.",
    ])
      await log.getByText(words, { exact: true }).waitFor();
    await activity.waitFor();
    await background.waitFor();
    const failure = log.getByRole("button", { name: /Tool activity.*1 failed/ });
    await failure.waitFor();
    assert.equal(await log.locator("button.activity-fold").count(), 3, "visible messages separate the work gaps");
    await failure.click();
    await log.locator(".tool-line[data-tool=bash]", { hasText: "critical-output" }).waitFor();
    await failure.click();
    assert.equal(await routine.count(), 0, "ordinary tool rows are absent by default");
    assert.equal(await handoff.count(), 0);

    await activity.click();
    await first.waitFor();
    assert.equal(await routine.count(), 2);
    assert.equal(await detail.getAttribute("value"), "conversation", "expansion affects only this group");
    assert.equal(await handoff.count(), 0, "background activity stays folded");
    await first.locator(".call-open").click();
    await log.locator(".output.stdout", { hasText: "routine-output-one" }).waitFor();
    await activity.click();
    await first.waitFor({ state: "hidden" });

    await showDetail(page, "tools");
    await first.waitFor();
    assert.equal(await routine.count(), 2, "Tools has the former conversation's routine tool rows");
    await activity.waitFor({ state: "hidden" });
    assert.equal(await handoff.count(), 0);
    await showDetail(page, "full");
    await handoff.waitFor();
    await showDetail(page, "conversation");
    await first.waitFor({ state: "hidden" });
    await handoff.waitFor({ state: "hidden" });

    const exact = host
      .entries("Mira")
      .find(
        ({ entry }) =>
          entry.type === "message" &&
          entry.message.role === "assistant" &&
          JSON.stringify(entry).includes("routine-output-one"),
      );
    assert.ok(exact);
    await page.goto(`${server.url}agent/Mira?entry=${exact.entry.id}`);
    await page.locator(".record-view[data-detail=full]").waitFor({ state: "attached" });
    await log
      .locator("article.entry.highlight .tool-line[data-tool=bash]", { hasText: "routine-output-one" })
      .waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a mixed assistant item keeps human words and messages in Conversation, with opt-in exact tool details", async () => {
  const { faux } = scriptedProvider({
    Mira: [
      () =>
        fauxAssistantMessage([
          fauxText("I found something worth checking."),
          fauxToolCall("bash", { command: "printf 'prose-check\\n'" }),
        ]),
      () =>
        fauxAssistantMessage([
          fauxText("A little more checking."),
          fauxToolCall("elicit", { notice: "The main result looks good." }),
          fauxToolCall("bash", { command: "printf 'mixed-check\\n'" }),
        ]),
      say("All done."),
    ],
  });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Check once more.");
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    const detail = detailButton(page);
    const item = log.locator("article.entry", { hasText: "A little more checking." });
    const raw = item.locator(".tool-call[data-tool=elicit], .tool-line[data-tool=bash]");
    const show = item.getByRole("button", { name: "Tool details · 2 calls", exact: true });
    const hide = item.getByRole("button", { name: "Hide tool details · 2 calls", exact: true });
    await item.getByText("The main result looks good.", { exact: true }).waitFor();
    await log.getByText("All done.", { exact: true }).waitFor();
    assert.equal(await detail.getAttribute("value"), "conversation");
    const prose = log.locator("article.entry", { hasText: "I found something worth checking." });
    await prose.getByRole("button", { name: "Tool details · 1 call", exact: true }).waitFor();
    assert.equal(
      await prose.locator(".tool-line[data-tool=bash]").count(),
      0,
      "assistant prose survives a collapsed tool call",
    );
    assert.equal(await raw.count(), 0);
    const id = await item.getAttribute("data-entry");
    assert.ok(id);
    await show.click();
    await hide.waitFor();
    assert.equal(await raw.count(), 2);
    assert.equal(await item.getAttribute("data-entry"), id, "the disclosure reveals the original item");
    assert.equal(await detail.getAttribute("value"), "conversation");
    await hide.click();
    await show.waitFor();
    assert.equal(await raw.count(), 0);
    await showDetail(page, "tools");
    await item.locator(".tool-line[data-tool=bash]").waitFor();
    assert.equal(await raw.count(), 2);
    assert.equal(await show.count(), 0);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("terminal exit is shown as an agent response without opening tool details", async () => {
  const { faux, requests } = scriptedProvider({
    Mira: [call("exit", { message: "Verified artifact ready.", outcome: "success", result: { files: 2 } })],
  });
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Please verify the artifact.");
    await settled(host);
    assert.equal(requests.Mira!.length, 1, "exit requires no following inference");
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    await log.getByText("Verified artifact ready.", { exact: true }).waitFor();
    await log.getByText("Declared outcome: success", { exact: true }).waitFor();
    await log.getByText(/"files": 2/).waitFor();
    await page
      .locator('nav button.trajectory[data-name="Mira"] .doing')
      .getByText(/finished · run /)
      .waitFor();
    assert.equal(await log.locator(".tool-line[data-tool=exit]").count(), 0);
    assert.equal(await detailButton(page).getAttribute("value"), "conversation");
  } finally {
    await browser.close();
    await host.stop();
  }
});
