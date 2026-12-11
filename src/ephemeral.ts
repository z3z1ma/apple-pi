import { createHash } from "node:crypto";
import type { Api, Message, Model } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { snapshotContext } from "./consultation-branch.ts";
import { exploreQuestion } from "./ephemeral-loop.ts";
import type { EphemeralToolServices } from "./ephemeral-tools.ts";
import type { EphemeralBranch } from "./core/ephemeral.ts";
import { defineOperation, type Caller } from "./operations.ts";
import { parseReference } from "./references.ts";
import { WORKSPACE, type Store, type Trajectory } from "./store.ts";

const MAX_ACTIVE = 4;
type Snapshot = {
  entry: string | null;
  seq: number;
  stackVersionId: number;
  stack: Message[];
  model: Model<Api>;
  effort: string;
};

function onlyHuman(caller: Caller) {
  if (caller.trajectory) throw new Error("Only the human can start or cancel an ephemeral question.");
}

/** A separate question about a committed source cut. No trajectory or persistent session is created. */
export function createEphemeralBranches({
  store,
  runtime,
  snapshot,
  changed,
  toolServices,
}: {
  store: Store;
  runtime: ModelRuntime;
  snapshot: (source: Trajectory, entry?: string) => Snapshot;
  changed: () => void;
  toolServices: Omit<EphemeralToolServices, "store">;
}) {
  const records = store.ephemeral;
  const active = new Map<number, { controller: AbortController; done?: Promise<void> }>();
  const draining = new Set<Promise<void>>();
  let suspended = false;
  let closed = false;

  function settle(
    id: number,
    status: EphemeralBranch["status"],
    error: string | null,
    answer: string | null = null,
    cost: number | null = null,
  ) {
    const branch = records.settle(id, { status, error, answer, cost });
    changed();
    return branch;
  }

  async function cancel(id: number, status: "cancelled" | "interrupted", error: string) {
    const run = active.get(id);
    active.delete(id);
    run?.controller.abort();
    const branch = settle(id, status, error, null, records.get(id).cost);
    const done = run?.done;
    if (done) {
      draining.add(done);
      try {
        await done;
      } finally {
        draining.delete(done);
      }
    }
    return branch;
  }

  async function answer(
    branch: EphemeralBranch,
    model: Model<Api>,
    evidence: string,
    run: { controller: AbortController },
  ) {
    try {
      const text = await exploreQuestion(
        runtime,
        model,
        branch,
        evidence,
        { ...toolServices, store },
        run.controller.signal,
        (value) => {
          if (active.get(branch.id) !== run) return;
          records.progress(branch.id, value);
          changed();
        },
      );
      if (active.get(branch.id) === run) settle(branch.id, "complete", null, text, records.get(branch.id).cost);
    } catch (error) {
      if (active.get(branch.id) === run)
        settle(
          branch.id,
          "failed",
          String((error as Error).message ?? error).slice(0, 1000),
          null,
          records.get(branch.id).cost,
        );
    } finally {
      if (active.get(branch.id) === run) active.delete(branch.id);
    }
  }

  const ask = defineOperation({
    name: "ephemeral_ask",
    description:
      "Human only: ask one isolated question with exploration tools of an agent's exact committed transcript cut; omit entry for the latest committed cut. Returns a retained branch id, not an agent.",
    parameters: Type.Object(
      {
        sourceId: Type.String({ minLength: 1, maxLength: 128 }),
        entry: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
        question: Type.String({ minLength: 1, maxLength: 20000 }),
        refs: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 500 }), { maxItems: 32 })),
      },
      { additionalProperties: false },
    ),
    run(caller, { sourceId, entry, question, refs = [] }) {
      onlyHuman(caller);
      if (closed || suspended) throw new Error("Ephemeral questions are stopping.");
      if (active.size + draining.size >= MAX_ACTIVE) throw new Error("Too many active ephemeral questions.");
      if (!question.trim()) throw new Error("Ephemeral question cannot be blank.");
      const pointers = refs.map((ref: string) => parseReference(ref).ref);
      const source = store.trajectoryById(sourceId);
      if (!source || source.id === WORKSPACE) throw new Error("Ephemeral question requires a source trajectory id.");
      const cut = snapshot(source, entry);
      // The same conservative context cap as consultation branches, with space for the human question and pointers.
      const evidence = snapshotContext(
        cut.stack,
        Math.max(0, Math.floor(cut.model.contextWindow * 1.5) - question.length - JSON.stringify(pointers).length),
      );
      const branch = records.create({
        sourceId: source.id,
        sourceName: source.name,
        entry: cut.entry,
        seq: cut.seq,
        stackVersionId: cut.stackVersionId,
        model: `${cut.model.provider}/${cut.model.id}`,
        effort: cut.effort,
        question,
        refs: pointers,
        status: "running",
        answer: null,
        error: null,
        createdAt: new Date().toISOString(),
        resolvedAt: null,
        cost: null,
        evidenceSha256: createHash("sha256").update(evidence).digest("hex"),
        cwd: source.cwd,
        turns: 0,
        toolCalls: [],
      });
      const run: { controller: AbortController; done?: Promise<void> } = { controller: new AbortController() };
      active.set(branch.id, run);
      changed();
      run.done = answer(branch, cut.model, evidence, run);
      return { text: `Started ${branch.ref}.`, id: branch.id, ref: branch.ref, branch };
    },
  });
  const get = defineOperation({
    name: "ephemeral_get",
    description:
      "Read the retained question, answer, source cut and state of an ephemeral branch referenced as ephemeral:<id>. This does not contact the source agent.",
    parameters: Type.Object({ id: Type.Integer({ minimum: 1 }) }),
    run(_caller, { id }) {
      const branch = records.get(id);
      return { text: JSON.stringify(branch), branch };
    },
  });
  const cancelOperation = defineOperation({
    name: "ephemeral_cancel",
    description: "Human only: cancel an active ephemeral question; does not stop the source agent.",
    parameters: Type.Object({ id: Type.Integer({ minimum: 1 }) }),
    async run(caller, { id }) {
      onlyHuman(caller);
      const branch = records.get(id);
      if (branch.status !== "running") throw new Error(`Ephemeral branch ${id} is already ${branch.status}.`);
      return { text: `Cancelled ${branch.ref}.`, branch: await cancel(id, "cancelled", "Cancelled by the human.") };
    },
  });
  // An interrupted one-shot human question is never retried automatically.
  for (const branch of records.running())
    settle(branch.id, "interrupted", "The previous host stopped before the answer was retained.", null, branch.cost);
  return {
    operations: [get],
    controls: [ask, cancelOperation],
    async suspendAll() {
      suspended = true;
      await Promise.all([
        ...draining,
        ...[...active.keys()].map((id) => cancel(id, "cancelled", "Human stopped all work.")),
      ]);
    },
    resume() {
      suspended = false;
    },
    async close() {
      closed = true;
      await Promise.all([
        ...draining,
        ...[...active.keys()].map((id) =>
          cancel(id, "interrupted", "The host stopped before the answer was retained."),
        ),
      ]);
    },
  };
}
