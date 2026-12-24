import { Type } from "typebox";
import { idleWakeDue, quiescenceWakeDue } from "./core/idle-timing.ts";
import { defineOperation } from "./operations.ts";
import { WORKSPACE, type Store, type Trajectory } from "./store.ts";

export function attentivenessOperation(store: Store, changed: () => void) {
  return defineOperation({
    name: "attentiveness",
    description:
      "Set a persistent idle wake interval in milliseconds (1 minute to 24 hours), or null for at ease. Agents may configure only themselves; the human names a trajectory. Explicit select waits, holds and task admission controls take precedence.",
    parameters: Type.Object({
      agent: Type.Optional(Type.String()),
      idle_wake_ms: Type.Union([Type.Integer({ minimum: 60_000, maximum: 86_400_000 }), Type.Null()]),
    }),
    run: (caller, { agent, idle_wake_ms }) => {
      const target = agent === undefined ? caller.trajectory : store.requireTrajectory(agent);
      if (!target || target.retired_at || target.id === WORKSPACE) throw new Error("Name a current trajectory.");
      if (caller.trajectory && target.id !== caller.trajectory.id)
        throw new Error("Agents may set only their own attentiveness.");
      store.setIdleWake(target.id, idle_wake_ms);
      changed();
      return {
        id: target.id,
        name: target.name,
        idle_wake_ms,
        text: `${target.name}: ${idle_wake_ms === null ? "at ease" : `idle wake every ${idle_wake_ms} ms`}.`,
      };
    },
  });
}

function intervalText(ms: number) {
  if (ms % 60_000 !== 0) return `${ms} ms`;
  const minutes = ms / 60_000;
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

// Stable identity order, not display names (which may be reused). Continue after the previous
// recipient even if it has left or is currently ineligible.
function nextQuiescenceRecipient<T extends { id: string }>(candidates: T[], last: string | null): T | undefined {
  const ordered = [...candidates].sort((a, b) => a.id.localeCompare(b.id));
  return ordered.find((t) => last === null || t.id.localeCompare(last) > 0) ?? ordered[0];
}

interface Hooks {
  eligible: (t: Trajectory) => boolean;
  busy: () => (t: Trajectory) => boolean;
  deliver: (t: Trajectory) => Promise<void>;
  changed: () => void;
}

export function createIdleAttention(store: Store, hooks: Hooks) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const eligible = (t: Trajectory) => hooks.eligible(t) && !store.selectWait(t.id) && !store.hasPendingWake(t.id);

  // A wake is an ordinary factual delivery. Its scheduling timestamp and durable recovery
  // marker commit with the fact, so a restart cannot duplicate or strand an undelivered wake.
  function wake(t: Trajectory, fact: string, record: () => void) {
    store.transaction(() => {
      record();
      store.addFact(t.id, fact, { wake: true });
      store.taskExecution.defer(t.id);
    });
    void hooks.deliver(t).catch(() => {});
  }

  type Task = ReturnType<Store["taskSummaries"]>[number];

  function relevantTasks(tasks: Task[]) {
    const children = new Map<number, Task[]>();
    for (const task of tasks) {
      if (task.parent_id === null) continue;
      const siblings = children.get(task.parent_id) ?? [];
      siblings.push(task);
      children.set(task.parent_id, siblings);
    }
    const queue = tasks.filter((t) => t.status === "ready" && t.participants.length > 0);
    const relevant = new Map<number, Task>();
    while (queue.length) {
      const task = queue.pop()!;
      if (relevant.has(task.id)) continue;
      relevant.set(task.id, task);
      queue.push(...(children.get(task.id) ?? []));
    }
    return [...relevant.values()];
  }

  // The summary reader publishes immutable snapshots. Reuse the dependency
  // graph, not eligibility or activity, while unrelated host events arrive.
  function plan(snapshot: Task[]) {
    const tasks = relevantTasks(snapshot);
    const members = new Set(tasks.flatMap((t) => t.participants.map((p) => p.id)));
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const checked = snapshot.filter(
      (t) => t.quiescent_since !== null || (t.status === "ready" && t.participants.length > 0),
    );
    return { snapshot, tasks, taskById, members, checked };
  }
  let last: ReturnType<typeof plan> | undefined;

  function busyTaskIds({ tasks, taskById, members }: ReturnType<typeof plan>, trajectories: Trajectory[]) {
    if (!tasks.length) return new Set<number>();
    const decisions = store.elicitations.pendingOwners();
    const waitingNames = new Set(decisions.map((e) => e.requester));
    const waitingTasks = new Set([...decisions.map((e) => e.task), ...store.consultations.active().map((c) => c.task)]);
    const busy = hooks.busy();
    const active = store.taskExecution.busyOwners(tasks.map((task) => task.id));
    const busyAgents = new Set(trajectories.filter((t) => members.has(t.id) && busy(t)).map((t) => t.id));
    const busyTasks = new Set<number>();
    // Actual activity and human dependencies propagate to ancestors, regardless of a child's
    // status or whether the run owner is still a participant.
    for (const task of tasks) {
      if (
        waitingTasks.has(task.id) ||
        task.participants.some((p) => busyAgents.has(p.id) || waitingNames.has(p.name)) ||
        active.has(task.id)
      ) {
        let current: number | null = task.id;
        while (current !== null && !busyTasks.has(current)) {
          busyTasks.add(current);
          current = taskById.get(current)?.parent_id ?? null;
        }
      }
    }
    return busyTasks;
  }

  function taskRecipient(task: Task, byId: Map<string, Trajectory>) {
    const candidates = task.participants.flatMap((p) => {
      const t = byId.get(p.id);
      if (!t || !eligible(t)) return [];
      const owner = store.accounting.prospectiveOwner(t.id);
      return owner === null || owner === task.id ? [t] : [];
    });
    return nextQuiescenceRecipient(candidates, task.quiescence_last_recipient);
  }

  type Checked = { deadline: number; changed: boolean };
  const none: Checked = { deadline: Infinity, changed: false };
  function checkTask(task: Task, busy: Set<number>, byId: Map<string, Trajectory>, now: number): Checked {
    const quiescent =
      task.status === "ready" &&
      task.participants.length > 0 &&
      !busy.has(task.id) &&
      store.taskExecution.mode(task.id) === "enabled";
    if (!quiescent) {
      if (task.quiescent_since === null) return none;
      store.setTaskQuiescent(task.id, null);
      return { ...none, changed: true };
    }
    const at = new Date(now).toISOString();
    const since = task.quiescent_since ?? at;
    const changed = task.quiescent_since === null;
    if (changed) store.setTaskQuiescent(task.id, since);
    const recipient = taskRecipient(task, byId);
    if (!recipient) return { ...none, changed };
    const due = quiescenceWakeDue(since, task.quiescence_last_wake_at);
    if (due > now) return { deadline: due, changed };
    wake(
      recipient,
      `Task #${task.id} (${task.title}) has been quiescent for ${Math.floor((now - Date.parse(since)) / 60_000)} minutes. All participants (${task.participants.length}) are idle, no task or descendant work is active, and the task remains ready.`,
      () => {
        store.recordQuiescenceWake(task.id, recipient.id, at);
      },
    );
    return { ...none, changed: true };
  }

  function checkTrajectory(t: Trajectory, now: number): Checked {
    if (t.idle_wake_ms === null || !eligible(t)) return none;
    const due = idleWakeDue(t.idle_since, t.idle_last_wake_at, t.idle_wake_ms);
    if (due > now) return { deadline: due, changed: false };
    wake(t, `Your configured idle wake interval of ${intervalText(t.idle_wake_ms)} has elapsed.`, () =>
      store.recordIdleWake(t.id, new Date(now).toISOString()),
    );
    return { ...none, changed: true };
  }

  function check(now = Date.now()) {
    clearTimeout(timer);
    if (stopped) return;
    const tasks = store.taskSummaries();
    if (last?.snapshot !== tasks) last = plan(tasks);
    const trajectories = store.attentionCandidates([...last.members]);
    const byId = new Map(trajectories.map((t) => [t.id, t]));
    const busy = busyTaskIds(last, trajectories);
    const results = [
      ...last.checked.map((task) => checkTask(task, busy, byId, now)),
      ...trajectories.map((t) => checkTrajectory(t, now)),
    ];
    if (results.some((r) => r.changed)) hooks.changed();
    const deadline = results.reduce((first, r) => Math.min(first, r.deadline), Infinity);
    if (deadline !== Infinity) timer = setTimeout(check, Math.max(0, Math.min(2_147_483_647, deadline - Date.now())));
  }

  return {
    check,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
