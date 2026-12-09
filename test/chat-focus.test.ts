import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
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
    await host.call(null, "start", { name: "Sol", message: "" });
    await host.call(null, "start", { name: "Ada", message: "" });
    await send(host, "Mira", "Please review the report.");
    await settled(host);
    const peerTraffic = async (n: number, ...steps: Step[]) => {
      scripts.Mira!.push(...steps, say(`Internal acknowledgment ${n}.`));
      await host.call(n % 2 ? "Sol" : "Ada", "send", { to: ["Mira"], message: `Internal handoff ${n}.` });
      await settled(host);
    };
    for (let n = 1; n <= 30; n++) await peerTraffic(n);
    await peerTraffic(
      31,
      call("send", { to: ["human"], message: "The report is ready for your review." }),
      call("send", { request: "human", message: "Should I publish the report?" }),
    );
    for (let n = 32; n <= 34; n++) await peerTraffic(n);
    assert.ok(host.entries("Mira").length > 50, "the storm crosses the record page boundary");

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    const conversation = page.getByRole("button", { name: "Conversation", exact: true });
    const full = page.getByRole("button", { name: "Full record", exact: true });
    await conversation.and(page.locator('[aria-pressed="true"]')).waitFor();
    await log.getByText("Please review the report.", { exact: true }).waitFor();
    await log.getByText("Your review is underway.", { exact: true }).waitFor();
    await log.getByText("The report is ready for your review.", { exact: true }).waitFor();
    await log.getByText("Should I publish the report?", { exact: true }).waitFor();
    await log.locator(".end-state", { hasText: "Mira asked you" }).waitFor();
    assert.doesNotMatch(await log.innerText(), /Internal handoff 1\.|Internal acknowledgment 1\./);
    const summaries = log.locator("button.coordination-fold", { hasText: "Agent coordination" });
    await summaries.first().waitFor();
    assert.ok((await summaries.count()) <= 4, "consecutive peer turns share a summary rather than a row per turn");
    const earlySummary = summaries.first();
    assert.match(await earlySummary.innerText(), /30 messages/);
    assert.match(await earlySummary.innerText(), /30 turns/);
    await earlySummary.click();
    await earlySummary.and(page.locator('[aria-expanded="true"]')).waitFor();
    await log.getByText("Internal handoff 1.", { exact: true }).waitFor();
    await log.getByText("Internal acknowledgment 1.", { exact: true }).waitFor();
    assert.equal(await conversation.getAttribute("aria-pressed"), "true", "local reveal keeps conversation mode");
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

    await full.click();
    await full.and(page.locator('[aria-pressed="true"]')).waitFor();
    await log.getByText("Internal handoff 1.", { exact: true }).waitFor();
    await log.getByText("Internal acknowledgment 1.", { exact: true }).waitFor();
    await log.getByText("Internal handoff 36.", { exact: true }).waitFor();
    await log.getByText("Internal acknowledgment 36.", { exact: true }).waitFor();
    await conversation.click();
    await log.getByText("Internal handoff 1.", { exact: true }).waitFor({ state: "hidden" });
    await log.getByText("Your instructions are noted.", { exact: true }).waitFor();

    const hidden = host
      .entries("Mira")
      .find(({ entry, source }) => source === "peer" && JSON.stringify(entry).includes("Internal handoff 1."));
    assert.ok(hidden);
    await page.goto(`${server.url}agent/Mira?entry=${hidden.entry.id}`);
    await full.and(page.locator('[aria-pressed="true"]')).waitFor();
    await log.locator("article.entry.highlight").getByText("Internal handoff 1.", { exact: true }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("human steering and the relevant final reply stay visible in a peer-started turn", async () => {
  const work = tempDir("apple-pi-work-");
  const { faux } = scriptedProvider({
    Mira: [
      call("bash", { command: "while [ ! -f proceed ]; do sleep 0.05; done" }),
      say("I am keeping the draft unpublished."),
    ],
    Sol: [],
  });
  const host = await startHost(tempDir("apple-pi-state-"), work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "start", { name: "Sol", message: "" });
    await host.call("Sol", "send", { to: ["Mira"], message: "Peer-only preparation for publishing." });
    await until(
      () => host.state().commands.some((command) => command.trajectory === "Mira" && command.state === "running"),
      "the peer-started run to wait",
    );
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    await log
      .getByRole("button", { name: /Agent coordination/ })
      .first()
      .waitFor();

    await send(host, "Mira", "Do not publish until I approve.");
    await until(
      () => host.state().trajectories.find((trajectory) => trajectory.name === "Mira")?.pending === 1,
      "the human steer to queue within the peer-started run",
    );
    writeFileSync(join(work, "proceed"), "");
    await settled(host);
    await log.getByText("Do not publish until I approve.", { exact: true }).waitFor();
    await log.getByText("I am keeping the draft unpublished.", { exact: true }).waitFor();
    assert.doesNotMatch(await log.innerText(), /Peer-only preparation/);
    assert.equal((await log.locator("button.coordination-fold[aria-expanded=false]").count()) > 0, true);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("a delegated worker without a human exchange still previews its latest settled reply", async () => {
  const scripts: Record<string, Step[]> = {
    Mira: [call("start", { name: "Sol", message: "Peer request to review the draft." }), say("Delegated the review.")],
    Sol: [say("Internal draft review."), say("The final review found no missing references.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Delegate the review.");
    await settled(host);
    await host.call("Mira", "send", { to: ["Sol"], message: "Peer request for final review." });
    await settled(host);
    const page = await browser.newPage();
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Sol"]').click();
    const log = page.locator(".log");
    const summary = log.locator(".coordination-fold");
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
      say("The sensor is being watched."),
    ],
    Sol: [],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(tempDir("apple-pi-state-"), work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call(null, "start", { name: "Sol", message: "" });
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
    writeFileSync(join(work, "proceed"), "");
    await settled(host);

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    const conversation = page.getByRole("button", { name: "Conversation", exact: true });
    const full = page.getByRole("button", { name: "Full record", exact: true });
    await conversation.and(page.locator('[aria-pressed="true"]')).waitFor();
    await log.getByText("Keep watching the sensor.", { exact: true }).waitFor();
    await log.getByText("The sensor is being watched.", { exact: true }).waitFor();
    const folds = log.locator("button.coordination-fold");
    const burst = folds.filter({ hasText: "Monitor activity" }).filter({ hasText: "3 monitor lines" });
    await burst.waitFor();
    const firstPulse = log.locator(".host-note.watcher", { hasText: "sensor-pulse-1" });
    assert.equal(await firstPulse.count(), 0);
    await burst.click();
    await firstPulse.waitFor();
    await log.locator(".host-note.watcher", { hasText: "sensor-pulse-3" }).waitFor();
    assert.equal(await conversation.getAttribute("aria-pressed"), "true");
    await burst.click();
    await firstPulse.waitFor({ state: "hidden" });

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
    await host.call("Sol", "send", { to: ["Mira"], message: "Internal sensor handoff." });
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

    await pulse(7, call("send", { to: ["human"], message: "Sensor needs your attention." }), say("Alert sent."));
    await log.getByText("Sensor needs your attention.", { exact: true }).waitFor();
    scripts.Mira!.push(say("Sensor monitoring has ended."));
    writeFileSync(join(work, "finish"), "");
    await log.getByText(/Process \d+ exited with code 7\./).waitFor();
    await settled(host);

    await full.click();
    await full.and(page.locator('[aria-pressed="true"]')).waitFor();
    await firstPulse.waitFor();
    await log.locator(".host-note.watcher", { hasText: "sensor-pulse-7" }).waitFor();
    assert.equal(await log.locator(".host-note.watcher").count(), 7);
    await log.getByText("Internal sensor acknowledgment four.", { exact: true }).waitFor();
    await log.getByText("Internal sensor handoff.", { exact: true }).waitFor();
    await conversation.click();
    await firstPulse.waitFor({ state: "hidden" });
    const hidden = host
      .entries("Mira")
      .find(({ entry, source }) => source === "watcher" && JSON.stringify(entry).includes("sensor-pulse-1"));
    assert.ok(hidden);
    await page.goto(`${server.url}agent/Mira?entry=${hidden.entry.id}`);
    await full.and(page.locator('[aria-pressed="true"]')).waitFor();
    await log.locator("article.entry.highlight .host-note.watcher", { hasText: "sensor-pulse-1" }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
