import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxProvider } from "@earendil-works/pi-ai";
import { seedConsultation as legacy } from "./legacy-consultation.ts";
import type { Locator } from "playwright-core";
import type { ElicitationSpec } from "../src/core/elicitation.ts";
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

const options = [
  { value: "a", label: "Alpha", description: "Less work" },
  { value: "b", label: "Beta" },
];
const spec: ElicitationSpec = {
  title: "Release decision",
  description: "Decide what we should ship.",
  fields: [
    { id: "why", label: "Reason", kind: "text", default: "Default reason" },
    { id: "enabled", label: "Enabled", kind: "boolean", default: true },
    { id: "optional", label: "Optional flag", kind: "boolean", required: false, recommended: false },
    { id: "amount", label: "Amount", kind: "number" },
    { id: "plan", label: "Plan", kind: "choice", options, recommended: "a", allowCustom: true },
    { id: "bundle", label: "Bundle", kind: "multi_choice", options, min: 0, max: 2 },
    { id: "extra", label: "Optional bundle", kind: "multi_choice", options, required: false, min: 1 },
    { id: "order", label: "Ranking", kind: "ranked_choice", options },
  ],
};

test("a pending rich elicitation survives reload; native inputs record only explicit typed values and history", async () => {
  const host = await startHost(
    tempDir("elicit-browser-state-"),
    tempDir("elicit-browser-work-"),
    scriptedProvider({ Mira: [call("elicit", spec), say("Waiting"), say("Received")] }).faux,
  );
  await send(host, "Mira", "Ask me before proceeding.");
  await settled(host);
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
  await page.goto(server.launch());
  const need = page.locator("nav .need", { hasText: "Release decision" });
  await need.waitFor();
  await page.reload();
  await need.click();
  const sheet = page.locator("dialog.sheet[open]");
  await sheet.getByRole("heading", { name: spec.title }).waitFor();
  // The action row remains visible at both ends of a scrolling form.
  const layout = await sheet.evaluate((el) => {
    const footer = el.querySelector(".elicit-actions")!;
    const bottom = el.getBoundingClientRect().bottom;
    const first = footer.getBoundingClientRect().bottom;
    el.scrollTop = el.scrollHeight;
    const last = footer.getBoundingClientRect().bottom;
    const scrolled = el.scrollTop;
    el.scrollTop = 0;
    return { bottom, first, last, scrolled };
  });
  assert.ok(layout.scrolled > 0);
  assert.ok(Math.abs(layout.bottom - layout.first) <= 2 && Math.abs(layout.bottom - layout.last) <= 2);
  const reason = sheet.getByRole("textbox", { name: "Reason", exact: true });
  assert.equal(await reason.inputValue(), "Default reason");
  const compact = (await reason.boundingBox())!;
  await reason.fill("Line one\nLine two\nLine three");
  assert.ok((await reason.boundingBox())!.height > compact.height, "text grows with content");
  await reason.fill("Ship in stages");
  const enabled = sheet.getByRole("group", { name: "Enabled", exact: true });
  assert.equal(await enabled.getByRole("radio", { name: "Yes" }).isChecked(), true);
  await enabled.getByRole("radio", { name: "No" }).check();
  const flag = sheet.getByRole("group", { name: /Optional flag/ });
  assert.equal(await flag.getByRole("radio", { name: /No Recommended/ }).isChecked(), false);
  await flag.getByRole("radio", { name: /No Recommended/ }).check();
  await flag.getByRole("button", { name: "Clear selection" }).click();
  const amount = sheet.getByRole("spinbutton", { name: "Amount", exact: true });
  assert.ok((await amount.boundingBox())!.width < compact.width / 2);
  await amount.fill("0");
  const plan = sheet.getByRole("group", { name: "Plan", exact: true });
  assert.equal(
    await plan.getByRole("radio", { name: /Alpha Recommended/ }).isChecked(),
    false,
    "recommendation is not a selection",
  );
  await plan.getByRole("radio", { name: "Other value" }).check();
  await plan.getByLabel("Other Plan").fill("Phased rollout");
  const optional = sheet.getByRole("group", { name: /Optional bundle/ });
  await optional.getByRole("checkbox", { name: /Beta/ }).check();
  await optional.getByRole("button", { name: "Clear selection" }).click();
  // Ranking has no default. Explicit submission must wait for a ranking.
  await sheet.getByRole("button", { name: "Submit answer" }).click();
  await sheet.getByRole("alert").filter({ hasText: "Missing answer for field order" }).waitFor();
  assert.equal(host.store.elicitations.get(1).status, "pending");
  assert.equal(
    await sheet
      .locator(".elicit-ranking li")
      .first()
      .evaluate((el) => getComputedStyle(el).display),
    "list-item",
  );
  await sheet.getByRole("button", { name: "Move Beta up" }).click();
  await sheet.getByRole("button", { name: "Submit answer" }).click();
  await sheet.getByRole("status").filter({ hasText: "answer recorded" }).waitFor();
  await need.waitFor({ state: "detached" });
  const expected = {
    why: "Ship in stages",
    enabled: false,
    amount: 0,
    plan: "Phased rollout",
    bundle: [],
    order: ["b", "a"],
  };
  assert.deepEqual(host.store.elicitations.get(1).answer, expected);
  await sheet.getByRole("button", { name: /Close/ }).click();
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const decisions = page.getByRole("button", { name: "Decisions 1" });
  await decisions.waitFor();
  assert.equal(await page.locator(".log .elicitation-history").count(), 0);
  const decisionHistory = page.getByRole("dialog", { name: "Decision history" });
  assert.equal(await decisionHistory.isVisible(), false);
  await decisions.click();
  await decisionHistory
    .locator(".collaborative-decision", { hasText: spec.title })
    .getByRole("button", { name: /Show details|View deliberation/ })
    .click();
  await page.locator(".elicit-recorded-fields", { hasText: "Ship in stages" }).waitFor();
  assert.match(await page.locator(".elicit-recorded-fields").innerText(), /Beta → Alpha/);
  assert.match(await page.locator(".elicit-recorded-fields").innerText(), /Not answered/);
  await decisionHistory.getByRole("button", { name: /Close/ }).click();
  await decisionHistory.waitFor({ state: "hidden" });
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await decisions.click();
  await decisionHistory
    .locator(".collaborative-decision", { hasText: spec.title })
    .getByRole("button", { name: /Show details|View deliberation/ })
    .click();
  await decisionHistory.getByText("Ship in stages", { exact: true }).waitFor();
  const bounds = await decisionHistory.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 844);
  await page.keyboard.press("Escape");
  await decisionHistory.waitFor({ state: "hidden" });
});

test("Needs you advances from the top of each item without dropping an unanswered draft", async () => {
  const host = await startHost(
    tempDir("needs-state-"),
    tempDir("needs-work-"),
    scriptedProvider({ Mira: [say("Received.")] }).faux,
  );
  await host.call("Mira", "elicit", { title: "First question", description: "Evidence to read.\n".repeat(55) });
  await host.call("Mira", "elicit", { title: "Second question" });
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
  page.setDefaultTimeout(10000);
  await page.goto(server.launch());
  await page.locator("nav .need", { hasText: "First question" }).waitFor({ state: "attached" });
  await page.keyboard.press("n");
  const sheet = page.getByRole("dialog", { name: "Needs you" });
  await sheet.getByRole("heading", { name: /First question/ }).waitFor();
  assert.equal(await sheet.evaluate((element) => element.scrollTop), 0, "show evidence before the response field");
  const answer = sheet.getByRole("textbox", { name: "Your answer", exact: true });
  await answer.fill("Unsent answer");
  await page.keyboard.press("Alt+n");
  await sheet.getByRole("heading", { name: "Second question" }).waitFor();
  assert.equal(await answer.inputValue(), "");
  assert.equal(await sheet.evaluate((element) => element.scrollTop), 0);
  await sheet.getByRole("button", { name: /^Next/ }).click();
  await sheet.getByRole("heading", { name: /First question/ }).waitFor();
  assert.equal(await answer.inputValue(), "Unsent answer");
  assert.ok(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth));
  for (const key of ["Control+Enter", "Meta+Enter", "Control+Alt+n"]) await answer.press(key);
  await answer.dispatchEvent("keydown", { key: "Enter", repeat: true });
  assert.equal(host.store.elicitations.pending().length, 2);
  await answer.evaluate((field: HTMLTextAreaElement) =>
    field.setSelectionRange(field.value.length, field.value.length),
  );
  await answer.press("Shift+Enter");
  await answer.pressSequentially("Second line");
  assert.equal(await answer.inputValue(), "Unsent answer\nSecond line");
  await answer.press("Enter");
  await sheet.getByRole("heading", { name: "Second question" }).waitFor();
  await sheet.getByRole("status").filter({ hasText: "answer recorded" }).waitFor();
  assert.deepEqual(host.store.elicitations.get(1).answer, { answer: "Unsent answer\nSecond line" });
  assert.equal(await sheet.evaluate((element) => element.scrollTop), 0);
});

test("deferral is per item, reversible and never submits draft answers or discussion", async () => {
  const host = await startHost(
    tempDir("defer-state-"),
    tempDir("defer-work-"),
    scriptedProvider({ Mira: [say("Evidence is ready.")] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call("Mira", "elicit", spec);
    await host.call("Mira", "elicit", { title: "Second question" });
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    await page.goto(server.launch());
    const row = page.locator("nav .need", { hasText: spec.title });
    await row.click();
    const sheet = page.getByRole("dialog", { name: "Needs you" });
    const draft = sheet.getByRole("textbox", { name: "Reason", exact: true });
    await draft.fill("Private unsubmitted draft");
    await sheet.getByText("Ask Mira to investigate").click();
    const discussion = sheet.getByLabel("Question for Mira");
    await discussion.fill("What is the evidence?");
    await sheet.getByRole("button", { name: "Defer", exact: true }).click();
    await sheet.getByRole("heading", { name: "Second question" }).waitFor();
    assert.equal(host.store.inferences("Mira").length, 0);
    assert.equal(host.store.elicitations.pending().length, 2);
    assert.match(await row.innerText(), /Deferred/);
    assert.equal(await page.locator("nav .need").count(), 2);
    await sheet.getByRole("combobox", { name: "Revisit deferred" }).selectOption("elicitation:1");
    assert.equal(await draft.inputValue(), "Private unsubmitted draft");
    await sheet.getByText("Ask Mira to investigate").click();
    assert.equal(await discussion.inputValue(), "What is the evidence?");
    await sheet.getByRole("button", { name: "Send question" }).click();
    await until(() => host.store.inferences("Mira").length, "discussion");
    await sheet.getByRole("button", { name: "Open Mira’s conversation" }).click();
    await sheet.waitFor({ state: "hidden" });
    await page.locator(".log").getByText("Evidence is ready.", { exact: true }).waitFor();
    assert.equal(host.store.elicitations.get(1).status, "pending");
    assert.ok(!JSON.stringify(host.entries("Mira")).includes("Private unsubmitted draft"));
    await page.reload();
    await row.waitFor();
    await page.keyboard.press("n");
    await sheet.getByRole("heading", { name: "Second question" }).waitFor();
    await page.keyboard.press("Escape");
    await row.click();
    await sheet.getByRole("button", { name: "Restore" }).click();
    await sheet.getByRole("button", { name: "Defer", exact: true }).waitFor();
    assert.doesNotMatch(await row.innerText(), /Deferred/);
    assert.equal(host.store.elicitations.get(1).status, "pending");
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("Needs you permanently dismisses individual items without answering or waking the agent", async () => {
  const host = await startHost(
    tempDir("dismiss-state-"),
    tempDir("dismiss-work-"),
    scriptedProvider({ Mira: [] }).faux,
  );
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await host.call("Mira", "elicit", { title: "Old question" });
    await host.call("Mira", "elicit", spec);
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(server.launch());
    await page.locator("nav .need", { hasText: "Old question" }).click();
    const sheet = page.getByRole("dialog", { name: "Needs you" });
    const dismiss = sheet.getByRole("button", { name: "Dismiss", exact: true });
    await sheet.getByRole("textbox", { name: "Your answer", exact: true }).fill("Not sent");
    await dismiss.click();
    await sheet.getByRole("heading", { name: spec.title }).waitFor();
    await dismiss.click();
    await sheet.getByText("Nothing waits").waitFor();
    assert.equal(await dismiss.count(), 0);
    assert.equal(await page.locator("nav .need").count(), 0);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.locator(".needs-tile[data-waiting=false]").waitFor();
    assert.equal(host.state().elicitations?.length, 0);
    for (const id of [1, 2]) {
      assert.equal(host.store.elicitations.get(id).dismissed, true);
      assert.equal(host.store.elicitations.get(id).answer, null);
    }
    await host.call("Mira", "elicit", { title: "New question" });
    await page.locator('nav .need[title*="New question"]').waitFor();
    assert.equal(await page.locator("nav .need").count(), 1);
    assert.equal(host.store.elicitations.pending().length, 1);
    assert.equal(host.store.inferences("Mira").length, 0);
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});

test("legacy consultation advice and tied votes appear beside the form; task record keeps dissent after decision", async () => {
  const host = await startHost(tempDir("consult-browser-state-"), tempDir("consult-browser-work-"), fauxProvider());
  await host.call(null, "task_create", { title: "Release task" });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call("Kit", "task_join", { task: 1 });
  const elicitation: ElicitationSpec = {
    title: "Choose release",
    fields: [{ id: "plan", label: "Plan", kind: "choice", options }],
  };
  const responses = host.store.participants(1).map(({ name, id }) => ({
    participantId: id,
    recommendation: name === "Mira" ? "Alpha" : "Beta",
    rationale: name === "Mira" ? "Less work" : "Longterm support",
    answer: { plan: name === "Mira" ? "a" : "b" },
    dissent: "Keep minority view",
  }));
  legacy(host, "Mira", {
    task: 1,
    title: "Release review",
    elicitation,
    judgments: responses,
    reviews: responses,
    reviewDecision: true,
  });
  await until(() => host.store.consultations.get(1).phase === "awaiting_decision", "consultation ready");
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage();
  await page.goto(server.launch());
  await openTask(page, "Release task");
  await page.getByRole("tab", { name: "Decisions", exact: true }).click();
  const taskConsultation = page.getByRole("region", { name: "Consultations" }).locator(".collaborative-decision");
  await taskConsultation.waitFor();
  await page.getByRole("region", { name: "Elicitations" }).waitFor({ state: "hidden" });
  assert.equal(await taskConsultation.count(), 1);
  await taskConsultation.getByRole("button", { name: "Review & decide" }).click();
  await taskConsultation.getByRole("radio", { name: "Beta", exact: true }).check();
  const need = page.locator("nav .need", { hasText: elicitation.title });
  await need.click();
  const sheet = page.locator("dialog.sheet[open]");
  const comparison = sheet.getByLabel("Recommendations by option");
  await comparison.waitFor();
  assert.match(await comparison.locator(".df-option", { hasText: "Alpha" }).innerText(), /Mira/);
  assert.match(await comparison.locator(".df-option", { hasText: "Beta" }).innerText(), /Kit/);
  await comparison.getByRole("button", { name: /Read Mira’s reasoning/ }).click();
  const participant = sheet.locator(".df-participant[open]");
  await participant.locator(".df-turns").getByText("Independent judgment", { exact: true }).waitFor();
  await participant.locator(".df-turns").getByText("Peer review", { exact: true }).waitFor();
  assert.match(await participant.innerText(), /Keep minority view/);
  assert.ok(
    await sheet.getByRole("radio", { name: "Beta", exact: true }).isChecked(),
    "the same draft appears in Needs you",
  );
  await sheet.getByRole("button", { name: "Submit answer" }).click();
  await need.waitFor({ state: "detached" });
  await until(() => host.store.consultations.get(1).phase === "complete", "legacy consultation settled");
  await sheet.getByRole("button", { name: /Close/ }).click();
  await openTask(page, "Release task");
  await page.getByRole("tab", { name: "Decisions", exact: true }).click();
  const history = page.getByRole("region", { name: "Consultations" });
  await history
    .locator(".collaborative-decision", { hasText: "Release review" })
    .getByRole("button", { name: /Show details|View deliberation/ })
    .click();
  await history.locator(".decision-round-disclosure > summary").click();
  await history.locator(".consult-evidence").getByText("Peer review", { exact: true }).first().waitFor();
  assert.match(await history.innerText(), /Keep minority view/);
  assert.deepEqual(host.store.consultations.get(1).decisionReviews, [], "no new automated review");
  assert.match(await history.innerText(), /Recorded decision/i);
  await page.getByRole("region", { name: "Elicitations" }).waitFor({ state: "hidden" });
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  await page.getByRole("button", { name: "Decisions 1" }).click();
  const decisionHistory = page.getByRole("dialog", { name: "Decision history" });
  await decisionHistory.locator(".collaborative-decision").waitFor();
  assert.equal(
    await decisionHistory.locator(".collaborative-decision").count(),
    1,
    "history also uses the canonical consultation",
  );
});

test("standalone review requests a decision through Needs you and retains it after answering", async () => {
  const host = await startHost(
    tempDir("consult-standalone-state-"),
    tempDir("consult-standalone-work-"),
    fauxProvider(),
  );
  await host.call(null, "task_create", { title: "Plan task" });
  await host.call("Mira", "task_join", { task: 1 });
  legacy(host, "Mira", { task: 1, title: "Independent review", reviewDecision: true });
  await until(() => host.store.consultations.get(1).phase === "awaiting_decision", "standalone advice ready");
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage();
  await page.goto(server.launch());
  const need = page.locator('nav .need[data-kind="Decide"]', { hasText: "Independent review" });
  await need.click();
  const sheet = page.locator("dialog.sheet[open]");
  await sheet.getByLabel("Your decision", { exact: true }).fill("Proceed with Alpha");
  await sheet.getByRole("button", { name: "Record decision" }).click();
  await need.waitFor({ state: "detached" });
  await until(() => host.store.consultations.get(1).phase === "complete", "decision reviewed");
  assert.equal(host.store.consultations.get(1).decision, "Proceed with Alpha");
  await sheet.getByRole("button", { name: /Close/ }).click();
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const decisions = page.getByRole("button", { name: "Decisions 1" });
  await decisions.waitFor();
  assert.equal(await page.locator(".log .task-consultations").count(), 0);
  await decisions.click();
  const decisionHistory = page.getByRole("dialog", { name: "Decision history" });
  await decisionHistory
    .locator(".collaborative-decision", { hasText: "Independent review" })
    .getByRole("button", { name: /Show details|View deliberation/ })
    .click();
  await decisionHistory.getByText("Proceed with Alpha", { exact: true }).waitFor();
  await decisionHistory.getByRole("button", { name: /Close/ }).click();
  await decisionHistory.waitFor({ state: "hidden" });
  await openTask(page, "Plan task");
  await page.getByRole("tab", { name: "Decisions", exact: true }).click();
  const history = page.getByRole("region", { name: "Consultations" });
  await history
    .locator(".collaborative-decision", { hasText: "Independent review" })
    .getByRole("button", { name: /Show details|View deliberation/ })
    .click();
  await history.getByText("Proceed with Alpha", { exact: true }).waitFor();
});

test("a consultation using typed recommendations without a linked form can still request a standalone decision", async () => {
  const host = await startHost(
    tempDir("consult-typed-standalone-state-"),
    tempDir("consult-typed-standalone-work-"),
    fauxProvider(),
  );
  await host.call(null, "task_create", { title: "Typed advice task" });
  await host.call("Mira", "task_join", { task: 1 });
  legacy(host, "Mira", {
    task: 1,
    title: "Typed standalone",
    askHuman: false,
    reviewDecision: true,
    elicitation: { title: "Advice only", fields: [{ id: "plan", kind: "choice", label: "Plan", options }] },
  });
  await until(() => host.store.consultations.get(1).phase === "awaiting_decision", "typed advice ready");
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage();
  await page.goto(server.launch());
  await page.locator('nav .need[data-kind="Decide"]', { hasText: "Typed standalone" }).click();
  const sheet = page.locator("dialog.sheet[open]");
  await sheet.getByRole("heading", { name: "Plan", exact: true }).waitFor();
  await sheet
    .getByLabel("Your decision", { exact: true })
    .fill("Proceed with the alternative after an explicit review.");
  await sheet.getByRole("button", { name: "Record decision" }).click();
  await until(() => host.store.consultations.get(1).phase === "complete", "decision reviewed");
  assert.equal(host.store.consultations.get(1).decision, "Proceed with the alternative after an explicit review.");
  assert.equal(host.store.consultations.get(1).elicitationId, null);
});

const historyTitle = (number: number) => `Decision ${String(number).padStart(2, "0")}`;
const pendingDecisions = [58, 31, 2];
const cancelledDecisions = [54, 37, 20, 4];
const consultationDecisions = [58, 37, 22];
const answeredDecisions = Array.from({ length: 60 }, (_, i) => 60 - i).filter(
  (number) => !pendingDecisions.includes(number) && !cancelledDecisions.includes(number),
);

function seedConsultation(host: Awaited<ReturnType<typeof startHost>>, requesterId: string, number: number) {
  const pending = pendingDecisions.includes(number);
  const cancelled = cancelledDecisions.includes(number);
  const createdAt = new Date().toISOString();
  host.store.consultations.create(
    {
      requester: "Mira",
      requesterId,
      task: 1,
      title: historyTitle(number),
      phase: pending ? "awaiting_decision" : cancelled ? "cancelled" : "complete",
      participants: [{ id: requesterId, name: "Mira" }],
      judgments: [{ participantId: requesterId, recommendation: "Proceed", rationale: "Less work" }],
      reviews: [],
      decisionReviews: [],
      elicitationId: null,
      askHuman: true,
      decision: pending || cancelled ? null : "Proceed after review",
      reviewDecision: true,
      createdAt,
      resolvedAt: pending ? null : createdAt,
    },
    requesterId,
    [],
  );
  return createdAt;
}

function seedElicitation(host: Awaited<ReturnType<typeof startHost>>, requesterId: string, number: number) {
  const record = host.store.elicitations.create(requesterId, number > 20 ? (number % 2 === 0 ? 1 : 2) : null, {
    title: historyTitle(number),
    description: `Detailed rationale for record ${number}`,
    fields: [{ kind: "text", id: "why", label: "Rationale" }],
  });
  if (cancelledDecisions.includes(number)) host.store.elicitations.cancel(record.id);
  else if (!pendingDecisions.includes(number)) {
    host.store.elicitations.answer(record.id, { why: `Recorded explanation ${number}` });
  }
  return record.createdAt;
}

async function seedDecisionHistory(host: Awaited<ReturnType<typeof startHost>>) {
  // Seed durable records directly; the functional tests above exercise the real decision lifecycle.
  await host.stopTrajectory("Mira");
  const requesterId = host.store.requireTrajectory("Mira").id;
  await host.call(null, "task_create", { title: "Release" });
  await host.call(null, "task_create", { title: "Maintenance" });
  for (let number = 1; number <= 60; number++) {
    const createdAt = consultationDecisions.includes(number)
      ? seedConsultation(host, requesterId, number)
      : seedElicitation(host, requesterId, number);
    // Distinct creation times make the expected order independent of the timestamp tie-breaker.
    await until(() => Date.now() > Date.parse(createdAt), `clock advanced after record ${number}`);
  }
}

async function expectDecisionPage(cards: Locator, numbers: number[]) {
  const expected = numbers.map(historyTitle);
  let actual: (string | undefined)[] = [];
  await until(
    async () => {
      actual = (await cards.allTextContents()).map((text) => /Decision \d\d/.exec(text)?.[0]);
      return actual.join("|") === expected.join("|");
    },
    `decision page containing ${expected.join(", ")}`,
  );
  assert.deepEqual(actual, expected);
}

test("decision history keeps mixed records compact, orders open items first, and searches and pages the full history", async () => {
  const host = await startHost(tempDir("decisions-browser-state-"), tempDir("decisions-browser-work-"), fauxProvider());
  await seedDecisionHistory(host);
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  const decisions = page.getByRole("button", { name: "Decisions 60" });
  await decisions.click();
  const history = page.getByRole("dialog", { name: "Decision history" });
  await history.getByRole("heading", { name: "Decision history" }).waitFor();
  const cards = history.locator(".collaborative-decision");
  const details = history.locator(".decision-card-body");
  const status = history.getByRole("combobox", { name: /^Status/ });
  const type = history.getByRole("combobox", { name: /^Type/ });
  const task = history.getByRole("combobox", { name: /^Task/ });
  const search = history.getByLabel("Search decisions", { exact: true });
  const next = history.getByRole("button", { name: "Next page" });
  const previous = history.getByRole("button", { name: "Previous page" });
  const ordered = [
    ...pendingDecisions,
    ...Array.from({ length: 60 }, (_, i) => 60 - i).filter((n) => !pendingDecisions.includes(n)),
  ];
  await expectDecisionPage(cards, ordered.slice(0, 25));
  assert.equal(await details.count(), 0, "even pending records have no mounted body until expanded");
  assert.equal(await history.getByText("Recorded explanation 60", { exact: true }).count(), 0);
  await cards
    .filter({ hasText: historyTitle(60) })
    .getByRole("button", { name: /Show details|View deliberation/ })
    .click();
  await history.getByText("Recorded explanation 60", { exact: true }).waitFor();
  assert.equal(await details.count(), 1);
  await cards
    .filter({ hasText: historyTitle(60) })
    .getByRole("button", { name: "Hide details" })
    .click();
  await details.waitFor({ state: "detached" });

  await next.click();
  await expectDecisionPage(cards, ordered.slice(25, 50));
  await next.click();
  await expectDecisionPage(cards, ordered.slice(50));
  await previous.click();
  await expectDecisionPage(cards, ordered.slice(25, 50));
  assert.equal(await details.count(), 0);

  // Search should reset pagination and find a matching record outside the current page,
  // including text belonging to a body that has never been mounted.
  await search.fill("DECISION 01");
  await expectDecisionPage(cards, [1]);
  await search.fill("detailed rationale for record 59");
  await expectDecisionPage(cards, [59]);
  await search.fill("recorded explanation 1");
  await expectDecisionPage(cards, [19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 1]);
  assert.equal(await details.count(), 0);
  await search.fill("");
  await expectDecisionPage(cards, ordered.slice(0, 25));

  await status.selectOption("pending");
  await expectDecisionPage(cards, pendingDecisions);
  await type.selectOption("consultation");
  await expectDecisionPage(cards, [58]);
  await cards
    .filter({ hasText: historyTitle(58) })
    .getByRole("button", { name: "Review & decide" })
    .click();
  await details.getByRole("button", { name: "Record decision" }).waitFor();
  await status.selectOption("cancelled");
  await expectDecisionPage(cards, [37]);
  await status.selectOption("answered");
  await expectDecisionPage(cards, [22]);
  await status.selectOption("all");
  await type.selectOption("all");
  await expectDecisionPage(cards, ordered.slice(0, 25));
  await task.selectOption("none");
  await expectDecisionPage(
    cards,
    ordered.filter((n) => n <= 20),
  );
  await task.selectOption("2");
  await expectDecisionPage(
    cards,
    ordered.filter((n) => n > 20 && n % 2 === 1 && n !== 37),
  );
  await task.selectOption("1");
  await status.selectOption("answered");
  await expectDecisionPage(
    cards,
    answeredDecisions.filter((n) => n > 20 && n % 2 === 0),
  );
  await history.getByRole("button", { name: /Close/ }).click();
  await history.waitFor({ state: "hidden" });

  // Pending decisions are directly actionable inside the history reader, not in a nested modal.
  await decisions.click();
  const pendingConsultation = cards.filter({ hasText: historyTitle(58) });
  await pendingConsultation.getByRole("button", { name: "Review & decide" }).click();
  await pendingConsultation.getByLabel("Your decision", { exact: true }).waitFor();
  await pendingConsultation.getByRole("button", { name: "Hide details" }).click();
  const pendingElicitation = cards.filter({ hasText: historyTitle(31) });
  await pendingElicitation.getByRole("button", { name: "Review & decide" }).click();
  const answer = "A human can edit this form";
  await pendingElicitation.getByRole("textbox", { name: "Rationale", exact: true }).fill(answer);
  assert.equal(await page.locator("dialog.sheet[open]").count(), 0);
  assert.equal(await history.isVisible(), true);
  await pendingElicitation.getByRole("button", { name: "Submit answer" }).click();
  await pendingElicitation.getByText(answer, { exact: true }).waitFor();
  await status.selectOption("pending");
  await expectDecisionPage(
    cards,
    pendingDecisions.filter((n) => n !== 31),
  );
});
