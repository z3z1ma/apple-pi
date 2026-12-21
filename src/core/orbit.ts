import type { TaskInfo, TrajectoryInfo } from "../browser-contract.ts";

type Agent = {
  id: string;
  name: string;
  parent: string | null;
  fork: boolean;
  commands: readonly unknown[];
  needs: number;
  t: Pick<TrajectoryInfo, "created_at" | "state" | "pending" | "select_wait" | "last_completion">;
};

// Read just the endpoints of recent direct mail, including before the view
// opened. Bound the scan before filtering out host notices and broadcasts.
export const recentRoutes = `WITH recent AS MATERIALIZED (
  SELECT message_id, trajectory_id, reason FROM deliveries ORDER BY message_id DESC LIMIT 512
) SELECT m.sender_id, d.trajectory_id, m.created_at FROM recent d JOIN messages m ON m.id=d.message_id
WHERE m.kind='message' AND m.sender_id IS NOT NULL AND d.reason IN ('to','responder')
ORDER BY m.id DESC LIMIT 128`;

export type Contact = { sender: string; recipient: string; at: number };
export type OrbitContext = { now: number; tasks?: TaskInfo[]; contacts?: Contact[] };
export type Tie = { rank: number; reason: string; fade?: number };
// Wait, delegate, shared task, deeper delegate, mail, recent handoff.
const linger = 5 * 60_000;

function working(child: Agent) {
  return child.commands.length > 0 || child.t.state === "running";
}

// Both callers supply the working set after applying Leave. A completed
// assignment stays connected; only a child without a result needs a grace period.
function assignment(child: Agent, now: number) {
  const t = child.t;
  if (working(child) || t.pending || t.select_wait || child.needs) return "open";
  // A normal final reply can suspend a run. It still establishes membership,
  // without implying that the delegate declared success.
  if (t.last_completion) return "settled";
  return now - Date.parse(t.created_at) < linger ? "recent" : undefined;
}

// Follow a chain only while every link still has evidence. Never walk back
// down through a parent to pick up siblings or cousins.
function assignments(all: Agent[], focus: Agent, now: number, add: Add) {
  const children = Map.groupBy(all, (a) => a.parent);
  const queue = new Set([focus]);
  for (const parent of queue) {
    for (const child of children.get(parent.name) ?? []) {
      const state = assignment(child, now);
      if (!state) continue;
      queue.add(child);
      const direct = parent === focus;
      const origin = child.fork ? "Forked from" : "Started by";
      add(
        child.id,
        state === "open" ? (direct ? 1 : 3) : 5,
        `${origin} ${parent.name}${direct ? "" : ` · ${focus.name}’s crew`}`,
      );
    }
  }
}
function origin(all: Agent[], focus: Agent, now: number, add: Add) {
  const parent = all.find((a) => a.name === focus.parent);
  const state = assignment(focus, now);
  if (parent && state) add(parent.id, state === "open" ? 1 : 5, `${focus.fork ? "Forked" : "Started"} ${focus.name}`);
}

type Add = (id: string, rank: number, reason: string, fade?: number) => void;
function sharedTasks(tasks: TaskInfo[], focus: Agent, add: Add) {
  for (const task of tasks) {
    if (task.status === "closed" || task.status === "draft") continue;
    const self = task.participants.find((p) => p.id === focus.id);
    if (!self) continue;
    for (const p of task.participants)
      if (self.focused || p.focused) add(p.id, 2, `Together on #${task.id} · ${task.title}`);
  }
}
function exchanges(contacts: Contact[], focus: Agent, now: number, add: Add) {
  for (const { sender, recipient, at } of contacts) {
    const fade = Math.max(0, (now - at - linger) / linger);
    if (fade >= 1) continue;
    if (sender === focus.id) add(recipient, 4, `Recent message from ${focus.name}`, fade);
    if (recipient === focus.id) add(sender, 4, `Recently messaged ${focus.name}`, fade);
  }
}
export function orbit<T extends Agent>(all: T[], focus: T, { now, tasks = [], contacts = [] }: OrbitContext) {
  const ties = new Map<string, Tie>();
  const add: Add = (id, rank, reason, fade) => {
    if (id !== focus.id && rank < (ties.get(id)?.rank ?? Infinity))
      ties.set(id, { rank, reason, ...(fade !== undefined && { fade }) });
  };
  const outgoing = new Set(focus.t.select_wait?.agents);
  const dependencies = new Set<string>();
  for (const a of all) {
    if (outgoing.has(a.name)) add(a.id, 0, `Named in ${focus.name}’s wait`);
    if (a.t.select_wait?.agents?.includes(focus.name)) add(a.id, 0, `Wait includes ${focus.name}`);
    if (ties.has(a.id)) dependencies.add(a.name);
  }
  assignments(all, focus, now, add);
  origin(all, focus, now, add);
  sharedTasks(tasks, focus, add);
  exchanges(contacts, focus, now, add);
  const candidates = all.filter((a) => ties.has(a.id));
  // New handoffs get the remaining seats before older ones. Token traffic never moves seats.
  const ended = (a: Agent) => Date.parse(a.t.last_completion?.completedAt ?? a.t.created_at);
  candidates.sort((a, b) => {
    const rank = ties.get(a.id)!.rank;
    return (
      rank - ties.get(b.id)!.rank || Number(!!b.needs) - Number(!!a.needs) || (rank === 5 ? ended(b) - ended(a) : 0)
    );
  });
  return { candidates, dependencies, ties };
}
