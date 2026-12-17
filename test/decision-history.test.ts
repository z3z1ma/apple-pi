import assert from "node:assert/strict";
import { test } from "node:test";
import type { DecisionDetail, DecisionHistoryPage, HostState, HostStreamEvent } from "../src/browser-contract.ts";
import type { Consultation } from "../src/core/consultation.ts";
import { applyChanges } from "../src/changes.ts";
import { humanToken, scriptedProvider, serve, startHost, tempDir } from "./harness.ts";

const spec = (title: string) => ({
  title,
  description: 'Private historical description: Café "quoted"',
  fields: [{ id: "choice", kind: "text" as const, label: "A question" }],
});
const completeConsultation = (requesterId: string): Omit<Consultation, "id"> => ({
  requester: "Mira",
  requesterId,
  task: 1,
  title: "Team judgment",
  phase: "complete",
  participants: [],
  judgments: [],
  reviews: [],
  decisionReviews: [],
  elicitationId: null,
  askHuman: false,
  decision: "Human advice needle",
  reviewDecision: false,
  createdAt: "2020-01-01T00:00:00.000Z",
  resolvedAt: "2020-01-01T00:00:01.000Z",
});

// Many historical bodies are kept for tools and lazy detail reads, not the state snapshot or state deltas.
test("decision history is scoped, paginated, searchable, and leaves settled bodies off the state stream", async () => {
  const stateDir = tempDir("decision-history-state-");
  const cwd = tempDir("decision-history-work-");
  const host = await startHost(stateDir, cwd, scriptedProvider({}).faux);
  await host.call(null, "spawn", { name: "Kit", message: "" });
  await host.call(null, "task_create", { title: "Task 1" });
  const mira = host.state().trajectories.find((t) => t.name === "Mira")!.id;
  const kit = host.state().trajectories.find((t) => t.name === "Kit")!.id;
  const forms = host.store.elicitations;
  const answer = { choice: "A committed answer needle" };
  for (let i = 0; i < 105; i++) {
    const form = forms.create(mira, i % 2 ? 1 : null, spec(`History ${i}`));
    forms.answer(form.id, answer);
  }
  const cancelled = forms.create(mira, null, spec("Cancelled form"));
  forms.cancel(cancelled.id);
  const pending = forms.create(mira, 1, { ...spec("Open form"), description: "Live question" });
  const other = forms.create(kit, 1, spec("Other agent"));
  forms.cancel(other.id);
  const consultation = host.store.consultations.create(completeConsultation(mira), mira, [
    {
      id: mira,
      name: "Mira",
      model: "model",
      effort: "low",
      context: "hidden frozen snapshot needle",
    },
  ]);
  const active = host.store.consultations.create(
    {
      ...completeConsultation(mira),
      title: "Open consultation",
      phase: "awaiting_decision",
      resolvedAt: null,
      decision: null,
    },
    mira,
    [],
  );
  const server = await serve(host, 0, () => {});
  const headers = { authorization: `Bearer ${await humanToken(server)}` };
  const abort = new AbortController();
  const signal = AbortSignal.any([AbortSignal.timeout(15_000), abort.signal]);
  const request = (path: string) => fetch(`${server.url}api/${path}`, { headers, signal });
  const get = async <T>(path: string): Promise<T> => {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    return response.json();
  };
  const history = (filter: Record<string, string> = {}) =>
    get<DecisionHistoryPage>(`decisions?${new URLSearchParams({ requesterId: mira, ...filter })}`);
  try {
    const initial = await get<HostState>("state");
    assert.deepEqual(
      initial.elicitations?.map((e) => e.id),
      [pending.id],
    );
    assert.deepEqual(
      initial.consultations?.map((c) => c.id),
      [active.id],
    );
    assert.equal(initial.decisionCounts?.[mira], 109);
    assert.equal(initial.decisionCounts?.[kit], 1);
    assert.doesNotMatch(
      JSON.stringify(initial),
      /Private historical description|committed answer needle|hidden frozen snapshot needle/,
    );

    const first = await history();
    assert.equal(first.total, 109);
    assert.equal(first.rows.length, 25);
    assert.deepEqual(
      first.rows.slice(0, 2).map((r) => [r.type, r.status]),
      [
        ["elicitation", "pending"],
        ["consultation", "pending"],
      ],
    );
    assert.deepEqual(first.tasks, [
      { task: 1, count: 55 },
      { task: null, count: 54 },
    ]);
    assert.equal((await history({ limit: "9000" })).rows.length, 100);
    assert.equal((await history({ offset: "100" })).rows.length, 9);
    const pageTwo = await history({ offset: "25" });
    assert.equal(pageTwo.rows.length, 25);
    assert.ok(pageTwo.rows.every((r) => !first.rows.some((f) => f.type === r.type && f.id === r.id)));
    assert.equal((await history({ status: "answered" })).total, 106);
    assert.deepEqual(
      (await history({ status: "complete" })).rows.map((r) => [r.type, r.id, r.status]),
      [["consultation", consultation.id, "complete"]],
    );
    assert.equal((await history({ status: "cancelled", task: "none" })).total, 1);
    assert.equal((await history({ type: "elicitation", task: "none" })).total, 54);
    const taskOnly = await get<DecisionHistoryPage>("decisions?task=1&type=elicitation");
    assert.deepEqual(taskOnly.tasks, (await get<DecisionHistoryPage>("decisions")).tasks);
    assert.equal(taskOnly.total, 54); // includes Kit's task-scoped record
    assert.equal((await history({ query: 'CAFÉ "QUOTED"' })).total, 106);
    assert.equal((await history({ query: "COMMITTED ANSWER needle" })).total, 105);
    assert.equal((await history({ query: "human advice needle" })).total, 1);
    assert.equal((await history({ query: "hidden frozen snapshot needle" })).total, 0);
    assert.equal((await history({ query: "' OR 1=1 --" })).total, 0);
    assert.deepEqual((await history({ query: "no result" })).tasks, first.tasks);
    assert.doesNotMatch(JSON.stringify(first), /description|spec|decisionReviews|answer needle/);
    const full = await get<DecisionDetail>(`decisions/elicitation/1`);
    assert.equal(full.type, "elicitation");
    if (full.type === "elicitation") assert.deepEqual(full.record.answer, answer);
    const fullConsultation = await get<DecisionDetail>(`decisions/consultation/${consultation.id}`);
    assert.deepEqual(fullConsultation, { type: "consultation", record: consultation });
    assert.doesNotMatch(JSON.stringify(fullConsultation), /hidden frozen snapshot/);
    assert.equal((await get<DecisionHistoryPage>("decisions")).total, 110);
    assert.equal((await get<DecisionHistoryPage>("decisions?task=none")).total, 54);
    for (const path of [
      "decisions?task=bad",
      `decisions?requesterId=${mira}&limit=-1`,
      `decisions?requesterId=${mira}&type=wrong`,
      `decisions?task=1&status=wrong`,
    ])
      assert.equal((await request(path)).status, 400, path);
    assert.equal((await request("decisions/consultation/99999")).status, 404);

    const streamed = await settleThroughStream(request, host, pending.id);
    assert.ok(streamed.decisionRevision! > initial.decisionRevision!);
    assert.deepEqual(streamed.decisionCounts, initial.decisionCounts);
    assert.equal((await history({ status: "answered" })).total, 107);
    assert.deepEqual((await get<DecisionDetail>(`decisions/elicitation/${pending.id}`)).record, {
      ...forms.get(pending.id),
      room: host.store.rooms.get(pending.id),
    });
  } finally {
    abort.abort();
  }
});

async function settleThroughStream(
  request: (path: string) => Promise<Response>,
  host: Awaited<ReturnType<typeof startHost>>,
  id: number,
) {
  const stream = await request("events");
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  async function next(): Promise<HostStreamEvent> {
    while (!buffer.includes("\n")) {
      const { done, value } = await reader.read();
      assert.ok(!done);
      buffer += value;
    }
    const end = buffer.indexOf("\n");
    const event = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    return event;
  }
  const snapshot = await next();
  assert.ok("state" in snapshot);
  let streamed = snapshot.state;
  await host.call(null, "elicitation_answer", { id: id, answer: { choice: "Newly settled long answer" } });
  while (streamed.elicitations?.some((e) => e.id === id)) {
    const event = await next();
    if (!("changes" in event)) continue;
    assert.doesNotMatch(JSON.stringify(event), /Newly settled long answer/);
    streamed = applyChanges(streamed, event.changes);
  }
  return streamed;
}

test("canonical history hides linked forms, preserves legacy answers, feedback search and direct lookup", async () => {
  const host = await startHost(
    tempDir("linked-history-state-"),
    tempDir("linked-history-work-"),
    scriptedProvider({}).faux,
  );
  await host.call(null, "task_create", { title: "Task" });
  const mira = host.state().trajectories.find((t) => t.name === "Mira")!.id;
  const forms = host.store.elicitations;
  const records = host.store.consultations;
  const decisions = host.store.decisions;
  const linked = forms.create(mira, 1, spec("Linked title"));
  forms.answer(
    linked.id,
    { choice: "Linked answer needle" },
    { rationale: "Linked feedback needle", fields: { choice: "Field feedback" } },
  );
  const ordinary = forms.create(mira, 1, spec("Separate question"));
  forms.answer(ordinary.id, { choice: "Separate answer" }, { rationale: "Separate feedback needle" });
  const consultation = records.create({ ...completeConsultation(mira), decision: null }, mira, []);
  const before = decisions.summary();
  assert.equal(before.decisionCounts[mira], 3);
  // An older host may link an already-settled record in the consultation JSON and not copy the answer.
  records.replace({ ...consultation, elicitationId: linked.id }, "complete");
  const after = decisions.summary();
  assert.equal(after.decisionCounts[mira], 2);
  assert.ok(after.decisionRevision > before.decisionRevision);
  const page = (query?: string) => decisions.page({ requesterId: mira, ...(query ? { query } : {}) });
  assert.equal(page().total, 2);
  assert.deepEqual(
    page().tasks.map((r) => ({ ...r })),
    [{ task: 1, count: 2 }],
  );
  for (const query of [
    `consultation:${consultation.id}`,
    `elicitation:${linked.id}`,
    `decision:${linked.id}`,
    "Linked title",
    "Linked answer needle",
    "Linked feedback needle",
    "Field feedback",
  ]) {
    assert.deepEqual(
      page(query).rows.map(({ type, id }) => [type, id]),
      [["consultation", consultation.id]],
    );
  }
  assert.deepEqual(
    page("Separate feedback needle").rows.map(({ type, id }) => [type, id]),
    [["elicitation", ordinary.id]],
  );
  assert.equal(decisions.page({ task: 1, type: "elicitation" }).total, 1);
  assert.equal(forms.get(linked.id).consultationId, consultation.id);
  assert.deepEqual(records.get(consultation.id).decision, forms.get(linked.id).answer);
  assert.deepEqual(records.get(consultation.id).feedback, forms.get(linked.id).feedback);
});

test("history finds copied references, revision aliases, participants and outcome evidence", async () => {
  const host = await startHost(tempDir("history-ref-"), tempDir("history-work-"), scriptedProvider({}).faux);
  await host.call("Mira", "elicit", spec("Original"));
  await host.call("Mira", "elicit", { ...spec("Current"), revise: 1, revision: 1, reason: "New evidence" });
  await host.call(null, "elicitation_answer", { id: 1, revision: 2, answer: { choice: "Proceed" } });
  await host.call("Mira", "decision_update", {
    decision: "decision:1",
    kind: "outcome",
    body: "Measured savings",
    refs: ["concept:benchmark"],
  });
  const page = (query: string) => host.store.decisions.page({ query });
  for (const query of [
    "decision:1",
    "ELICITATION:1@1",
    "decision:1@2",
    "Mira",
    "outcome",
    "concept:benchmark",
    "observation:1",
  ])
    assert.deepEqual(
      page(query).rows.map((r) => r.id),
      [1],
      query,
    );
  assert.equal(page("decision:1@3").total, 0);
  await host.call("Mira", "elicit", spec("Successor"));
  await host.call("Mira", "decision_update", {
    decision: "decision:1",
    kind: "revisited",
    body: "Cheaper alternative",
    refs: ["concept:cost"],
    successor: "decision:2",
  });
  for (const query of ["decision:2", "elicitation:2"])
    assert.deepEqual(
      page(query).rows.map((r) => r.id),
      [2, 1],
      query,
    );
});
