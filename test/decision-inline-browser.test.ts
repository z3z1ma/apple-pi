import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, type FauxResponseFactory } from "@earendil-works/pi-ai";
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
  until,
} from "./harness.ts";

const title = "Approve this release";
const anchor = '[data-decision-anchor="elicitation:1"]';

test("a decision stays at its original conversation item, is answerable inline, and survives paging and archive", async () => {
  const scripts = {
    Mira: [
      call("elicit", { title, fields: [{ kind: "text", id: "reason", label: "Reason" }] }),
      say("I will wait for the answer."),
      say("A canary is reversible."),
      say("Thank you for deciding."),
      ...Array.from({ length: 30 }, (_, i) => say(`Later reply ${i}: the work continues.`)),
    ],
  };
  const host = await startHost(
    tempDir("decision-inline-state-"),
    tempDir("decision-inline-work-"),
    scriptedProvider(scripts).faux,
  );
  await host.call(null, "spawn", { name: "Kit", message: "" });
  // Start in an otherwise folded peer turn: the decision Must be visible in Conversation, not behind Tools.
  await host.call("Kit", "send", { to: ["Mira"], wake: true, message: "Ask the human to approve the release." });
  await settled(host);
  const original = host.store.decisionAnchors(host.store.requireTrajectory("Mira").id, -1, 100)[0]!;
  const entry = host.entries("Mira").find((e) => e.seq === original.seq)!;
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const log = page.locator(".log");
  const card = log.locator(anchor);
  await card.getByRole("heading", { name: title }).waitFor();
  assert.equal(await card.count(), 1);
  assert.equal(
    await card.locator("xpath=ancestor::article[contains(@class,'entry')]").getAttribute("data-entry"),
    entry.entry.id,
  );
  assert.equal(await log.locator(".end-state.needs").count(), 0, "no duplicate answer strip");
  const reason = card.getByRole("textbox", { name: "Reason", exact: true });
  if (!(await reason.isVisible())) await card.getByRole("button", { name: /Review & decide/ }).click();
  await reason.fill("Start with a canary");
  await card.getByText("Ask Mira to investigate").click();
  await card.getByLabel("Question for Mira").fill("Is the canary reversible?");
  await card.getByRole("button", { name: "Send question" }).click();
  await log.getByText("A canary is reversible.", { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(host.store.elicitations.get(1).status, "pending");
  await card.getByRole("button", { name: /Open workspace/ }).click();
  const workspace = page.locator("dialog.decision-workspace[open]");
  const largerReason = workspace.getByRole("textbox", { name: "Reason", exact: true });
  await largerReason.waitFor();
  assert.equal(await largerReason.inputValue(), "Start with a canary", "larger workspace shares the inline draft");
  await largerReason.fill("Ship after a canary");
  await workspace.getByRole("button", { name: /Close/ }).click();
  await workspace.waitFor({ state: "hidden" });
  assert.equal(await reason.inputValue(), "Ship after a canary");
  await card.getByRole("button", { name: "Submit answer" }).click();
  await settled(host);
  assert.deepEqual(host.store.elicitations.get(1).answer, { reason: "Ship after a canary" });
  await card.getByText("Ship after a canary", { exact: true }).waitFor();
  assert.equal((await card.locator("[data-status=answered]").count()) > 0, true);
  assert.equal(await log.locator(anchor).count(), 1);
  assert.equal(await page.locator("nav .need", { hasText: title }).count(), 0);

  // Later messages cross a transcript page. Opening the old entry remains sufficient to recover the same card,
  // with no action left to submit and the recorded answer available on demand.
  for (let i = 0; i < 30; i++) {
    await send(host, "Mira", `Later request ${i}.`);
    await settled(host);
  }
  assert.ok(host.entries("Mira").length > 50);
  await page.goto(`${server.url}agent/Mira?entry=${entry.entry.id}`);
  await card.getByRole("heading", { name: title }).waitFor();
  assert.equal(await card.count(), 1);
  await card.getByRole("button", { name: "Show details" }).click();
  await card.getByText("Ship after a canary", { exact: true }).waitFor();
  assert.equal(await card.getByRole("button", { name: "Submit answer" }).count(), 0);
  const id = host.store.requireTrajectory("Mira").id;
  await host.call(null, "retire", { names: ["Mira"] });
  await page.goto(`${server.url}agent/${id}?entry=${entry.entry.id}`);
  await card.getByRole("heading", { name: title }).waitFor();
  assert.equal(await card.count(), 1);
  await card.getByRole("button", { name: "Show details" }).click();
  await card.getByText("Ship after a canary", { exact: true }).waitFor();
});

function consultationProvider(gate?: Promise<void>) {
  const faux = fauxProvider();
  const respond: FauxResponseFactory = async (context) => {
    faux.appendResponses([respond]);
    const wire = JSON.stringify(context);
    if (!wire.includes("ephemeral deliberation branch")) return fauxAssistantMessage("Ready for the release review.");
    await gate;
    const mira = wire.includes("branch of participant Mira");
    return fauxAssistantMessage(
      JSON.stringify({
        recommendation: mira ? "Alpha" : "Beta",
        rationale: mira ? "Less work" : "Better support",
        answer: { plan: mira ? "a" : "b" },
        dissent: "Keep minority view",
      }),
    );
  };
  faux.setResponses([respond, respond, respond, respond]);
  return faux;
}

test("a script-created consultation owns the linked form at its original record position", async () => {
  const host = await startHost(
    tempDir("decision-linked-state-"),
    tempDir("decision-linked-work-"),
    consultationProvider(),
  );
  await host.call(null, "task_create", { title: "Release review" });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call("Kit", "task_join", { task: 1 });
  await send(host, "Mira", "Prepare for a team decision.");
  await settled(host);
  const origin = host.entries("Mira").at(-1)!;
  await host.call("Mira", "consult", {
    task: 1,
    title: "Team recommendation",
    reviewDecision: true,
    elicitation: {
      title: "Pick a release",
      fields: [
        {
          kind: "choice",
          id: "plan",
          label: "Plan",
          options: [
            { value: "a", label: "Alpha" },
            { value: "b", label: "Beta" },
          ],
        },
      ],
    },
  });
  await until(() => host.store.consultations.get(1).phase === "awaiting_decision", "linked form ready");
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage();
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const log = page.locator(".log");
  const card = log.locator('[data-decision-anchor="consultation:1"]');
  await card.getByRole("heading", { name: "Team recommendation" }).waitFor();
  assert.equal(
    await card.locator("xpath=ancestor::article[contains(@class,'entry')]").getAttribute("data-entry"),
    origin.entry.id,
  );
  assert.equal(await log.locator("[data-decision-anchor]").count(), 1, "linked elicitation is not a second card");
  assert.equal(await log.locator(".end-state.needs").count(), 0);
  await card.getByRole("button", { name: /Review & decide/ }).click();
  await card.getByRole("radio", { name: /Beta/ }).check();
  await card.getByRole("button", { name: /Open workspace/ }).click();
  const desk = page.locator("dialog.decision-workspace[open]");
  await desk.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  const perspectives = desk.locator(".decision-context-toggle");
  await perspectives.waitFor();
  assert.equal(await perspectives.getAttribute("aria-expanded"), "false");
  await perspectives.click();
  await desk.locator(".brief-concern").waitFor();
  assert.ok(await desk.locator(".decision-desk").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await perspectives.click();
  assert.ok(await desk.getByRole("radio", { name: /Beta/ }).isChecked());
  await page.setViewportSize({ width: 1280, height: 800 });
  await desk.locator(".brief-concern").waitFor();
  await desk.locator(".elicit-preview summary").click();
  await desk.locator(".elicit-preview dd").first().waitFor();
  await desk.getByRole("button", { name: /Close/ }).click();
  await desk.waitFor({ state: "hidden" });
  await card.getByRole("button", { name: "Submit answer" }).click();
  await until(() => host.store.consultations.get(1).phase === "complete", "post-decision completion");
  assert.deepEqual(host.store.consultations.get(1).decision, { plan: "b" });
  assert.equal(await log.locator("[data-decision-anchor]").count(), 1);
  await card.locator('[data-status="complete"]').first().waitFor();
});

const tradeoff = {
  title: "Choose the release path",
  fields: [
    {
      kind: "choice",
      id: "plan",
      label: "Plan",
      options: [
        { value: "a", label: "Alpha", description: "Smaller migration" },
        { value: "b", label: "Beta" },
      ],
    },
  ],
};

test("automatic review keeps a single live decision, including input made before agents finish", async () => {
  const gate = Promise.withResolvers<void>();
  const host = await startHost(
    tempDir("automatic-state-"),
    tempDir("automatic-work-"),
    consultationProvider(gate.promise),
  );
  await assert.rejects(host.call("Mira", "elicit", { ...tradeoff, deliberate: true }), /requires a task/);
  assert.equal(host.store.elicitations.list().length, 0);
  await host.call(null, "task_create", { title: "Ship it" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call("Mira", "elicit", tradeoff);
  assert.equal(host.store.elicitations.get(1).consultationId, undefined);
  await host.call("Mira", "elicitation_cancel", { id: 1 });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Kit", "task_join", { task: 1 });
  await host.call("Mira", "elicit", { ...tradeoff, deliberate: false });
  assert.equal(host.store.elicitations.get(2).consultationId, undefined);
  await host.call("Mira", "elicitation_cancel", { id: 2 });
  await send(host, "Mira", "Compare the release paths.");
  await settled(host);
  await host.call("Mira", "elicit", tradeoff);
  assert.equal(host.store.elicitations.get(3).consultationId, 1);
  assert.equal(host.store.elicitations.pending().length, 0);
  await assert.rejects(host.call(null, "elicitation_answer", { id: 3, answer: { plan: "a" } }), /finish/);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const card = page.locator('.log [data-decision-anchor="consultation:1"]');
  try {
    await card.getByRole("button", { name: /Explore together/ }).click();
    await card.getByText("Smaller migration", { exact: true }).waitFor();
    await card.getByLabel("Contribution type").selectOption("constraint");
    await card.getByLabel("Contribution to deliberation").fill("Keep rollback possible.");
    await card.getByRole("button", { name: "Share with team" }).click();
    await card.getByText("Queued for peer review").waitFor();
    assert.equal(await card.getByRole("button", { name: "Submit answer" }).count(), 0);
  } finally {
    gate.resolve();
  }
  await card.getByText("Included in peer review").waitFor();
  await card.locator(".brief-topic").getByText("Different views").waitFor();
  assert.match(await card.locator(".brief-concern").innerText(), /Keep minority view/);
  assert.equal(await page.locator('.log [data-decision-anchor="elicitation:3"]').count(), 0);
  await card.getByRole("radio", { name: /Beta/ }).check();
  await card.getByRole("button", { name: /Open workspace/ }).click();
  const desk = page.locator("dialog.decision-workspace[open]");
  await desk.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  const perspectives = desk.locator(".decision-context-toggle");
  await perspectives.waitFor();
  assert.equal(await perspectives.getAttribute("aria-expanded"), "false");
  await perspectives.click();
  await desk.locator(".brief-concern").waitFor();
  assert.ok(await desk.locator(".decision-desk").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await perspectives.click();
  assert.ok(await desk.getByRole("radio", { name: /Beta/ }).isChecked());
  await page.setViewportSize({ width: 1280, height: 800 });
  await desk.locator(".brief-concern").waitFor();
  await desk.locator(".elicit-preview summary").click();
  await desk.locator(".elicit-preview dd").first().waitFor();
  await desk.getByRole("button", { name: /Close/ }).click();
  await desk.waitFor({ state: "hidden" });
  await card.getByRole("button", { name: "Submit answer" }).click();
  await until(() => host.store.consultations.get(1).phase === "complete", "decision recorded");
  assert.deepEqual(host.store.elicitations.get(3).answer, { plan: "b" });
  await card.getByText("Differs from decision", { exact: true }).waitFor();
});
