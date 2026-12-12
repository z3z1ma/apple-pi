import assert from "node:assert/strict";
import { test } from "node:test";
import type { TeamActor, TeamDelivery, TeamMessage } from "../src/core/team.ts";
import { call, say, scriptedProvider, startHost, tempDir, until } from "./harness.ts";

const peer = { id: "box", owner: "alex", name: "Dev box", allowStart: true };
const agent = { address: "laptop/source", owner: "alex", name: "Recipient" };
const person = { address: "person:sam", owner: "sam", name: "Sam" };
const installation = "installation-1";
const start = (cwd: string): TeamDelivery => ({
  id: "start",
  target: peer.id,
  from: agent,
  status: "queued",
  start: { name: "Recipient", cwd, message: "Do the work" },
});
function mail(id: string, target: string, fields: Partial<TeamMessage> = {}, from: TeamActor = agent): TeamDelivery {
  return {
    id,
    target,
    from,
    status: "queued",
    message: { id: `m-${id}`, from, at: 1, to: [target], message: `body-${id}`, ...fields },
  };
}

test("team starts and mail have one local effect across lost acknowledgments and restart", async (t) => {
  const state = tempDir("team-state-");
  const cwd = tempDir("team-base-");
  const project = tempDir("team-project-");
  const first = scriptedProvider({ Recipient: [say("started"), say("answered")] });
  const host = await startHost(state, cwd, first.faux);
  const create = start(project);
  // Lose the receipt write after recording the new agent and initial message. Neither
  // may leak through, and no model should be dispatched from a rolled-back creation.
  const failure = t.mock.method(host.store, "recordTeamReceipt", () => {
    throw new Error("Receipt write failed");
  });
  await assert.rejects(host.deliverTeam(create, peer, installation), /Receipt write failed/);
  failure.mock.restore();
  assert.equal(host.store.trajectory("Recipient"), undefined);
  assert.equal(first.requests.Recipient, undefined);
  const ack = await host.deliverTeam(create, peer, installation);
  assert.deepEqual(await host.deliverTeam(create, peer, installation), ack);
  const recipient = host.store.requireTrajectory("Recipient");
  const target = `box/${recipient.id}`;
  assert.deepEqual(ack, { id: create.id, created: target });
  assert.equal(recipient.cwd, project);
  assert.equal(recipient.started_by, null);
  await until(
    () => first.requests.Recipient?.length === 1 && host.store.requireTrajectory("Recipient").state === "idle",
    "first team inference",
  );
  assert.match(JSON.stringify(first.requests.Recipient![0]), /Team start start from laptop\/source/);
  await host.deliverTeam(mail("quiet", target), peer, installation);
  assert.equal(host.store.pendingDeliveries(recipient.id)[0]?.wake, 0);
  const request = mail("request", target, {
    request: target,
    refs: ["laptop:message:7"],
    task: "shared",
    artifact: { name: "review", text: "published text" },
  });
  await host.deliverTeam(request, peer, installation);
  await until(
    () => first.requests.Recipient?.length === 2 && host.store.requireTrajectory("Recipient").state === "idle",
    "team request",
  );
  const input = JSON.stringify(first.requests.Recipient![1]);
  assert.match(input, /body-quiet/);
  assert.match(input, /Team message m-request from laptop\/source/);
  assert.match(input, /laptop:message:7/);
  assert.match(input, /published text/);
  await host.stop();
  const second = scriptedProvider({ Recipient: [] });
  const restarted = await startHost(state, cwd, second.faux);
  assert.deepEqual(await restarted.deliverTeam(create, peer, installation), ack);
  assert.deepEqual(await restarted.deliverTeam(request, peer, installation), { id: request.id });
  assert.deepEqual(restarted.store.pendingDeliveries(recipient.id), []);
  assert.deepEqual(restarted.store.teamCreated(installation), [target]);
  assert.deepEqual(restarted.store.teamCreated("restored"), []);
  assert.equal(second.requests.Recipient, undefined);
});

test("delivery checks local start policy, hold and immutable target even after name reuse", async () => {
  const cwd = tempDir("team-hold-");
  const { faux, requests } = scriptedProvider({ Recipient: [] });
  const host = await startHost(tempDir("team-hold-state-"), cwd, faux);
  const refusal = await host.deliverTeam(start(cwd), { ...peer, allowStart: false }, installation);
  assert.match(refusal.error!, /not authorized/);
  assert.deepEqual(await host.deliverTeam(start(cwd), peer, installation), refusal);
  assert.match(
    (await host.deliverTeam({ ...start(cwd), id: "other", from: person }, peer, installation)).error!,
    /not authorized/,
  );
  assert.match((await host.deliverTeam({ ...start("."), id: "relative" }, peer, installation)).error!, /absolute/);
  await host.call(null, "spawn", { name: "Recipient", message: "" });
  const { id } = host.store.requireTrajectory("Recipient");
  await host.stopTrajectory("Recipient");
  const target = `box/${id}`;
  const envelope = mail("held", target, {}, person);
  assert.deepEqual(await host.deliverTeam(envelope, peer, installation), { id: envelope.id });
  assert.equal(host.store.requireTrajectory("Recipient").held, 1);
  assert.equal(requests.Recipient, undefined);
  await host.call(null, "retire", { names: ["Recipient"] });
  await host.call(null, "spawn", { name: "Recipient", message: "" });
  assert.match((await host.deliverTeam(mail("retired", target), peer, installation)).error!, /retired/);
  assert.deepEqual(await host.deliverTeam(envelope, peer, installation), { id: envelope.id });
  assert.deepEqual(host.store.pendingDeliveries(host.store.requireTrajectory("Recipient").id), []);
});

test("quiet qualified team mail can satisfy select and an authenticated person interrupts another wait", async () => {
  const cwd = tempDir("team-select-");
  const { faux, requests } = scriptedProvider({
    Recipient: [
      call("select", { any: [{ message: { from: agent.address } }] }),
      call("select", { timeout_ms: 60000 }),
      say("done"),
    ],
  });
  const host = await startHost(tempDir("team-select-state-"), cwd, faux);
  const { created } = await host.deliverTeam(start(cwd), peer, installation);
  const t = host.store.requireTrajectory("Recipient");
  const waiting = (count: number) =>
    requests.Recipient?.length === count &&
    !!host.store.selectWait(t.id) &&
    host.store.requireTrajectory(t.name).state === "idle";
  await until(() => waiting(1), "qualified wait");
  await host.deliverTeam(mail("match", created!, { wake: false }), peer, installation);
  await until(() => waiting(2), "quiet team mail matched");
  await host.deliverTeam(mail("interrupt", created!, { message: "From: alex" }, person), peer, installation);
  await until(() => requests.Recipient?.length === 3, "interrupted by person");
  assert.match(JSON.stringify(requests.Recipient![2]), /Team message m-interrupt from person:sam/);
});
