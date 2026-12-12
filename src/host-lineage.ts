import { fewOf, type Store, type Trajectory } from "./store.ts";
import type { Caller } from "./operations.ts";

function hasAncestor(
  trajectory: Trajectory,
  matches: (id: string) => boolean,
  lookup: (id: string) => Trajectory | undefined | null,
  parent: (t: Trajectory) => string | null = (t) => t.started_by,
) {
  for (let current: Trajectory | null | undefined = trajectory; current;) {
    const up = parent(current);
    if (!up) return false;
    if (matches(up)) return true;
    current = lookup(up);
  }
  return false;
}

function checkDeadlinePermission(store: Store, actor: Trajectory | null, agent: Trajectory) {
  if (
    !actor ||
    actor.id === agent.id ||
    hasAncestor(
      agent,
      (id) => id === actor.id,
      (id) => store.trajectoryById(id),
    )
  )
    return;
  throw new Error("An agent can set trajectory deadlines only on itself or its descendants.");
}

// The named agents with every agent they started or forked, and those started in turn: for the human any agents, for an
// agent only agents it started directly or indirectly. `act` names the act in a refusal.
export function lineageOf(
  store: Store,
  actor: Trajectory | null,
  names: string[],
  act: { verb: string; done: string },
) {
  const all = store.trajectories();
  const byId = new Map(all.map((t) => [t.id, t]));
  const startedBy = (t: Trajectory, by: string) =>
    hasAncestor(
      t,
      (id) => id === by,
      (id) => byId.get(id),
    );
  const roots = [...new Map(names.map((name) => store.requireTrajectory(name)).map((t) => [t.id, t])).values()];
  if (actor) checkLineage(actor, roots, act, startedBy);
  // A lift cuts only implicit retirement reach, in both directions: a separately named root
  // below the cut must not be discarded as redundant. Authority and Stop still use provenance.
  const lifts = act.verb === "retire" ? store.agentLifts([...byId.keys()]) : null;
  const parent = (t: Trajectory) => (lifts?.get(t.id) ? null : t.started_by);
  const children = Map.groupBy(all, parent);
  const rootIds = new Set(roots.map((root) => root.id));
  const lineage = roots.filter(
    (root) =>
      !hasAncestor(
        root,
        (id) => rootIds.has(id),
        (id) => byId.get(id),
        parent,
      ),
  );
  const topRoots = new Set(roots);
  for (const t of lineage) lineage.push(...(children.get(t.id) ?? []));
  const top = lineage.filter((t) => topRoots.has(t)).map((t) => t.name);
  const started = lineage.filter((t) => !topRoots.has(t)).map((t) => t.name);
  const what = started.length
    ? `${fewOf(top)} and the agents ${top.length > 1 ? "they" : "it"} started directly or indirectly (${fewOf(started)})`
    : fewOf(top);
  return { lineage, what };
}

function checkLineage(
  actor: Trajectory,
  roots: Trajectory[],
  act: { verb: string; done: string },
  startedBy: (t: Trajectory, by: string) => boolean,
) {
  for (const t of roots) {
    const fact =
      t.id === actor.id
        ? `${t.name} is you`
        : startedBy(actor, t.id)
          ? `${t.name} started you`
          : startedBy(t, actor.id)
            ? null
            : `you did not start ${t.name}`;
    if (fact)
      throw new Error(
        `An agent ${act.verb}s only the agents it started directly or indirectly, and ${fact}; nothing was ${act.done}.`,
      );
  }
}

export function notifyRetired(
  store: Store,
  actor: Trajectory | null,
  lineage: Trajectory[],
  ids: Set<string>,
  orphaned: { sender_id: string | null; id: number }[],
  what: string,
) {
  const told = retirementRecipients(lineage, ids, orphaned);
  const done = `${actor?.name ?? "The human"} retired ${what}.`;
  for (const [id, requests] of told)
    if (id !== actor?.id && store.trajectoryById(id)!.retired_at === null)
      store.addFact(
        id,
        requests.length
          ? `${done} Request${requests.length > 1 ? "s" : ""} ${fewOf(requests.map(String))} now ${requests.length > 1 ? "have" : "has"} no responder.`
          : done,
      );
}

function retirementRecipients(
  lineage: Trajectory[],
  ids: Set<string>,
  orphaned: { sender_id: string | null; id: number }[],
) {
  const told = new Map<string, number[]>();
  for (const t of lineage) if (t.started_by && !ids.has(t.started_by)) told.set(t.started_by, []);
  for (const request of orphaned) {
    if (!request.sender_id || ids.has(request.sender_id)) continue;
    let requests = told.get(request.sender_id);
    if (!requests) told.set(request.sender_id, (requests = []));
    requests.push(request.id);
  }
  return told;
}

export function setTaskDeadline(store: Store, caller: Caller, task: number, target: string | null) {
  const { entryId, callId } = caller.position();

  store.task(task);
  store.setDeadline({ task }, target, caller.trajectory?.id ?? null, entryId, callId);
  const participants = store.participants(task).map((p) => p.id);
  if (participants.length)
    store.addFact(
      participants,
      `Task ${task} advisory deadline ${target ?? "cleared"} by ${caller.trajectory?.name ?? "the human"}.`,
    );
}

export function setAgentDeadline(store: Store, caller: Caller, name: string, target: string | null) {
  const { entryId, callId } = caller.position();

  const agent = store.requireTrajectory(name);
  checkDeadlinePermission(store, caller.trajectory, agent);
  store.setDeadline({ trajectory: agent.id }, target, caller.trajectory?.id ?? null, entryId, callId);
  store.addFact(
    agent.id,
    `Your advisory deadline ${target ?? "cleared"} by ${caller.trajectory?.name ?? "the human"}.`,
  );
}
