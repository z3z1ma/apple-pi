import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { openStore } from "../src/store.ts";
import { call, say, scriptedProvider, send, settled, startHost, tempDir } from "./harness.ts";

const stack = { base_seq: -1, messages: [], origin: "start" as const, note: null };

test("shared targets use spending ancestry, new usage, and durable baselines", () => {
  const path = join(tempDir("budgets-"), "workspace.db");
  let store = openStore(path);
  const add = (id: string, started_by: string | null, budget?: { usd?: number; responses?: number }) =>
    store.addTrajectory({ id, name: id, started_by, cwd: "/" }, stack, budget);
  const spend = (id: string, seq: number, cost: number | null) => {
    const message = fauxAssistantMessage("done");
    if (cost === null) delete (message as any).usage;
    else message.usage.cost.total = cost;
    store.addEntry(id, seq, {
      type: "message",
      id: `${id}-${seq}`,
      parentId: null,
      timestamp: new Date().toISOString(),
      message,
    });
  };
  add("root", null);
  add("child", "root");
  spend("root", 0, 2);
  spend("child", 0, 1);
  store.setBudget("root", { usd: 1, responses: 3 });
  add("grand", "child", { usd: 0.25 });
  add("peer", null, { responses: 5 });
  store.addTrajectory(
    { id: "fork", name: "fork", started_by: "grand", parent_id: "peer", parent_seq: 0, cwd: "/" },
    stack,
  );
  spend("peer", 0, 10);
  spend("child", 1, 0.5);
  spend("fork", 0, 0.5);
  spend("grand", 0, null);
  const r = () => store.budgetReadings("fork", new Set(["child", "fork"]));
  const root = () => r().find((b) => b.name === "root")!;
  assert.equal(root().spent, 1);
  assert.equal(root().completed, 3);
  assert.equal(root().unknown, 1);
  assert.equal(root().in_flight, 2);
  const inFlight = new Set(["child", "fork"]);
  const roster = store.rosterBudgets(inFlight);
  for (const id of ["root", "child", "grand", "fork", "peer"])
    assert.deepEqual(roster.get(id) ?? [], store.budgetReadings(id, inFlight));
  store.retire(["fork"]);
  assert.equal(root().spent, 1, "retirement does not refund usage");
  assert.deepEqual(store.rosterBudgets(new Set()).get("grand"), store.budgetReadings("grand"));
  assert.equal(r().find((b) => b.name === "grand")!.spent, 0.5);
  assert.deepEqual(
    store.budgetReadings("peer").map((b) => b.name),
    ["peer"],
  );
  store.setBudget("peer", {});
  assert.deepEqual(store.budgetReadings("peer"), []);
  assert.equal(store.budgetCrossings("fork").length, 2);
  assert.deepEqual(store.budgetCrossings("grand"), []);
  store.setBudget("root", { usd: 2 });
  assert.equal(root().spent, 1);
  assert.equal(root().usd, 2);
  assert.throws(() => add("invalid", "root", { usd: Infinity }), /finite/);
  assert.equal(store.trajectory("invalid"), undefined);
  store.close();
  store = openStore(path);
  assert.equal(root().spent, 1);
  assert.equal(root().unknown, 1);
  assert.deepEqual(store.budgetCrossings("fork"), []);
  store.setBudget("root", {});
  assert.equal(r().length, 1);
  store.setBudget("root", { usd: 0.2 });
  assert.equal(root().spent, 1, "disable/re-enable is not a reset");
  store.close();
});

test("targets reach descendants' inference readings without refusing work", async () => {
  const { faux, readings } = scriptedProvider({
    Mira: [call("spawn", { name: "Kid", message: "go", budget: { responses: 0 } }), say("finished")],
    Kid: [call("spawn", { name: "Grand", message: "go" }), say("kid done")],
    Grand: [say("grand done")],
  });
  const host = await startHost(tempDir("budgets-"), tempDir("budgets-work-"), faux);
  await host.call(null, "budget", { name: "Mira", budget: { responses: 1 } });
  await send(host, "Mira", "go");
  await settled(host);
  const grand = host.state().trajectories.find((t) => t.name === "Grand")!;
  assert.equal(grand.budgets.length, 2);
  assert.equal(
    grand.budgets.find((b) => b.name === "Mira")!.completed,
    host.state().trajectories.reduce((n, t) => n + host.store.usage(t.id).responses, 0),
  );
  assert.ok(grand.budgets.find((b) => b.name === "Mira")!.completed >= 5);
  assert.match(readings.Grand![0]!, /advisory shared budget \(not reserved/);
  assert.match(readings.Grand![0]!, /Kid subtree/);
  assert.match(readings.Grand![0]!, /Mira subtree/);
  assert.match(readings.Kid![1]!, /-\d+ left/);
  assert.ok(host.entries("Grand").some((e) => JSON.stringify(e.entry).includes("grand done")));
  await assert.rejects(host.call(grand.name, "budget", { name: "Mira", budget: {} }), /Only the human/);
});
