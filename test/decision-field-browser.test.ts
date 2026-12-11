import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, type FauxResponseFactory } from "@earendil-works/pi-ai";
import type { Locator } from "playwright-core";
import type { ElicitationSpec } from "../src/core/elicitation.ts";
import { launchBrowser, serve, startHost, tempDir, until } from "./harness.ts";

const options = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
];
const spec: ElicitationSpec = {
  title: "Rollout plan",
  fields: [
    { id: "plan", kind: "choice", label: "Plan", options },
    { id: "enabled", kind: "boolean", label: "Enabled" },
    { id: "amount", kind: "number", label: "Amount" },
    { id: "bundle", kind: "multi_choice", label: "Bundle", options, min: 0 },
    { id: "order", kind: "ranked_choice", label: "Ranking", options },
    { id: "memo", kind: "text", label: "Memo" },
  ],
};

function advice(mira: boolean) {
  return {
    recommendation: mira ? "Alpha rollout" : "Beta rollout",
    rationale: "Overall reason",
    answer: {
      plan: mira ? "a" : "b",
      enabled: mira,
      ...(mira ? { amount: 12 } : {}),
      bundle: mira ? ["a", "b"] : [],
      order: mira ? ["a", "b"] : ["b", "a"],
      memo: mira ? "Staged launch" : "Full launch",
    },
    fieldAdvice: {
      plan: { rationale: "Release-specific reason", dissent: "Unresolved timing risk", confidence: "medium" },
      ...(!mira ? { amount: { abstain: true, abstentionReason: "Not enough measurements" } } : {}),
    },
  };
}

function provider(gate: Promise<void>) {
  const faux = fauxProvider();
  const respond: FauxResponseFactory = async (context) => {
    faux.appendResponses([respond]);
    const wire = JSON.stringify(context);
    if (wire.includes("Answer the human's focused follow-up")) {
      await gate;
      return fauxAssistantMessage(
        JSON.stringify({
          recommendation: "Clarification",
          rationale: "Timing evidence clarified",
          fieldAdvice: { plan: { rationale: "Measured timing supports Beta" } },
        }),
      );
    }
    return fauxAssistantMessage(JSON.stringify(advice(wire.includes("branch of participant Mira"))));
  };
  faux.setResponses([respond, respond, respond, respond]);
  return faux;
}

const field = (container: Locator, name: string) => container.getByRole("region", { name, exact: true });

async function verifyComparisons(sheet: Locator) {
  const choice = field(sheet, "Plan");
  assert.match(await choice.locator(".df-options").innerText(), /Alpha\s+Mira[\s\S]*Beta\s+Kit/);
  assert.match(await field(sheet, "Enabled").locator(".df-sides").innerText(), /Yes\s+Mira[\s\S]*No\s+Kit/);
  const amount = field(sheet, "Amount");
  assert.match(await amount.locator(".df-numeric").innerText(), /Mira\s+12/);
  await amount.locator(".df-participant", { hasText: "Kit" }).locator(":scope > summary").click();
  await amount.getByText("Not enough measurements", { exact: true }).first().waitFor();
  assert.match(await amount.locator(".df-participant[open]").innerText(), /Abstained/);
  assert.match(await field(sheet, "Bundle").locator(".df-options").innerText(), /None\s+Kit/);
  assert.match(await field(sheet, "Ranking").getByRole("table").innerText(), /Alpha\s+Beta[\s\S]*Beta\s+Alpha/);
  assert.match(await field(sheet, "Memo").locator(".df-proposals").innerText(), /Staged launch[\s\S]*Full launch/);
  await choice.getByText("Unresolved timing risk", { exact: true }).first().waitFor();
}

async function checkCompact(card: Locator) {
  const plan = field(card, "Plan");
  await plan.locator(".df-quick-summary").waitFor();
  assert.equal(await plan.locator(".df-question-detail[open]").count(), 0);
  const objection = plan.locator(".df-objections").getByText("Unresolved timing risk", { exact: true });
  assert.equal(await objection.count(), 2);
  await objection.first().waitFor();
  await plan.locator(".df-question-detail > summary").click();
  assert.equal(await plan.locator(".df-objections").count(), 1);
  await objection.first().waitFor();
}

async function followup(sheet: Locator) {
  const plan = field(sheet, "Plan");
  await plan.getByRole("radio", { name: "Alpha", exact: true }).check();
  await plan.getByRole("button", { name: "Ask follow-up" }).click();
  await plan.getByLabel("Follow-up question", { exact: true }).fill("What timing evidence supports Beta?");
  await plan.getByRole("checkbox", { name: "Mira", exact: true }).uncheck();
  await plan.getByRole("button", { name: "Send request" }).click();
  await sheet.getByText("Follow-up in progress. Your draft is kept; submit after the replies arrive.").waitFor();
  assert.equal(await sheet.getByRole("button", { name: "Submit answer" }).isDisabled(), true);
}

test("collaborative questions render typed comparisons, compact dissent and a targeted follow-up without committing a draft", async () => {
  const gate = Promise.withResolvers<void>();
  const host = await startHost(tempDir("field-browser-state-"), tempDir("field-browser-work-"), provider(gate.promise));
  await host.call(null, "task_create", { title: "Rollout" });
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Mira", "task_join", { task: 1 });
  await host.call("Kit", "task_join", { task: 1 });
  await host.call("Mira", "consult", { task: 1, title: "Collaborative rollout", elicitation: spec });
  const record = () => host.store.consultations.get(1);
  await until(() => record().phase === "awaiting_decision", "typed advice ready");
  const browser = await launchBrowser();
  const server = await serve(host, 0, () => {});
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  await page.getByRole("button", { name: "Decisions 1" }).click();
  const history = page.getByRole("dialog", { name: "Decision history" });
  const card = history.locator(".collaborative-decision");
  await card.getByRole("button", { name: "Review & decide" }).click();
  await checkCompact(card);
  await history.getByRole("button", { name: /Close/ }).click();
  await page.locator("nav .need", { hasText: spec.title }).click();
  const sheet = page.locator("dialog.sheet[open]");
  await field(sheet, "Plan").locator(".df-options").waitFor();
  if (process.env.DECISION_FIELD_SCREENSHOT)
    await page.screenshot({ path: process.env.DECISION_FIELD_SCREENSHOT, animations: "disabled" });
  await verifyComparisons(sheet);
  try {
    await followup(sheet);
    assert.equal(record().decision, null);
    assert.equal(host.store.elicitations.get(record().elicitationId!).status, "pending");
    const kit = record().participants.find((p) => p.name === "Kit")!;
    assert.deepEqual(record().followups?.[0]?.participantIds, [kit.id]);
  } finally {
    gate.resolve();
  }
  await until(() => record().followups?.[0]?.status === "complete", "targeted follow-up sealed");
  const plan = field(sheet, "Plan");
  await plan.getByText("Clarification #1 · complete", { exact: true }).waitFor({ state: "attached" });
  assert.equal(await plan.getByRole("radio", { name: "Alpha", exact: true }).isChecked(), true);
  assert.equal(record().decision, null);
});
