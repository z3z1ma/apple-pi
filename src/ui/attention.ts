// How the page reaches the human: what waits for them, what each agent added since they last looked (kept in this
// browser only, never sent to the host), which agents are quiet, the tab title and icon, and a notification when the
// page is not visible.
import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { HostState, HumanRequest, OpenChoice, TerminalInfo, Timeline, TrajectoryInfo } from "./api.ts";
import { activity, originOf, quiet, topOf } from "./facts.ts";

export type Need = {
  key: string;
  kind: "Answer" | "Private step" | "Choose";
  at: string;
  who: string | null;
  task: number | null;
  what: string;
  detail: string;
  act: () => void;
} & ({ request: HumanRequest } | { terminal: TerminalInfo } | { choice: OpenChoice });

// The Needs You sheet opens at the item with this key, or at the oldest.
export const openNeeds = (key?: string) => dispatchEvent(new CustomEvent("needs", { detail: key }));

// What waits for the human, oldest first, from host records only.
export function needsOf(state: HostState, choices: OpenChoice[]): Need[] {
  const under = (name: string | null) => {
    const t = state.trajectories.find((x) => x.name === name);
    const top = t && topOf(state.trajectories, t);
    return top ? ` · under ${top.name}` : "";
  };
  const needs = [
    ...state.requests.map((r) => ({
      key: `request:${r.id}`,
      kind: "Answer" as const,
      at: r.created_at,
      who: r.sender,
      task: r.task_id,
      what: r.body,
      detail: `${r.sender ?? "you"}${under(r.sender)} · request ${r.id}${r.task_id !== null ? ` · task ${r.task_id}` : ""}`,
      request: r,
    })),
    ...state.terminals
      .filter((t) => t.private_requested && !t.private)
      .map((t) => ({
        key: `private:${t.id}`,
        kind: "Private step" as const,
        at: t.private_requested!.at,
        who: t.private_requested!.by,
        task: null,
        what: t.private_requested!.reason,
        detail: `${t.private_requested!.by}${under(t.private_requested!.by)} · terminal ${t.id.slice(0, 8)}`,
        terminal: t,
      })),
    ...choices.map((c) => ({
      key: `choice:${c.path}@${c.revision}`,
      kind: "Choose" as const,
      at: c.created_at,
      who: null,
      task: c.task,
      what: c.questions.join(" · "),
      detail: `${c.task !== null ? `task ${c.task}` : c.agent} · ${c.name} · waits for your choice`,
      choice: c,
    })),
  ];
  return needs.map((need) => ({ ...need, act: () => openNeeds(need.key) }) as Need).sort((a, b) => a.at.localeCompare(b.at));
}

const SEEN = "apple-pi-seen";
const read = (): Record<string, number> => JSON.parse(localStorage.getItem(SEEN) ?? "{}");
let seen = read();

// The last entry of an agent the human has seen in its record, by trajectory id.
export function markSeen(id: string, seq: number) {
  if ((seen[id] ?? -1) >= seq) return;
  seen = { ...read(), [id]: seq };
  localStorage.setItem(SEEN, JSON.stringify(seen));
  dispatchEvent(new Event("seen"));
}

export function useSeen() {
  const [value, setValue] = useState(seen);
  useEffect(() => {
    const update = () => setValue((seen = read()));
    addEventListener("seen", update);
    addEventListener("storage", update);
    return () => {
      removeEventListener("seen", update);
      removeEventListener("storage", update);
    };
  }, []);
  return value;
}

// The host's records of the whole workspace, one read shared by every reader and read again after each host event.
let records: Timeline | null = null;
const readers = new Set<(records: Timeline) => void>();
let reading = false;
let again = false;
async function reload() {
  if (reading) return void (again = true);
  reading = true;
  const next = await api.timeline().catch(() => null);
  reading = false;
  if (next) readers.forEach((reader) => reader((records = next)));
  if (again) {
    again = false;
    reload();
  }
}
api.onHostEvent((event) => event.type !== "partial" && readers.size > 0 && reload());

export function useRecords() {
  const [value, setValue] = useState(records);
  useEffect(() => {
    readers.add(setValue);
    reload();
    return () => void readers.delete(setValue);
  }, []);
  return value;
}

// The entries each agent wrote, by trajectory id: everything but the human's own messages and a run's setup.
const written = new WeakMap<Timeline, Map<string, { seqs: number[]; last: number }>>();
function writtenBy(records: Timeline) {
  if (!written.has(records)) {
    const byId = new Map<string, { seqs: number[]; last: number }>();
    for (const e of records.entries) {
      const own = byId.get(e.trajectory_id) ?? { seqs: [], last: -1 };
      byId.set(e.trajectory_id, own);
      own.last = e.seq;
      if (e.source !== "human" && e.type !== "model_change" && e.type !== "thinking_level_change" && e.role !== "system") own.seqs.push(e.seq);
    }
    written.set(records, byId);
  }
  return written.get(records)!;
}

// The human's own marks on agents, kept in this browser: pins, and agents they are done with. A done agent is
// stored with its last entry then, or null when the human took it back.
const PINS = "apple-pi-pins";
const DONE = "apple-pi-done";
const local = <T,>(key: string, fallback: T): T => JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
const save = (key: string, value: unknown) => (localStorage.setItem(key, JSON.stringify(value)), dispatchEvent(new Event(key)));

function useLocal<T>(key: string, fallback: T) {
  const [value, setValue] = useState(() => local(key, fallback));
  useEffect(() => {
    const update = () => setValue(local(key, fallback));
    addEventListener(key, update);
    addEventListener("storage", update);
    return () => {
      removeEventListener(key, update);
      removeEventListener("storage", update);
    };
  }, [key]);
  return value;
}

export function togglePin(name: string) {
  const pins = local<string[]>(PINS, []);
  save(PINS, pins.includes(name) ? pins.filter((pin) => pin !== name) : [...pins, name]);
}

export const usePins = () => new Set(useLocal<string[]>(PINS, []));

const subtree = (all: TrajectoryInfo[], name: string): TrajectoryInfo[] => all.filter((t) => originOf(t) === name).flatMap((t) => [t, ...subtree(all, t.name)]);

// Done takes the agent and every agent under it off the floor and the rail, read and unpinned.
export function markDone(state: HostState, name: string) {
  const all = state.trajectories.filter((t) => t.name === name).flatMap((t) => [t, ...subtree(state.trajectories, t.name)]);
  for (const t of all) if (t.last_seq !== null) markSeen(t.id, t.last_seq);
  save(PINS, local<string[]>(PINS, []).filter((pin) => !all.some((t) => t.name === pin)));
  save(DONE, { ...local(DONE, {}), ...Object.fromEntries(all.map((t) => [t.name, t.last_seq ?? -1])) });
}

export const notDone = (name: string) => save(DONE, { ...local(DONE, {}), [name]: null });

// When the human last opened the workspace before this tab; a reload is the same visit.
const VISIT = "apple-pi-visit";
if (sessionStorage.getItem(VISIT) === null) {
  sessionStorage.setItem(VISIT, localStorage.getItem(VISIT) ?? "");
  localStorage.setItem(VISIT, new Date().toISOString());
}
const lastVisit = sessionStorage.getItem(VISIT) || null;

export type Tiers = { quiet: Set<string>; unseen: Map<string, number>; done: Set<string> };

// Which agents are quiet, how many entries of each the human has not seen, and which are done. An agent turns quiet
// only when the view changes, so nothing leaves from under the human's eyes; it turns active at once. A done agent
// comes back as soon as it works or asks again. A quiet subtree an agent started, that the human never wrote to and
// that has been quiet since before their last visit, is done without a click.
export function useTiers(state: HostState | undefined): Tiers | null {
  const seen = useSeen();
  const records = useRecords();
  const pins = usePins();
  const marked = useLocal<Record<string, number | null>>(DONE, {});
  const held = useRef<{ at: string; quiet: Set<string> } | null>(null);
  if (!state || !records) return null;
  const byId = writtenBy(records);
  const unseen = new Map<string, number>();
  const now = new Set<string>();
  for (const t of state.trajectories) {
    const own = byId.get(t.id);
    const count = (own?.seqs ?? []).filter((s) => s > (seen[t.id] ?? -1)).length;
    const behind = t.last_seq !== null && (own?.last ?? -1) < t.last_seq;
    unseen.set(t.name, count);
    if (quiet(state, t, behind ? Infinity : count)) now.add(t.name);
  }
  const at = location.pathname + location.search;
  const kept = held.current?.at === at ? new Set([...held.current.quiet].filter((name) => now.has(name))) : now;
  held.current = { at, quiet: kept };

  const wroteTo = new Set(records.messages.filter((m) => m.sender_id === null).flatMap((m) => m.deliveries.map((d) => d.trajectory_id)));
  const settledLong = (t: TrajectoryInfo) => kept.has(t.name) && lastVisit !== null && (t.last_entry_at ?? "") < lastVisit;
  const forgotten = state.trajectories.filter((root) => originOf(root) && !wroteTo.has(root.id) && [root, ...subtree(state.trajectories, root.name)].every(settledLong));
  const done = new Set<string>();
  for (const t of state.trajectories) {
    const mark = marked[t.name];
    const back = t.state === "running" || activity(state, t, 0).needs || (typeof mark === "number" && (t.last_seq ?? -1) > mark);
    const auto = mark !== null && forgotten.some((root) => root === t || subtree(state.trajectories, root.name).includes(t));
    if (!pins.has(t.name) && !back && (typeof mark === "number" || auto)) done.add(t.name);
  }
  return { quiet: kept, unseen, done };
}

function resolved(color: string) {
  const probe = document.createElement("i");
  probe.style.color = color;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

function icon(waiting: boolean) {
  const ink = resolved("var(--fg)");
  const dot = waiting ? `<circle cx="25" cy="7" r="7" fill="${resolved("var(--attn-mark)")}"/>` : "";
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13.5" fill="none" stroke="${ink}" stroke-width="2.5"/><path d="M10 11h12M13 11v11M19 11v11" stroke="${ink}" stroke-width="2.5" stroke-linecap="round"/>${dot}</svg>`,
  )}`;
}

// The tab title counts what needs the human; the icon carries a saffron dot while anything does.
export function useTabSignals(count: number) {
  useEffect(() => {
    document.title = count > 0 ? `(${count}) Apple Pi` : "Apple Pi";
    let link = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.append(link);
    }
    link.href = icon(count > 0);
  }, [count]);
}

// A new item reaches the human as a notification only while the page is not visible; choosing it opens the item.
export function useNotifications(needs: Need[], ready: boolean) {
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!ready) return;
    const fresh = known.current ? needs.filter((need) => !known.current!.has(need.key)) : [];
    known.current = new Set(needs.map((need) => need.key));
    if (document.visibilityState === "visible" || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    for (const need of fresh) {
      const notice = new Notification(`${need.kind}${need.who ? ` · ${need.who}` : ""}`, { body: need.what, tag: need.key });
      notice.onclick = () => {
        focus();
        need.act();
        notice.close();
      };
    }
  }, [needs, ready]);
}

export function useNotifyPermission() {
  const supported = typeof Notification !== "undefined";
  const [permission, setPermission] = useState(supported ? Notification.permission : "denied");
  const ask = () => Notification.requestPermission().then(setPermission);
  return { supported, permission, ask };
}
