import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Supervision } from "../src/browser-contract.ts";
import { operationPath } from "../src/core/operation-names.ts";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { seedConsultation } from "./legacy-consultation.ts";
import type { Consultation } from "../src/core/consultation.ts";
import type { Elicitation } from "../src/core/elicitation.ts";
import { humanToken, launchBrowser, serve, startHost, tempDir, until } from "./harness.ts";

// Deliberately use the same display label. Neither authority nor history depends on it.
const alex = { id: "alex", name: "A" };
const sam = { id: "sam", name: "A" };
const spec = { title: "Plan", fields: [{ id: "plan", kind: "text" as const, label: "What next?" }] };
const target = "person:sam";
const decision = { id: 1, answer: { plan: "From: person:alex" } };

type Server = Awaited<ReturnType<typeof serve>>;
async function viewer(server: Server, id: string) {
  const token = await humanToken({ url: server.url, launch: () => server.launch(undefined, id) });
  const headers = { authorization: `Bearer ${token}`, accept: "application/json" };
  async function request(path: string, body?: unknown) {
    const init = body === undefined ? {} : { method: "POST", body: JSON.stringify(body) };
    return fetch(`${server.url}api/${path}`, { headers, ...init });
  }
  return {
    request,
    async read<T>(path: string) {
      const response = await request(path);
      assert.equal(response.status, 200);
      return (await response.json()) as T;
    },
    async post(op: string, body: unknown) {
      const response = await request(
        op === "dismiss" ? "needs/dismiss" : operationPath(op).slice("/api/".length),
        body,
      );
      await response.text();
      return response.ok;
    },
  };
}

async function setup(work = tempDir("named-work-"), state = tempDir("named-state-"), name = "A") {
  const path = join(work, "people.json");
  writeFileSync(
    path,
    JSON.stringify({
      users: [
        { ...alex, role: "owner" },
        { ...sam, name },
      ],
    }),
  );
  const faux = fauxProvider();
  const evidence: string[] = [];
  faux.setResponses(
    Array.from({ length: 24 }, () => (context) => {
      evidence.push(JSON.stringify(context));
      return fauxAssistantMessage(
        JSON.stringify({ recommendation: "Plan", rationale: "Safe", answer: { plan: "Plan" } }),
      );
    }),
  );
  const before = process.env.APPLE_PI_USERS_FILE;
  process.env.APPLE_PI_USERS_FILE = path;
  try {
    const host = await startHost(state, work, faux);
    const server = await serve(host, 0, () => {});
    const owner = await viewer(server, alex.id);
    const member = await viewer(server, sam.id);
    return { host, server, work, state, owner, member, evidence };
  } finally {
    if (before === undefined) delete process.env.APPLE_PI_USERS_FILE;
    else process.env.APPLE_PI_USERS_FILE = before;
  }
}

test("only the owner can request and inspect Supervisor reviews", async () => {
  const { host, owner, member } = await setup();
  const agent = host.store.requireTrajectory("Mira").id;
  assert.equal((await member.request("supervisor")).status, 403);
  assert.equal((await member.request("supervisor", {})).status, 403);
  assert.equal((await member.request(`supervisor/${agent}`, {})).status, 403);
  assert.deepEqual((await owner.read<Supervision>("supervisor")).reviews, []);
  assert.equal((await owner.request(`supervisor/${agent}`, {})).status, 200);
  const report = await until(async () => {
    const { reviews } = await owner.read<Supervision>(`supervisor?agent=${agent}`);
    return reviews.find((r) => r.status === "reported");
  }, "owner reads scoped report");
  assert.equal(report.agent, agent);
  assert.equal(report.trigger, "manual");
  assert.match(report.body!, /recommendation/);
  const path = `supervisor?id=${encodeURIComponent(report.id)}`;
  assert.deepEqual((await owner.read<Supervision>(path)).reviews, [report]);
  assert.equal((await member.request(path)).status, 403);
});

test("directed forms bind the session on every action and preserve author through restart and label changes", async () => {
  const { host, server, work, state, owner, member, evidence } = await setup();
  await assert.rejects(host.call("Mira", "elicit", { ...spec, to: "person:unknown" }), /recipient/);
  await host.call("Mira", "elicit", { ...spec, to: target });
  assert.deepEqual(host.state().elicitations?.[0]?.targetPerson, sam);
  assert.equal(host.state().attention.at(-1)?.personId, sam.id);
  assert.equal(await owner.post("elicitation_answer", decision), false);
  assert.equal(await owner.post("elicitation_cancel", { id: 1 }), false);
  assert.equal(await owner.post("dismiss", { key: "elicitation:1" }), false);
  assert.equal(await member.post("elicitation_answer", decision), true);
  assert.equal(await member.post("elicitation_answer", decision), false);
  await until(
    () => evidence.some((wire) => wire.includes("Elicitation 1 answered (person:sam")),
    "agent sees the actual person",
  );
  await server.close();
  await host.stop();
  const next = await setup(work, state, "Renamed");
  const { record } = await next.member.read<{ record: Elicitation }>("decisions/elicitation/1");
  assert.deepEqual(record.targetPerson, sam);
  assert.deepEqual(record.resolvedBy, sam);
  assert.deepEqual(record.answer, decision.answer);
  assert.equal(await next.member.post("elicitation_cancel", { id: 1 }), false);
});

test("two signed-in humans racing a shared decision produce one outcome and one notification", async () => {
  const { host, owner, member, evidence } = await setup();
  await host.call("Mira", "elicit", spec);
  const results = await Promise.all([
    owner.post("elicitation_answer", decision),
    member.post("elicitation_cancel", { id: 1 }),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  const { record } = await owner.read<{ record: Elicitation }>("decisions/elicitation/1");
  assert.deepEqual(record.resolvedBy, results[0] ? alex : sam);
  assert.equal(record.status, results[0] ? "answered" : "cancelled");
  await until(() => evidence.length > 0, "requester notification");
  assert.equal(evidence[0]!.match(/Elicitation 1 (answered|cancelled) \(person:/g)?.length, 1);
  await host.call("Mira", "elicit", { ...spec, to: target });
  assert.equal(await member.post("dismiss", { key: "elicitation:2" }), true);
  const dismissed = await owner.read<{ record: Elicitation }>("decisions/elicitation/2");
  assert.deepEqual(dismissed.record.resolvedBy, sam);
  assert.equal(dismissed.record.dismissed, true);
});

test("directed legacy consultations retain authority on linked forms and standalone decisions", async () => {
  const { host, owner, member } = await setup();
  await host.call(null, "task_create", { title: "Decision" });
  await host.call("Mira", "task_join", { task: 1 });
  const question = { task: 1, title: "Plan", targetPerson: sam };
  seedConsultation(host, null, { ...question, elicitation: spec, requestedBy: alex });
  const waiting = (id: number) =>
    until(
      () => host.state().consultations?.some((c) => c.id === id && c.phase === "awaiting_decision"),
      "decision ready",
    );
  const read = async (id: number) =>
    (await member.read<{ record: Consultation }>(`decisions/consultation/${id}`)).record;
  await waiting(1);
  assert.deepEqual((await read(1)).requestedBy, alex);
  assert.deepEqual(host.state().elicitations?.[0]?.targetPerson, sam);
  const followup = { id: 1, fieldId: "plan", question: "Why?", kind: "clarification" };
  assert.equal(await owner.post("consultation_followup", followup), false);
  assert.equal(await owner.post("consultation_cancel", { id: 1 }), false);
  assert.equal(await owner.post("dismiss", { key: "consultation:1" }), false);
  assert.equal(await owner.post("dismiss", { key: "elicitation:1" }), false);
  assert.equal(await owner.post("elicitation_answer", decision), false);
  assert.equal(await member.post("consultation_followup", followup), false);
  assert.equal(await member.post("elicitation_answer", decision), true);
  assert.deepEqual((await read(1)).resolvedBy, sam);
  seedConsultation(host, "Mira", { ...question, reviewDecision: true });
  await waiting(2);
  const standalone = { id: 2, decision: "Proceed" };
  assert.equal(await owner.post("consultation_decide", standalone), false);
  assert.equal(await member.post("consultation_decide", standalone), true);
  assert.equal(await member.post("consultation_decide", standalone), false);
  assert.equal(await member.post("consultation_cancel", { id: 2 }), false);
  assert.deepEqual((await read(2)).resolvedBy, sam);
});

test("a generated Choice keeps the original human reference and a separate durable session author", async () => {
  const { host, work, owner, member } = await setup();
  await host.call(null, "task_create", { title: "View", path: work });
  const path = join(work, "instruments", "pick.json");
  mkdirSync(join(work, "instruments"));
  copyFileSync(join(import.meta.dirname, "../src/instruments/example.json"), path);
  const file = await owner.request(`file?path=${encodeURIComponent(path)}`);
  assert.equal(file.status, 200);
  const revision = file.headers.get("x-revision");
  assert.ok(revision);
  const choice = { path, option: "A", revision };
  assert.equal((await member.request("choices", choice)).status, 403);
  assert.equal((await owner.request("choices", choice)).status, 200);
  assert.equal((await owner.request("choices", choice)).status, 200);
  const { links } = await member.read<ReturnType<typeof host.store.mentions>>(
    `mentions?text=${encodeURIComponent(path)}`,
  );
  const choices = links.filter((l) => l.relation === "chose");
  assert.equal(choices.length, 1);
  assert.equal(choices[0]!.from_ref, "human");
  assert.equal(choices[0]!.person_id, alex.id);
  assert.equal(choices[0]!.person_name, alex.name);
  const readback = await owner.read<{ person_id: string }[]>(`choices?view=${encodeURIComponent(path)}`);
  assert.equal(readback[0]?.person_id, alex.id);
});

test("Needs you is personal, while decision history and the actual signer's name are shared", async () => {
  const { host, server } = await setup();
  await host.call("Mira", "elicit", { ...spec, to: target });
  const browser = await launchBrowser();
  const owner = await browser.newPage();
  const member = await browser.newPage();
  const record = new URL(server.launch(undefined, "alex"));
  record.pathname = "/agent/Mira";
  await Promise.all([owner.goto(record.href), member.goto(server.launch(undefined, "sam"))]);
  owner.setDefaultTimeout(10000);
  member.setDefaultTimeout(10000);
  await owner.getByRole("button", { name: "Decisions 1" }).click();
  const history = owner.getByRole("dialog", { name: "Decision history" });
  await history.getByText("For A (person:sam)").waitFor();
  await history.getByRole("button", { name: /Show details/ }).click();
  await history.getByRole("heading", { name: "What next?", exact: true }).waitFor();
  assert.equal(await owner.locator("nav .need").count(), 0);
  assert.equal(await history.getByRole("button", { name: "Submit answer" }).count(), 0);
  await member.locator("nav .need", { hasText: "Plan" }).click();
  const sheet = member.locator("dialog.sheet[open]");
  await sheet.getByRole("textbox", { name: "What next?", exact: true }).fill("Proceed");
  await sheet.getByRole("button", { name: "Submit answer" }).click();
  await history.getByText("Recorded by A (person:sam)").waitFor();
  await history.getByText("Proceed", { exact: true }).waitFor();
});

test("a member may cancel a shared legacy decision but not one directed to someone else", async () => {
  const { host, member, owner } = await setup();
  await host.call(null, "task_create", { title: "Decision" });
  await host.call("Mira", "task_join", { task: 1 });
  seedConsultation(host, "Mira", { task: 1, title: "Directed decision", targetPerson: alex });
  seedConsultation(host, "Mira", { task: 1, title: "Shared decision" });
  assert.equal(await member.post("consultation_cancel", { id: 1 }), false);
  assert.equal(await owner.post("consultation_cancel", { id: 1 }), true);
  assert.equal(await member.post("consultation_cancel", { id: 2 }), true);
  assert.deepEqual((await owner.read<{ record: Consultation }>("decisions/consultation/2")).record.resolvedBy, sam);
});

test("people can weigh in without acquiring authority, forging another signer or answering", async () => {
  const { host, member, owner } = await setup();
  await host.call("Mira", "elicit", { ...spec, to: target });
  const input = { id: 1, revision: 1, body: "Try a canary", answer: { plan: "Canary" } };
  assert.equal(await member.post("decision_contribute", { ...input, author: alex }), false);
  assert.equal(await owner.post("decision_contribute", input), true);
  assert.equal(await member.post("decision_contribute", { ...input, body: "Wait for QA" }), true);
  assert.equal(await owner.post("elicitation_answer", decision), false);
  const { record } = await owner.read<{ record: Elicitation }>("decisions/elicitation/1");
  assert.deepEqual(
    record.room?.contributions.map((c) => c.author),
    [
      { kind: "person", ...alex },
      { kind: "person", ...sam },
    ],
  );
  assert.equal(record.answer, null);
  assert.equal(record.status, "pending");
  assert.equal(record.resolvedBy, undefined);
  assert.equal(await member.post("elicitation_answer", decision), true);
  assert.equal(await owner.post("decision_contribute", input), false);
});

test("an invited member can suggest values from Needs you without taking the decision", async () => {
  const { host, server } = await setup();
  await host.call("Mira", "observe", { body: "The smaller trial met the budget." });
  await host.call("Mira", "elicit", { ...spec, to: "person:alex" });
  const browser = await launchBrowser();
  const owner = await browser.newPage();
  const member = await browser.newPage();
  owner.setDefaultTimeout(10000);
  member.setDefaultTimeout(10000);
  await Promise.all([owner.goto(server.launch(undefined, "alex")), member.goto(server.launch(undefined, "sam"))]);
  await owner.locator("nav .need", { hasText: "Plan" }).click();
  const ownerRoom = owner.locator("dialog.sheet[open] .decision-voices");
  await ownerRoom.getByRole("button", { name: "Invite", exact: true }).click();
  await ownerRoom.getByRole("button", { name: "Invite to this decision" }).click();
  await owner.getByRole("option", { name: "A · person:sam", exact: true }).waitFor();
  assert.equal(await owner.getByRole("option", { name: "A · person:alex", exact: true }).count(), 0);
  await owner.getByRole("option", { name: "A · person:sam", exact: true }).click();
  await ownerRoom.getByLabel("Invitation message").fill("What would you change?");
  await ownerRoom.getByRole("button", { name: "Send invitation" }).click();
  await member.locator("nav .need", { hasText: "Weigh in" }).click();
  const sheet = member.locator("dialog.sheet[open]");
  await sheet.getByText("What would you change?", { exact: true }).waitFor();
  assert.equal(await sheet.getByRole("button", { name: /Submit answer|Cancel decision|Dismiss/ }).count(), 0);
  await sheet.getByRole("textbox", { name: "What next?", exact: true }).fill("Test first");
  await sheet.getByRole("button", { name: "Add perspective" }).click();
  await sheet.getByLabel("Your perspective").fill("Use a smaller trial.");
  const evidence = sheet.getByRole("combobox", { name: "Search evidence" });
  await evidence.fill("budget");
  await sheet.getByRole("option", { name: /smaller trial met/ }).click();
  await sheet.getByText("Attach draft values").click();
  await sheet.getByRole("button", { name: "Post perspective" }).click();
  await ownerRoom.getByText("Use a smaller trial.", { exact: true }).waitFor();
  await member.locator("nav .need", { hasText: "Weigh in" }).waitFor({ state: "detached" });
  const room = host.store.rooms.get(1);
  assert.deepEqual(room.invitations[0]?.to, { kind: "person", ...sam });
  assert.deepEqual(room.contributions[0]?.author, { kind: "person", ...sam });
  assert.deepEqual(room.contributions[0]?.refs, ["observation:1"]);
  assert.deepEqual(room.contributions[0]?.answer, { plan: "Test first" });
  assert.equal(host.store.elicitations.get(1).status, "pending");
});
