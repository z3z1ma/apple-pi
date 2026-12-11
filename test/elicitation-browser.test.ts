import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, type FauxResponseFactory } from "@earendil-works/pi-ai";
import type { Locator } from "playwright-core";
import type { ElicitationSpec } from "../src/core/elicitation.ts";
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
  const reason = sheet.getByLabel("Reason", { exact: true });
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
  const amount = sheet.getByLabel("Amount", { exact: true });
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
  await decisionHistory.locator("summary", { hasText: spec.title }).click();
  await page.locator(".elicit-recorded-fields", { hasText: "Ship in stages" }).waitFor();
  assert.match(await page.locator(".elicit-recorded-fields").innerText(), /Beta → Alpha/);
  assert.match(await page.locator(".elicit-recorded-fields").innerText(), /Not answered/);
  await decisionHistory.getByRole("button", { name: /Close/ }).click();
  await decisionHistory.waitFor({ state: "hidden" });
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await decisions.click();
  await decisionHistory.locator("summary", { hasText: spec.title }).click();
  await decisionHistory.getByText("Ship in stages", { exact: true }).waitFor();
  const bounds = await decisionHistory.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 844);
  await page.keyboard.press("Escape");
  await decisionHistory.waitFor({ state: "hidden" });
});

function consultationProvider() {
  const faux = fauxProvider();
  const respond: FauxResponseFactory = async (context) => {
    faux.appendResponses([respond]);
    const wire = JSON.stringify(context);
    const mira = wire.includes("branch of participant Mira");
    const post = wire.includes("Review the human");
    return fauxAssistantMessage(
      JSON.stringify({
        recommendation: mira ? "Alpha" : "Beta",
        rationale: mira ? "Less work" : "Longterm support",
        answer: { plan: mira ? "a" : "b" },
        dissent: post ? "Risk remains after decision" : "Keep minority view",
      }),
    );
  };
  faux.setResponses([respond, respond, respond, respond]);
  return faux;
}

test("linked consultation advice and tied votes appear beside the form; task record keeps post-decision dissent", async () => {
  const host = await startHost(
    tempDir("consult-browser-state-"),
    tempDir("consult-browser-work-"),
    consultationProvider(),
  );
  await host.call(null, "task_create", { title: "Release task" });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call("Kit", "task_join", { task: 1 });
  const elicitation: ElicitationSpec = {
    title: "Choose release",
    fields: [{ id: "plan", label: "Plan", kind: "choice", options }],
  };
  await host.call(null, "consult", { task: 1, title: "Release review", elicitation, reviewDecision: true });
  await until(() => host.store.consultations.get(1).phase === "awaiting_decision", "consultation ready");
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage();
  await page.goto(server.launch());
  const need = page.locator("nav .need", { hasText: elicitation.title });
  await need.click();
  const sheet = page.locator("dialog.sheet[open]");
  await sheet.getByText("Independent judgments", { exact: true }).waitFor();
  await sheet.getByText("Peer review", { exact: true }).waitFor();
  assert.match(await sheet.locator(".consult-votes").first().innerText(), /1 · Alpha[\s\S]*1 · Beta/);
  await sheet.locator(".consult-opinions summary").first().click();
  assert.match(await sheet.locator(".consult-evidence").innerText(), /Keep minority view/);
  await sheet.getByRole("radio", { name: "Beta", exact: true }).check();
  await sheet.getByRole("button", { name: "Submit answer" }).click();
  await need.waitFor({ state: "detached" });
  await until(() => host.store.consultations.get(1).phase === "complete", "post-decision review");
  await sheet.getByRole("button", { name: /Close/ }).click();
  await page.goto(`${server.url}task/1`);
  const history = page.getByRole("region", { name: "Consultations" });
  await history.locator("summary", { hasText: "Release review" }).click();
  await history.getByText("Post-decision review", { exact: true }).waitFor();
  assert.match(await history.innerText(), /Risk remains after decision/);
  assert.match(await history.innerText(), /Recorded decision/i);
});

test("standalone review requests a decision through Needs you and retains it after answering", async () => {
  const host = await startHost(
    tempDir("consult-standalone-state-"),
    tempDir("consult-standalone-work-"),
    consultationProvider(),
  );
  await host.call(null, "task_create", { title: "Plan task" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call("Mira", "consult", { task: 1, title: "Independent review", reviewDecision: true });
  await until(() => host.store.consultations.get(1).phase === "awaiting_decision", "standalone advice ready");
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage();
  await page.goto(server.launch());
  const need = page.locator('nav .need[data-kind="Decide"]', { hasText: "Independent review" });
  await need.click();
  const sheet = page.locator("dialog.sheet[open]");
  await sheet.getByLabel("Your decision (the participants will review it)").fill("Proceed with Alpha");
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
  await decisionHistory.locator("summary", { hasText: "Independent review" }).click();
  await decisionHistory.getByText("Proceed with Alpha", { exact: true }).waitFor();
  await decisionHistory.getByRole("button", { name: /Close/ }).click();
  await decisionHistory.waitFor({ state: "hidden" });
  await page.goto(`${server.url}task/1`);
  const history = page.getByRole("region", { name: "Consultations" });
  await history.locator("summary", { hasText: "Independent review" }).click();
  await history.getByText("Proceed with Alpha", { exact: true }).waitFor();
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

async function expectDecisionPage(summaries: Locator, numbers: number[]) {
  const expected = numbers.map(historyTitle);
  let actual: (string | undefined)[] = [];
  await until(
    async () => {
      actual = (await summaries.allTextContents()).map((text) => /Decision \d\d/.exec(text)?.[0]);
      return actual.join("|") === expected.join("|");
    },
    `decision page containing ${expected.join(", ")}`,
  );
  assert.deepEqual(actual, expected);
}

test("decision history keeps mixed records compact, orders open items first, and searches and pages the full history", async () => {
  const host = await startHost(
    tempDir("decisions-browser-state-"),
    tempDir("decisions-browser-work-"),
    consultationProvider(),
  );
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
  const summaries = history.locator(".decision-row > summary");
  const details = history.locator(".decision-detail");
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
  await expectDecisionPage(summaries, ordered.slice(0, 25));
  assert.equal(await details.count(), 0, "even pending records have no mounted body until expanded");
  assert.equal(await history.getByText("Recorded explanation 60", { exact: true }).count(), 0);
  await summaries.filter({ hasText: historyTitle(60) }).click();
  await history.getByText("Recorded explanation 60", { exact: true }).waitFor();
  assert.equal(await details.count(), 1);
  await summaries.filter({ hasText: historyTitle(60) }).click();
  await details.waitFor({ state: "detached" });

  await next.click();
  await expectDecisionPage(summaries, ordered.slice(25, 50));
  await next.click();
  await expectDecisionPage(summaries, ordered.slice(50));
  await previous.click();
  await expectDecisionPage(summaries, ordered.slice(25, 50));
  assert.equal(await details.count(), 0);

  // Search should reset pagination and find a matching record outside the current page,
  // including text belonging to a body that has never been mounted.
  await search.fill("DECISION 01");
  await expectDecisionPage(summaries, [1]);
  await search.fill("detailed rationale for record 59");
  await expectDecisionPage(summaries, [59]);
  await search.fill("recorded explanation 1");
  await expectDecisionPage(summaries, [19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 1]);
  assert.equal(await details.count(), 0);
  await search.fill("");
  await expectDecisionPage(summaries, ordered.slice(0, 25));

  await status.selectOption("pending");
  await expectDecisionPage(summaries, pendingDecisions);
  await type.selectOption("consultation");
  await expectDecisionPage(summaries, [58]);
  await summaries.filter({ hasText: historyTitle(58) }).click();
  await details.getByRole("button", { name: "Answer" }).waitFor();
  await status.selectOption("cancelled");
  await expectDecisionPage(summaries, [37]);
  await status.selectOption("answered");
  await expectDecisionPage(summaries, [22]);
  await status.selectOption("all");
  await type.selectOption("all");
  await expectDecisionPage(summaries, ordered.slice(0, 25));
  await task.selectOption("none");
  await expectDecisionPage(
    summaries,
    ordered.filter((n) => n <= 20),
  );
  await task.selectOption("2");
  await expectDecisionPage(
    summaries,
    ordered.filter((n) => n > 20 && n % 2 === 1 && n !== 37),
  );
  await task.selectOption("1");
  await status.selectOption("answered");
  await expectDecisionPage(
    summaries,
    answeredDecisions.filter((n) => n > 20 && n % 2 === 0),
  );
  await history.getByRole("button", { name: /Close/ }).click();
  await history.waitFor({ state: "hidden" });

  // Opening a pending decision from history must leave the modal and present an actionable form.
  await decisions.click();
  await summaries.filter({ hasText: historyTitle(58) }).click();
  await details.getByRole("button", { name: "Answer" }).click();
  await history.waitFor({ state: "hidden" });
  const sheet = page.locator("dialog.sheet[open]");
  await sheet.getByLabel("Your decision (the participants will review it)").waitFor();
  await sheet.getByRole("button", { name: /Close/ }).click();
  await sheet.waitFor({ state: "hidden" });
  await decisions.click();
  await summaries.filter({ hasText: historyTitle(31) }).click();
  await details.getByRole("button", { name: "Answer" }).click();
  await history.waitFor({ state: "hidden" });
  await sheet.getByRole("heading", { name: historyTitle(31) }).waitFor();
  await sheet.getByLabel("Rationale", { exact: true }).fill("A human can edit this form");
});
