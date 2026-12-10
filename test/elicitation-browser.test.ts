import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, fauxProvider, type FauxResponseFactory } from "@earendil-works/pi-ai";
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
  const page = await browser.newPage();
  await page.goto(server.launch());
  const need = page.locator("nav .need", { hasText: "Release decision" });
  await need.waitFor();
  await page.reload();
  await need.click();
  const sheet = page.locator("dialog.sheet[open]");
  await sheet.getByRole("heading", { name: spec.title }).waitFor();
  assert.equal(await sheet.getByLabel("Reason", { exact: true }).inputValue(), "Default reason");
  await sheet.getByLabel("Reason", { exact: true }).fill("Ship in stages");
  await sheet.getByLabel("Enabled", { exact: true }).selectOption("false");
  await sheet.getByLabel("Amount", { exact: true }).fill("0");
  const plan = sheet.getByRole("group", { name: "Plan", exact: true });
  assert.equal(
    await plan.getByRole("radio", { name: /Alpha/ }).isChecked(),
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
  assert.equal(host.state().elicitations![0]?.status, "pending");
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
  assert.deepEqual(host.state().elicitations![0]?.answer, expected);
  await sheet.getByRole("button", { name: /Close/ }).click();
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  await page.getByRole("region", { name: "Elicitations" }).locator("summary", { hasText: spec.title }).click();
  await page.locator(".elicit-recorded-fields", { hasText: "Ship in stages" }).waitFor();
  assert.match(await page.locator(".elicit-recorded-fields").innerText(), /Beta → Alpha/);
  assert.match(await page.locator(".elicit-recorded-fields").innerText(), /Not answered/);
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
  await until(() => host.state().consultations?.[0]?.phase === "awaiting_decision", "consultation ready");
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
  await until(() => host.state().consultations?.[0]?.phase === "complete", "post-decision review");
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
  await host.call(null, "consult", { task: 1, title: "Independent review", reviewDecision: true });
  await until(() => host.state().consultations?.[0]?.phase === "awaiting_decision", "standalone advice ready");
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
  await until(() => host.state().consultations?.[0]?.phase === "complete", "decision reviewed");
  assert.equal(host.state().consultations?.[0]?.decision, "Proceed with Alpha");
  await sheet.getByRole("button", { name: /Close/ }).click();
  await page.goto(`${server.url}task/1`);
  const history = page.getByRole("region", { name: "Consultations" });
  await history.locator("summary", { hasText: "Independent review" }).click();
  await history.getByText("Proceed with Alpha", { exact: true }).waitFor();
});
