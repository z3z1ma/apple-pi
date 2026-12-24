import { useMemo } from "react";
import { actionTitle } from "./action-title.ts";
import { forMe } from "./identity.ts";
// Plain words built from host facts, shared by every area that prints them.
import type { HostState, TrajectoryInfo } from "./api.ts";
import { when } from "./time.tsx";
export { Live, useNow } from "./time.tsx";

export function elapsed(from: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return h
    ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
    : `${m}:${String(sec).padStart(2, "0")}`;
}

export function age(from: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(from)) / 1000));
  return s < 60
    ? `${s}s`
    : s < 3600
      ? `${Math.floor(s / 60)}m`
      : s < 86400
        ? `${Math.floor(s / 3600)}h`
        : `${Math.floor(s / 86400)}d`;
}

const STEPS: [number, string][] = [
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "k"],
];
export const tokens = (n: number) => {
  const [size, unit] = STEPS.find(([size]) => n >= size) ?? [1, ""];
  return size === 1 ? String(n) : `${(n / size).toFixed(1)}${unit}`;
};
export { dollars } from "./cost.ts";

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const NOTHING_RUNS = "nothing is running";

// What Stop all ends, from the state the page has.
export function stopsAll(state: HostState) {
  const runs = state.trajectories.filter((t) => t.state === "running").length;
  const background = state.commands.filter((c) => c.background).length;
  const parts = [
    runs && counted(runs, "working agent", "working agents"),
    state.commands.length - background && counted(state.commands.length - background, "command", "commands"),
    background && counted(background, "monitor", "monitors"),
  ].filter(Boolean);
  return parts.length
    ? `stops ${parts.slice(0, -1).join(", ")}${parts.length > 1 ? " and " : ""}${parts.at(-1)}`
    : NOTHING_RUNS;
}

// The context estimate the host printed in an inference's readings; earlier hosts wrote "context about".
export function contextOf(readings: string) {
  const match = /context (?:about )?(\d+) of (\d+) tokens/.exec(readings);
  return match ? { used: Number(match[1]), window: Number(match[2]) } : null;
}

export type Ring = "inferring" | "waiting" | "settled" | null;

// What a trajectory is doing, in host facts: one short word, the words that follow it, the ring around its mark and
// whether it waits for the human. Every place that names a trajectory's state takes its word from here.
export function activity(state: HostState, t: TrajectoryInfo, now: number) {
  const { commandsOf, elicitations, decisions } = indexOf(state);
  const elicitation = elicitations.get(t.id);
  const decision = decisions.get(t.id);
  const commands = commandsOf.get(t.name) ?? [];
  const foreground = commands.find((c) => !c.background);
  const watcher = commands.find((c) => c.background && c.steer_lines && c.state === "running");
  const background = commands.find((c) => c.background && c.state === "running");
  const inference = t.inference?.stop_reason === null ? t.inference : null;
  const failed = t.state !== "running" && t.inference?.stop_reason === "error";
  const ask = asked(elicitation, decision);
  const details = { ask, foreground, watcher, background, inference, failed };
  const { word, detail, ring } =
    t.state === "running" ? runningActivity(state, details, now) : settledActivity(t, details, now);
  const words = `${word}${detail ? ` · ${detail}` : ""}`;
  return {
    word,
    detail,
    words,
    ring,
    needs: Boolean(ask),
    ...details,
    failed: failed || runFailed(t),
  };
}

function asked(
  elicitation: NonNullable<HostState["elicitations"]>[number] | undefined,
  decision: NonNullable<HostState["consultations"]>[number] | undefined,
) {
  if (elicitation) return { kind: "elicitation", id: elicitation.id, at: elicitation.createdAt };
  if (decision) return { kind: "consultation", id: decision.id, at: decision.createdAt };
  return undefined;
}

const runFailed = (t: TrajectoryInfo) => t.state === "idle" && t.last_completion?.outcome === "failure";

type ActivityDetails = {
  ask: ReturnType<typeof asked>;
  foreground: HostState["commands"][number] | undefined;
  watcher: HostState["commands"][number] | undefined;
  background: HostState["commands"][number] | undefined;
  inference: TrajectoryInfo["inference"];
  failed: boolean;
};
const selectWaitText = (wait: NonNullable<TrajectoryInfo["select_wait"]>) => {
  const condition = wait.conditions
    ? `${wait.mode === "any" ? "any of" : "all"} ${wait.conditions} ${wait.conditions === 1 ? "condition" : "conditions"}`
    : "timeout";
  return wait.deadline_ms === null ? condition : `${condition} · until ${new Date(wait.deadline_ms).toISOString()}`;
};
const status = (word: string, detail = "", ring: Ring = null) => ({ word, detail, ring });
function runningActivity(state: HostState, { foreground, inference }: ActivityDetails, now: number) {
  if (foreground?.state === "queued")
    return status(
      "waits for Bash",
      `needs ${foreground.load}, ${Math.max(0, state.bash.total - state.bash.reserved)} free`,
      "waiting",
    );
  if (foreground) {
    const title = actionTitle({ name: "bash", arguments: { command: foreground.command } });
    return status("bash", `${elapsed(foreground.started_at ?? foreground.queued_at, now)} · ${title}`);
  }
  if (inference)
    return status("inferring", `inference ${inference.id} · ${elapsed(inference.created_at, now)}`, "inferring");
  return status("running");
}
function completedActivity(t: TrajectoryInfo, now: number) {
  const completion = t.last_completion;
  if (!completion || completion.outcome === "suspended") return null;
  const word = { success: "finished", failure: "failed", cancelled: "cancelled", interrupted: "interrupted" }[
    completion.outcome
  ];
  return status(word, `run ${completion.runId} · ${when(completion.completedAt, now)}`, "settled");
}
function settledActivity(t: TrajectoryInfo, { ask, watcher, background, failed }: ActivityDetails, now: number) {
  if (ask) return status("waits for you", `${ask.kind === "elicitation" ? "decision" : ask.kind} ${ask.id}`);
  if (t.select_wait) return status("awaiting events", selectWaitText(t.select_wait), "waiting");
  if (watcher) return status("waits for a line", `stdout of process ${watcher.pgid}`, "waiting");
  if (t.interrupted) return status("interrupted", "cut off by a host restart", "settled");
  if (failed && t.inference)
    return status(
      "failed",
      `inference ${t.inference.id}${t.inference.error ? ` · ${t.inference.error}` : ""}`,
      "settled",
    );
  return completedActivity(t, now) ?? idleActivity(t, background, now);
}
function idleActivity(t: TrajectoryInfo, background: ActivityDetails["background"], now: number) {
  if (t.last_entry_at)
    return status(
      "settled",
      background ? `command ${background.id} runs in the background` : when(t.last_entry_at, now),
      "settled",
    );
  return status("no entries yet", "", "settled");
}

// The state's facts by agent name and the agent tree, built once per state.
const indexes = new WeakMap<HostState, ReturnType<typeof buildIndex>>();
export const indexOf = (state: HostState) =>
  indexes.get(state) ?? (indexes.set(state, buildIndex(state)), indexes.get(state)!);

function appendTo<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const group = map.get(key);
  if (group) group.push(value);
  else map.set(key, [value]);
}

// Side threads remain ordinary trajectories for exact records, identity and activity;
// the primary roster and its navigation omit their generated identities.
export const primaryAgents = (state: HostState | undefined) => state?.trajectories.filter((t) => !t.sideThread) ?? [];

function primaryTree(state: HostState, byName: Map<string, TrajectoryInfo>) {
  const kids = new Map<string | null, TrajectoryInfo[]>();
  for (const t of primaryAgents(state)) {
    let up = originOf(t);
    // A normal child of a hidden side thread still belongs in the primary roster.
    while (up !== null && byName.get(up)?.sideThread) up = originOf(byName.get(up)!);
    appendTo(kids, up !== null && byName.has(up) ? up : null, t);
  }
  return kids;
}

// Host deltas preserve an unchanged trajectories list. Never reuse this
// projection for a replacement list, even if its IDs and order are identical.
const rosters = new WeakMap<HostState["trajectories"], ReturnType<typeof rosterIndex>>();
function rosterIndex(state: HostState) {
  const byName = new Map<string, TrajectoryInfo>();
  const byId = new Map<string, TrajectoryInfo>();
  const creationByName = new Map<string, number>();
  const creationById = new Map<string, number>();
  state.trajectories.forEach((t, i) => {
    byName.set(t.name, t);
    byId.set(t.id, t);
    creationByName.set(t.name, i);
    creationById.set(t.id, i);
  });
  const kids = new Map<string | null, TrajectoryInfo[]>();
  for (const t of state.trajectories) {
    const up = originOf(t);
    const key = up !== null && byName.has(up) ? up : null;
    appendTo(kids, key, t);
  }
  const primaryKids = state.trajectories.some((t) => t.sideThread) ? primaryTree(state, byName) : kids;
  const roster: { t: TrajectoryInfo; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) =>
    primaryKids.get(parent)?.forEach((t) => (roster.push({ t, depth }), walk(t.name, depth + 1)));
  walk(null, 0);
  const order = new Map<string, number>();
  roster.forEach(({ t }, i) => order.set(t.name, i));
  const result = { byName, byId, creationByName, creationById, kids, primaryKids, roster, order };
  rosters.set(state.trajectories, result);
  return result;
}

// Preserve the first match in host order, including when the same agent
// has several pending questions. Filter for this viewer before indexing.
function byRequester<T extends { requesterId: string | null }>(items: T[]) {
  const first = new Map<string | null, T>();
  for (const item of items) if (!first.has(item.requesterId)) first.set(item.requesterId, item);
  return first;
}
function buildIndex(state: HostState) {
  const commandsOf = new Map<string, HostState["commands"]>();
  for (const c of state.commands) appendTo(commandsOf, c.trajectory, c);
  return {
    ...(rosters.get(state.trajectories) ?? rosterIndex(state)),
    elicitations: byRequester(
      (state.elicitations ?? []).filter((e) => forMe(e.targetPerson?.id) && e.status === "pending"),
    ),
    decisions: byRequester(
      (state.consultations ?? []).filter(
        (c) => forMe(c.targetPerson?.id) && c.phase === "awaiting_decision" && c.elicitationId === null,
      ),
    ),
    commandsOf,
  };
}

// Every agent under one, in roster order.
export function below(state: HostState, name: string): TrajectoryInfo[] {
  const { kids } = indexOf(state);
  return (kids.get(name) ?? []).flatMap((t) => [t, ...below(state, t.name)]);
}

// An agent is quiet when it is settled, asks nothing and the human has seen everything it wrote; every other agent
// is active. An agent without entries is active: it waits for its first message.
export function quiet(state: HostState, t: TrajectoryInfo, unseen: number) {
  const doing = activity(state, t, 0);
  return (
    ["settled", "failed", "finished", "cancelled"].includes(doing.word) &&
    !doing.background &&
    t.pending === 0 &&
    unseen === 0
  );
}

// The floor's order of need: what asks the human, what failed, what was cut off, what works, then the rest.
export function needOf(state: HostState, t: TrajectoryInfo) {
  const doing = activity(state, t, 0);
  return doing.needs
    ? 0
    : doing.failed
      ? 1
      : t.interrupted || t.last_completion?.outcome === "interrupted"
        ? 2
        : t.state === "running" || t.select_wait || doing.watcher || doing.background
          ? 3
          : 4;
}

// The agent a trajectory sits under: the one it was forked from, else the one that started it.
export const originOf = (t: TrajectoryInfo) => (t.detached ? null : (t.parent ?? t.started_by));

// The top-level agent above a trajectory, or null when it is top level itself.
export function topOf(state: HostState, t: TrajectoryInfo) {
  const { byName } = indexOf(state);
  let top: TrajectoryInfo | null = null;
  for (let up = byName.get(originOf(t) ?? ""); up; up = byName.get(originOf(up) ?? "")) top = up;
  return top;
}

// Who made a trajectory, from host facts; null for a fork, which names its parent instead.
export function origin(state: HostState, t: TrajectoryInfo) {
  if (t.parent) return null;
  if (t.parent_seq !== null) return `forked from a retired agent at #${t.parent_seq}`;
  if (t.started_by) return `started by ${t.started_by}`;
  if (t.starterRetired) return "started by a retired agent";
  const host = state.trajectories.find((x) => !x.detached && !x.started_by && !x.starterRetired && !x.parent);
  return host?.id === t.id ? "started by the host" : "started by you";
}

// What a Stop of this trajectory ends, said before it is pressed.
export function stops(state: HostState, name: string) {
  const commands = state.commands.filter((c) => c.trajectory === name);
  const background = commands.filter((c) => c.background).length;
  const foreground = commands.length - background;
  const parts = [
    foreground && `${foreground} command${foreground > 1 ? "s" : ""}`,
    background && `${background} monitor${background > 1 ? "s" : ""}`,
  ].filter(Boolean);
  return `stops ${name}${parts.length ? ` and ${parts.join(" and ")}` : ""}`;
}

// A form or control reads busy while the host answers its request.
export async function busy<T>(element: Element, work: Promise<T>) {
  element.setAttribute("aria-busy", "true");
  try {
    return await work;
  } finally {
    element.removeAttribute("aria-busy");
  }
}

// Most stream updates leave the task list intact. Share its index across snapshots.
const focuses = new WeakMap<HostState["tasks"], Map<string, HostState["tasks"][number]>>();
function indexFocus(tasks: HostState["tasks"]) {
  const index = new Map<string, HostState["tasks"][number]>();
  for (const task of tasks) {
    for (const person of task.participants) {
      if (person.focused && !index.has(person.name)) index.set(person.name, task);
    }
  }
  focuses.set(tasks, index);
  return index;
}
export function focusOf({ tasks }: HostState, name: string) {
  return (focuses.get(tasks) ?? indexFocus(tasks)).get(name);
}

// For marks only: preserve identity while the roster, fork relationships and hue order are unchanged.
export function useMarkRoster<T extends HostState | undefined>(state: T): T {
  const trajectories = state?.trajectories;
  const key = useMemo(
    () => JSON.stringify(trajectories?.map((t) => [t.id, t.name, t.parent, t.parent_seq])),
    [trajectories],
  );
  return useMemo(() => state, [key]);
}
