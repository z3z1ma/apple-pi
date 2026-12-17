import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { DecisionAuthor } from "../src/core/decision-room.ts";
import type { ElicitationSpec } from "../src/core/elicitation.ts";
import { openStore } from "../src/store.ts";
import { tempDir } from "./harness.ts";

const agent: DecisionAuthor = { kind: "agent", id: "a", name: "A" };
const person: DecisionAuthor = { kind: "person", id: "p", name: "Pat" };
const spec: ElicitationSpec = {
  title: "Initial plan",
  fields: [
    { kind: "boolean", id: "go", label: "Launch?" },
    { kind: "text", id: "why", label: "Why?" },
  ],
};
const revised = { ...spec, title: "Revised plan" };
const answer = { go: true, why: "Tests passed." };
function setup(t: TestContext) {
  const cwd = tempDir("decision-room-");
  const path = join(cwd, "workspace.db");
  let store = openStore(path);
  t.after(() => store.close());
  store.addTrajectory(
    { id: agent.id, name: agent.name, started_by: null, cwd },
    { base_seq: -1, origin: "start", note: null, messages: [] },
  );
  const { id } = store.elicitations.create(agent.id, null, spec);
  return {
    store,
    id,
    restart: (before?: (db: DatabaseSync) => void) => {
      store.close();
      if (before) {
        const db = new DatabaseSync(path);
        try {
          before(db);
        } finally {
          db.close();
        }
      }
      store = openStore(path);
      return store;
    },
  };
}

test("decision revisions are immutable, transactionally guarded, and survive restart", (t) => {
  const { store, id, restart } = setup(t);
  const { rooms, elicitations: forms, decisions } = store;
  const epoch = decisions.summary();
  assert.throws(() => rooms.revise(id, 1, person, revised, "Edit"), /requester/);
  assert.throws(() => rooms.revise(id, 1, agent, revised, " "), /reason/);
  assert.throws(() => rooms.revise(id, 1, agent, { ...revised, fields: [] }, "Edit"), /specification/);
  assert.throws(
    () =>
      store.transaction(() => {
        rooms.revise(id, 1, agent, revised, "Provisional");
        throw new Error("rollback");
      }),
    /rollback/,
  );
  assert.deepEqual(decisions.summary(), epoch);
  const first = rooms.contribute(id, 1, person, { body: "Check the baseline.", answer: { go: false } });
  rooms.revise(id, 1, agent, revised, "New evidence");
  assert.equal(forms.pending()[0]?.revision, 2);
  assert.deepEqual(forms.get(id).spec, revised);
  for (const stale of [
    () => forms.answer(id, answer),
    () => forms.cancel(id),
    () => forms.dismiss(id),
    () => forms.answer(id, answer, undefined, undefined, 1),
    () => rooms.revise(id, 1, agent, spec, "Lost update"),
    () => rooms.invite(id, 1, agent, person, "Please review."),
    () => rooms.contribute(id, 1, person, { body: "My old draft" }),
  ])
    assert.throws(stale, /revision/);
  assert.throws(() => rooms.contribute(id, 2, agent, { body: "Reply", replyTo: first.id }), /Reply/);
  assert.equal(decisions.summary().decisionRevision, epoch.decisionRevision + 2);
  const room = rooms.get(id);
  assert.deepEqual(
    room.revisions.map((r) => [r.revision, r.spec, r.reason, r.author]),
    [
      [1, spec, undefined, agent],
      [2, revised, "New evidence", agent],
    ],
  );
  assert.deepEqual(room.contributions, [first]);
  assert.equal(forms.get(id).answer, null);
  const next = restart();
  assert.deepEqual(next.rooms.get(id), room);
  assert.equal(next.elicitations.answer(id, answer, undefined, undefined, 2).status, "answered");
  assert.throws(() => next.rooms.contribute(id, 2, agent, { body: "Late advice" }), /answered/);
  assert.throws(() => next.rooms.revise(id, 2, agent, spec, "Change answer"), /answered/);
  assert.throws(() => next.rooms.invite(id, 2, agent, person, "Please review."), /answered/);
  assert.deepEqual(next.rooms.get(id), room);
});

test("only outstanding invitations appear in pending metadata; contributions remain attributable and searchable", (t) => {
  const { store, id } = setup(t);
  const { rooms, elicitations: forms, decisions } = store;
  const other = forms.create(agent.id, null, revised);
  const epoch = decisions.summary();
  const invite = () => rooms.invite(id, 1, agent, person, "Check these assumptions.");
  invite();
  const latest = invite();
  const input = {
    body: 'Café "disagreement"',
    answer: { go: false },
    refs: [`decision:${other.id}@1`],
    visual: { title: "Baseline", html: "<b>5%</b>" },
  };
  const first = rooms.contribute(id, 1, agent, input);
  const outstanding = [{ id: person.id, createdAt: latest.createdAt }];
  assert.deepEqual(forms.get(id).invitedPeople, outstanding);
  assert.throws(() => rooms.contribute(other.id, 1, person, { ...input, replyTo: first.id }), /Reply/);
  assert.equal(rooms.after(other.id, 0), undefined);
  const reply = rooms.contribute(id, 1, person, { body: "I agree", replyTo: first.id });
  assert.deepEqual(rooms.after(id, 0), first);
  assert.deepEqual(rooms.after(id, first.id), reply);
  assert.equal(rooms.after(id, reply.id), undefined);
  assert.equal(forms.get(id).invitedPeople, undefined);
  const followup = invite();
  rooms.revise(id, 1, agent, revised, "Different constraints");
  assert.deepEqual(forms.get(id).invitedPeople, [{ id: person.id, createdAt: followup.createdAt }]);
  const pending = forms.pending()[0]!;
  assert.equal(pending.contributionCount, 2);
  assert.equal(pending.room, undefined);
  assert.doesNotMatch(JSON.stringify(pending), /disagreement|Baseline|assumptions/);
  assert.deepEqual(rooms.get(id).contributions, [first, reply]);
  assert.deepEqual(rooms.get(id).invitations.at(-1), followup);
  assert.equal(decisions.summary().decisionRevision, epoch.decisionRevision + 6);
  for (const query of [
    'CAFÉ "disagreement"',
    "Baseline",
    "Initial plan",
    "Different constraints",
    "Pat",
    "Check these assumptions",
  ]) {
    const page = decisions.page({ query });
    assert.equal(page.total, 1, query);
    assert.deepEqual(
      page.rows.map((r) => [r.id, r.requesterId, r.requester, r.revision, r.contributionCount]),
      [[id, agent.id, agent.name, 2, 2]],
    );
  }
  const matches = decisions.page({ query: input.refs[0]! });
  assert.equal(matches.total, 2);
  assert.deepEqual(new Set(matches.rows.map((r) => r.id)), new Set([id, other.id]));
  forms.dismiss(id, undefined, 2);
  assert.equal(forms.get(id).dismissed, true);
});

test("invalid advice cannot poison the ledger or signal a new contribution", (t) => {
  const { store, id } = setup(t);
  const { rooms, decisions } = store;
  const epoch = decisions.summary();
  const body = "Advice";
  for (const bad of [
    { body: " " },
    { body: "x".repeat(12001) },
    { body, answer: {} },
    { body, answer: { go: 1 } },
    { body, refs: [" "] },
    { body, refs: Array<string>(33).fill("task:1") },
    { body, visual: { title: "Test", html: " " } },
  ])
    assert.throws(() => rooms.contribute(id, 1, agent, bad));
  assert.deepEqual(rooms.get(id).contributions, []);
  assert.deepEqual(decisions.summary(), epoch);
});

test("additive install backfills original decisions once without rewriting dispositions", (t) => {
  const { store, id, restart } = setup(t);
  const record = store.elicitations.answer(id, answer);
  const old = store.rooms.get(id);
  const recipient = { id: "human", name: "Harper" };
  const pending = store.elicitations.create(null, null, spec, undefined, recipient);
  const next = restart((db) =>
    db.exec(
      `DROP TRIGGER initial_decision_revision; DROP TABLE decision_invitations; DROP TABLE decision_contributions; DROP TABLE decision_revisions; ALTER TABLE elicitations DROP COLUMN revision;`,
    ),
  );
  assert.deepEqual(next.elicitations.get(id), record);
  assert.deepEqual(next.rooms.get(id), old);
  assert.deepEqual(next.elicitations.get(pending.id), pending);
  const author = next.rooms.get(pending.id).revisions[0]!.author;
  assert.equal(author.kind, "person");
  assert.doesNotMatch(author.id, /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/);
  next.elicitations.answer(pending.id, answer, undefined, recipient);
  const again = restart();
  assert.deepEqual(again.rooms.get(id), old);
  assert.deepEqual(again.rooms.get(pending.id).revisions[0]!.author, author);
  assert.deepEqual(again.elicitations.get(pending.id).resolvedBy, recipient);
});
