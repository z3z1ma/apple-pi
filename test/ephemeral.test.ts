import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type FauxResponseFactory } from "@earendil-works/pi-ai";
import type { EphemeralBranch } from "../src/core/ephemeral.ts";
import { referencesIn } from "../src/references.ts";
import { humanToken, rows, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

function provider(
  answer: (
    wire: string,
  ) => Promise<ReturnType<typeof fauxAssistantMessage>> | ReturnType<typeof fauxAssistantMessage> = () =>
    fauxAssistantMessage("A useful answer."),
) {
  const faux = fauxProvider();
  const branches: string[] = [];
  let parents = 0;
  const respond: FauxResponseFactory = async (context) => {
    faux.appendResponses([respond]);
    const wire = JSON.stringify(context);
    if (wire.includes("You are an ephemeral question branch of")) {
      branches.push(wire);
      assert.match(wire, /Make no edits/);
      assert.match(wire, /"name":"read"/);
      const declarations = context.messages.flatMap((m) => (m.role === "system" ? (m.toolsAdded ?? []) : []));
      assert.ok(!declarations.some((tool) => ["spawn", "send", "retire", "task_control"].includes(tool.name)));
      return answer(wire);
    }
    if (++parents === 1)
      return fauxAssistantMessage(fauxToolCall("bash", { command: 'printf %s "$APPLE_PI_TOKEN" > token' }), {
        stopReason: "toolUse",
      });
    return fauxAssistantMessage(`Parent response ${parents}`);
  };
  faux.setResponses([respond, respond, respond, respond]);
  return { faux, branches };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test("human-only ephemeral asks freeze exact historical evidence, preserve immutable source and retain referenceable results", async () => {
  const state = tempDir("ephemeral-state-");
  const cwd = tempDir("ephemeral-work-");
  const { faux, branches } = provider();
  const host = await startHost(state, cwd, faux);
  const server = await serve(host, 0, () => {});
  await send(host, "Mira", "FIRST-CUT-EVIDENCE");
  await settled(host);
  const sourceId = host.store.trajectory("Mira")!.id;
  const cut = host.entries(sourceId).at(-1)!;
  await send(host, "Mira", "LATER-EVIDENCE-MUST-NOT-LEAK");
  await settled(host);
  const before = host.entries(sourceId);
  const sessions = host.sessions();
  const version = host.store.latestStackVersion(sourceId).id;
  const token = await humanToken(server);
  const agentToken = readFileSync(join(cwd, "token"), "utf8");
  const ref = "file:/retained/patch@sha256:abc#L2-L3";
  const ask = { sourceId, entry: cut.entry.id, question: "What did you conclude?", refs: [ref] };
  const request = (path: string, bearer: string, body?: object) =>
    fetch(`${server.url}api/${path}`, {
      headers: { authorization: `Bearer ${bearer}`, accept: "application/json", "content-type": "application/json" },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    });
  assert.equal((await request("ops/ephemeral_ask", agentToken, ask)).status, 403);
  assert.equal((await request("ops/ephemeral_ask", token, { ...ask, entry: "missing" })).status, 400);
  assert.equal((await request("ops/ephemeral_ask", token, { ...ask, sourceId: "Mira" })).status, 400);
  assert.equal((await request("ops/ephemeral_ask", token, { ...ask, question: " " })).status, 400);
  const response = await request("ops/ephemeral_ask", token, ask);
  assert.equal(response.status, 200);
  const { id, branch } = (await response.json()) as { id: number; branch: EphemeralBranch };
  assert.equal(branch.status, "running");
  assert.equal(branch.entry, cut.entry.id);
  assert.equal(branch.seq, cut.seq);
  assert.equal(branch.stackVersionId, cut.stack_version_id);
  const done = await until(() => {
    const record = host.store.ephemeral.get(id);
    return record.status !== "running" && record;
  }, "ephemeral answer");
  assert.equal(done.status, "complete", done.error ?? undefined);
  assert.equal(done.answer, "A useful answer.");
  assert.equal(done.ref, `ephemeral:${id}`);
  assert.deepEqual(done.refs, [ref]);
  assert.match(branches[0]!, /FIRST-CUT-EVIDENCE/);
  assert.match(branches[0]!, /file:\/retained\/patch/);
  assert.doesNotMatch(branches[0]!, /LATER-EVIDENCE-MUST-NOT-LEAK/);
  assert.deepEqual(host.entries(sourceId), before);
  assert.equal(host.store.latestStackVersion(sourceId).id, version);
  assert.equal(host.state().trajectories.length, 1);
  assert.deepEqual(host.sessions(), sessions);
  assert.deepEqual(rows(state, "SELECT count(*) FROM ephemeral_branches"), [[1]]);
  assert.equal((await request(`ephemeral/${id}`, agentToken)).status, 403);
  assert.equal((await request(`ephemeral?sourceId=${sourceId}`, agentToken)).status, 403);
  assert.equal((await request(`ops/ephemeral_cancel`, agentToken, { id })).status, 403);
  assert.deepEqual(await (await request(`ephemeral/${id}`, token)).json(), done);
  assert.deepEqual(await (await request(`ephemeral?sourceId=${sourceId}`, token)).json(), [done]);
  assert.deepEqual(await (await request(`ephemeral?ref=${encodeURIComponent(ref)}`, token)).json(), [done]);
  assert.deepEqual(
    await (await request(`ephemeral?sourceId=${sourceId}&ref=${encodeURIComponent(ref + "x")}`, token)).json(),
    [],
  );
  assert.equal((await request("ephemeral/999", token)).status, 404);
  assert.equal((await request("ephemeral", token)).status, 400);
  assert.deepEqual((await (await request("ops/ephemeral_get", agentToken, { id })).json()).branch, done);
  assert.deepEqual(referencesIn(`Cite ${done.ref}.`), [done.ref]);
  const latest = (await host.call(null, "ephemeral_ask", { sourceId, question: "And now?" })).branch as EphemeralBranch;
  assert.equal(latest.entry, before.at(-1)!.entry.id);
  await until(() => host.store.ephemeral.get(latest.id).status === "complete", "latest answer");
  assert.match(branches[1]!, /LATER-EVIDENCE-MUST-NOT-LEAK/);
  await host.call(null, "fork", { name: "Kit", from: "Mira", entry: cut.entry.id, message: "" });
  const child = host.store.trajectory("Kit")!.id;
  const inherited = (
    await host.call(null, "ephemeral_ask", { sourceId: child, entry: cut.entry.id, question: "Inherited cut?" })
  ).branch as EphemeralBranch;
  await until(() => host.store.ephemeral.get(inherited.id).status === "complete", "inherited answer");
  assert.equal(inherited.evidenceSha256, done.evidenceSha256);
  assert.doesNotMatch(branches[2]!, /LATER-EVIDENCE-MUST-NOT-LEAK/);
  await host.stop();
  const restarted = await startHost(state, cwd, faux);
  assert.deepEqual(restarted.store.ephemeral.get(id), done);
  assert.equal(restarted.store.ephemeral.list(sourceId).length, 2);
  assert.equal(branches.length, 3);
  // A retained reference points to its branch, not to whichever agent reuses the source name.
  await restarted.call(null, "retire", { names: ["Mira"] });
  assert.deepEqual(restarted.store.ephemeral.get(id), done);
  const { id: _id, ref: _ref, ...value } = done;
  for (let i = 0; i < 52; i++) restarted.store.ephemeral.create({ ...value, question: `History ${i}` });
  const bounded = restarted.store.ephemeral.list(sourceId, ref);
  assert.equal(bounded.length, 50);
  assert.equal(bounded[0]?.question, "History 51");
  assert.equal(bounded.at(-1)?.question, "History 2");
  assert.deepEqual(restarted.store.ephemeral.get(id), done);
});

test("cancellation, stop-all, interruption and failed model responses never produce a late answer or a trajectory", async () => {
  const state = tempDir("ephemeral-life-");
  const cwd = tempDir("ephemeral-work-");
  const gate = deferred();
  const { faux, branches } = provider(async () => {
    await gate.promise;
    return fauxAssistantMessage("Late answer");
  });
  let host = await startHost(state, cwd, faux);
  const sourceId = host.store.trajectory("Mira")!.id;
  const ask = async () =>
    (await host.call(null, "ephemeral_ask", { sourceId, question: "Question?" })).branch as EphemeralBranch;
  const a = await ask();
  await until(() => branches.length === 1, "branch started");
  await assert.rejects(host.call("Mira", "ephemeral_cancel", { id: a.id }), /Only the human/);
  await host.call(null, "ephemeral_cancel", { id: a.id });
  assert.equal(host.store.ephemeral.get(a.id).status, "cancelled");
  const b = await ask();
  await until(() => branches.length === 2, "second branch started");
  await host.stopAll();
  assert.equal(host.store.ephemeral.get(b.id).status, "cancelled");
  const c = await ask();
  await until(() => branches.length === 3, "third branch started");
  await host.stop();
  gate.resolve();
  const next = provider((wire) =>
    wire.includes("not available to an ephemeral branch")
      ? fauxAssistantMessage("Refusal acknowledged.")
      : fauxAssistantMessage(fauxToolCall("send", { to: ["Mira"], message: "not delivered" }), {
          stopReason: "toolUse",
        }),
  );
  host = await startHost(state, cwd, next.faux);
  assert.equal(host.store.ephemeral.get(a.id).answer, null);
  assert.equal(host.store.ephemeral.get(b.id).answer, null);
  assert.equal(host.store.ephemeral.get(c.id).status, "interrupted");
  const d = await ask();
  await until(() => host.store.ephemeral.get(d.id).status !== "running", "tool-call refusal");
  assert.equal(host.store.ephemeral.get(d.id).status, "complete");
  assert.equal(host.store.ephemeral.get(d.id).toolCalls?.[0]?.status, "failed");
  assert.equal(host.state().trajectories.length, 1);
  assert.deepEqual(rows(state, "SELECT count(*) FROM commands"), [[0]]);
  assert.equal(next.branches.length, 2);
});

test("an existing pre-ephemeral workspace upgrades additively and keeps its source transcript", async () => {
  const state = tempDir("ephemeral-migration-");
  const cwd = tempDir("ephemeral-work-");
  const { faux } = provider();
  const first = await startHost(state, cwd, faux);
  await send(first, "Mira", "Retained before upgrade");
  await settled(first);
  const id = first.store.trajectory("Mira")!.id;
  const entries = first.entries(id);
  await first.stop();
  const previous = new DatabaseSync(join(state, "workspace.db"));
  previous.exec("DROP TABLE ephemeral_branches; PRAGMA user_version=833866407;");
  previous.close();
  const upgraded = await startHost(state, cwd, faux);
  assert.deepEqual(upgraded.entries(id), entries);
  const branch = (await upgraded.call(null, "ephemeral_ask", { sourceId: id, question: "Read the migrated cut." }))
    .branch as EphemeralBranch;
  await until(() => upgraded.store.ephemeral.get(branch.id).status === "complete", "upgraded branch");
});

test("ephemeral exploration reads real files, runs shell and introspects records without source identity", async () => {
  const state = tempDir("ephemeral-explore-");
  const cwd = tempDir("ephemeral-work-");
  writeFileSync(join(cwd, "evidence.txt"), "ACTUAL-FILE-EVIDENCE\n");
  let step = 0;
  const { faux, branches } = provider((wire) => {
    switch (step++) {
      case 0:
        return fauxAssistantMessage(fauxToolCall("read", { path: "evidence.txt" }), { stopReason: "toolUse" });
      case 1:
        assert.match(wire, /ACTUAL-FILE-EVIDENCE/);
        return fauxAssistantMessage(
          fauxToolCall("bash", {
            command:
              'test -z "${APPLE_PI_TOKEN:-}${APPLE_PI_URL:-}${APPLE_PI_TRAJECTORY:-}" && printf "SHELL-IN-CWD: %s\n" "$PWD"; wc -l evidence.txt',
          }),
          { stopReason: "toolUse" },
        );
      case 2:
        assert.match(wire, /SHELL-IN-CWD/);
        return fauxAssistantMessage(
          fauxToolCall("introspect", { query: "SELECT count(*) AS sources FROM trajectories WHERE id != 'workspace'" }),
          { stopReason: "toolUse" },
        );
      default:
        assert.match(wire, /sources/);
        return fauxAssistantMessage("Read and validated the current file.");
    }
  });
  const host = await startHost(state, cwd, faux);
  const sourceId = host.store.trajectory("Mira")!.id;
  const before = host.entries(sourceId);
  const initial = (await host.call(null, "ephemeral_ask", { sourceId, question: "Check the file." }))
    .branch as EphemeralBranch;
  const done = await until(() => {
    const value = host.store.ephemeral.get(initial.id);
    return value.status !== "running" && value;
  }, "exploration answered");
  assert.equal(done.status, "complete", done.error ?? undefined);
  assert.equal(done.answer, "Read and validated the current file.");
  assert.equal(done.cwd, cwd);
  assert.equal(done.turns, 4);
  assert.deepEqual(
    done.toolCalls?.map(({ name, status }) => [name, status]),
    [
      ["read", "complete"],
      ["bash", "complete"],
      ["introspect", "complete"],
    ],
  );
  assert.match(done.toolCalls![0]!.result ?? "", /ACTUAL-FILE-EVIDENCE/);
  assert.match(done.toolCalls![1]!.result ?? "", /SHELL-IN-CWD/);
  assert.match(done.toolCalls![2]!.result ?? "", /sources/);
  assert.equal(host.state().trajectories.length, 1);
  assert.deepEqual(host.entries(sourceId), before);
  assert.deepEqual(rows(state, "SELECT count(*) FROM commands"), [[0]]);
  assert.equal(readFileSync(join(cwd, "evidence.txt"), "utf8"), "ACTUAL-FILE-EVIDENCE\n");
  assert.equal(branches.length, 4);
});

test("cancelling a running ephemeral shell drains host admission and records the interruption", async () => {
  const state = tempDir("ephemeral-shell-cancel-");
  const { faux } = provider(() =>
    fauxAssistantMessage(fauxToolCall("bash", { command: "sleep 30" }), { stopReason: "toolUse" }),
  );
  const host = await startHost(state, tempDir("ephemeral-work-"), faux);
  const sourceId = host.store.trajectory("Mira")!.id;
  const branch = (await host.call(null, "ephemeral_ask", { sourceId, question: "Check something." }))
    .branch as EphemeralBranch;
  await until(
    () => host.state().bash.reserved > 0 && host.store.ephemeral.get(branch.id).toolCalls?.[0]?.status === "running",
    "shell admitted",
  );
  await host.call(null, "ephemeral_cancel", { id: branch.id });
  const stopped = host.store.ephemeral.get(branch.id);
  assert.equal(stopped.status, "cancelled");
  assert.equal(stopped.toolCalls?.[0]?.status, "cancelled");
  assert.equal(host.state().bash.reserved, 0);
  assert.equal(stopped.turns, 1);
  assert.equal(stopped.answer, null);
});
