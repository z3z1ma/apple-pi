import assert from "node:assert/strict";
import { test } from "node:test";
import { call, rows, scriptedProvider, send, startHost, tempDir, until } from "./harness.ts";

// Use the script-call surface, so tests exercise the same validation and result shape as model tools.
test("claims atomically acquire exact names, allow shared holders and transfer without a gap", async () => {
  const state = tempDir("claims-state-");
  const host = await startHost(state, tempDir("claims-work-"), scriptedProvider({ Mira: [], Kit: [] }).faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  const claim = (actor: string | null, args: Record<string, unknown>) => host.call(actor, "claim", args);
  const a = await claim("Mira", { resources: ["R", "r"], mode: "shared" });
  assert.equal(a.acquired, true);
  const b = await claim("Kit", { resources: ["R", "other"], mode: "exclusive" });
  assert.equal(b.acquired, false);
  assert.equal(host.store.activeClaim("other"), null);
  assert.equal((await claim("Kit", { resource: "R", mode: "shared" })).acquired, true);
  assert.equal((await claim("Mira", { resource: "R" })).acquired, false, "no implicit upgrade");
  assert.equal((await claim("Mira", { resource: "R", transfer_to: "Kit" })).transferred, false);
  assert.equal((await claim("Mira", { resource: "r", transfer_to: "Kit" })).transferred, true);
  assert.equal(host.store.activeClaim("r")?.owner, "Kit");
  assert.equal((await claim("Mira", { resources: ["R", "r"], release: true })).released, true);
  assert.equal(host.store.activeClaim("R")?.owner, "Kit");
  assert.equal((await claim(null, { resources: ["R", "r"], release: true })).released, true);
  assert.equal(host.store.activeClaim("R"), null);
  assert.equal(host.store.activeClaim("r"), null);
});

test("select claim_available resumes on lease expiry with no other host event, including after restart", async () => {
  const state = tempDir("claims-expiry-state-");
  const work = tempDir("claims-expiry-work-");
  const { faux } = scriptedProvider({
    Mira: [call("select", { any: [{ claim_available: { resources: ["gate", "other"], mode: "shared" } }] })],
    Kit: [],
  });
  const host = await startHost(state, work, faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call("Kit", "claim", { resource: "gate", lease_ms: 1200 });
  await send(host, "Mira", "Wait for gate");
  await until(() => host.store.selectWait(host.store.requireTrajectory("Mira").id), "claim wait");
  await host.stop();
  const resumed = scriptedProvider({ Mira: [call("finish", {})] });
  const restarted = await startHost(state, work, resumed.faux);
  await until(() => resumed.requests.Mira?.length === 1, "lease expiry wakes claim waiter");
  await until(
    () => restarted.state().trajectories.find((t) => t.name === "Mira")?.state === "idle",
    "resumed waiter idle",
  );
  assert.deepEqual(rows(state, "SELECT release_reason,released_at=expires_at FROM claims"), [["expired", 1]]);
  assert.equal(rows(state, "SELECT count(*) FROM messages WHERE body LIKE 'Select resumed:%'")[0]?.[0], 1);
});
