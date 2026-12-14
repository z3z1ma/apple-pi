import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBrowser, openTask, rows, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const update = { decision: "elicitation:1", kind: "implementation", body: "Enabled the pilot", refs: ["task:1"] };
async function fixture() {
  const dir = tempDir("updates-state-");
  const cwd = tempDir("updates-work-");
  const host = await startHost(dir, cwd, scriptedProvider({}).faux);
  await host.call(null, "task_create", { title: "Pilot work" });
  for (const title of ["Start pilot", "Extend pilot", "Cancelled question"]) {
    await host.call("Mira", "elicit", { title, task: 1, fields: [{ kind: "text", id: "why", label: "Why" }] });
  }
  await host.call(null, "elicitation_answer", { id: 1, answer: { why: "Collect data" } });
  await host.call(null, "elicitation_cancel", { id: 3 });
  return { host, dir, cwd };
}

test("decision updates are attributed observations; invalid reports leave no partial evidence", async () => {
  const { host, dir, cwd } = await fixture();
  const before = host.state();
  const report = (changes: Record<string, unknown>) => host.call("Mira", "decision_update", { ...update, ...changes });
  await assert.rejects(host.call(null, "decision_update", update), /trajectory/);
  for (const changes of [
    { decision: "elicitation:2" },
    { decision: "elicitation:3" },
    { decision: "consultation:1" },
    { kind: "revisited" },
    { kind: "revisited", successor: update.decision },
    { kind: "revisited", successor: "elicitation:99" },
    { kind: "revisited", successor: "elicitation:3" },
    { successor: "elicitation:2" },
    { body: "  " },
    { refs: [] },
    { refs: ["task:1", "bad ref"] },
  ])
    await assert.rejects(report(changes));
  assert.equal(host.store.observations().length, 0);
  assert.equal(host.state().decisionRevision, before.decisionRevision);
  assert.equal((await report({})).ref, "observation:1");
  await report({ kind: "concern", body: "Costs increased" });
  await report({ kind: "outcome", body: "Costs settled" });
  await report({ kind: "revisited", successor: "elicitation:2", body: "Expanded scope" });
  assert.deepEqual(
    rows(dir, "SELECT relation,to_ref FROM links WHERE from_kind='observation' AND from_key='4' ORDER BY id"),
    [
      ["about", update.decision],
      ["cites", "task:1"],
      ["cites", "elicitation:2"],
    ],
  );
  assert.equal(host.state().decisionRevision, before.decisionRevision! + 4);
  assert.deepEqual(host.state().decisionCounts, before.decisionCounts);
  assert.doesNotMatch(JSON.stringify(host.state()), /Enabled the pilot/);
  await host.stop();
  const restarted = await startHost(dir, cwd, scriptedProvider({}).faux);
  const updates = restarted.store.decisions.updates(update.decision);
  assert.deepEqual(
    updates.map((u) => u.kind),
    ["implementation", "concern", "outcome", "revisited"],
  );
  assert.equal(updates[0]!.author, "Mira");
  assert.equal(updates[0]!.authorId, restarted.store.trajectory("Mira")!.id);
  assert.equal(updates[3]!.successor, "elicitation:2");
  assert.deepEqual(restarted.store.elicitations.get(1).answer, { why: "Collect data" });
  const page = restarted.store.decisions.page({ task: 1, query: "COSTS increased" });
  assert.equal(page.total, 1);
  assert.equal(page.rows[0]?.updateCount, 4);
});

test("open history shows live evidence and a successor without replacing the answer", async () => {
  const { host } = await fixture();
  await host.call("Mira", "decision_update", update);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(server.launch());
  await openTask(page, "Pilot work");
  await page.getByRole("tab", { name: "Decisions", exact: true }).click();
  const card = page.locator('.collaborative-decision[data-decision-id="1"]');
  await card.getByRole("button", { name: /Show details|View deliberation/ }).click();
  const updates = card.getByRole("region", { name: "Decision updates" });
  await updates.getByText(update.body).waitFor();
  await host.call("Mira", "decision_update", {
    ...update,
    kind: "revisited",
    successor: "elicitation:2",
    body: "Expanded scope",
  });
  await updates.getByText("Successor · elicitation:2").click();
  await updates.getByText("Extend pilot · pending").waitFor();
  assert.match(await card.innerText(), /Collect data/);
});
