// How the page reaches the human: what waits for them, what each trajectory added since they last looked (kept in
// this browser only, never sent to the host), the tab title and icon, and a notification when the page is not visible.
import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { HostState, HumanRequest, OpenChoice, StoredEntry, TerminalInfo, TrajectoryInfo } from "./api.ts";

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
  const needs = [
    ...state.requests.map((r) => ({
      key: `request:${r.id}`,
      kind: "Answer" as const,
      at: r.created_at,
      who: r.sender,
      task: r.task_id,
      what: r.body,
      detail: `${r.sender ?? "you"} · request ${r.id}${r.task_id !== null ? ` · task ${r.task_id}` : ""}`,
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
        detail: `${t.private_requested!.by} · terminal ${t.id.slice(0, 8)}`,
        terminal: t,
      })),
    ...choices.map((c) => ({
      key: `choice:${c.path}@${c.revision}`,
      kind: "Choose" as const,
      at: c.created_at,
      who: null,
      task: c.task,
      what: c.questions.join(" · "),
      detail: `task ${c.task} · ${c.name} · no choice recorded on this revision`,
      choice: c,
    })),
  ];
  return needs.map((need) => ({ ...need, act: () => openNeeds(need.key) }) as Need).sort((a, b) => a.at.localeCompare(b.at));
}

const SEEN = "apple-pi-seen";
const QUIET = "apple-pi-quiet";
const read = (): Record<string, number> => JSON.parse(localStorage.getItem(SEEN) ?? "{}");
const readQuiet = (): Record<string, number[]> => JSON.parse(localStorage.getItem(QUIET) ?? "{}");
let seen = read();

// The last entry of a trajectory the human has seen in its record, by trajectory id.
export function markSeen(id: string, seq: number) {
  if ((seen[id] ?? -1) >= seq) return;
  seen = { ...read(), [id]: seq };
  localStorage.setItem(SEEN, JSON.stringify(seen));
  const quiet = readQuiet();
  if (quiet[id]) localStorage.setItem(QUIET, JSON.stringify({ ...quiet, [id]: quiet[id].filter((s) => s > seq) }));
  dispatchEvent(new Event("seen"));
}

// The human's own messages and a run's setup entries, as each enters a transcript, so they never count as new.
const quietEntry = ({ source, entry }: StoredEntry) =>
  source === "human" || entry.type === "model_change" || entry.type === "thinking_level_change" || (entry.type === "message" && (entry.message as { role: string }).role === "system");
const ids = new Map<string, string>();
api.onHostEvent((event) => {
  if (event.type === "state") for (const t of event.state.trajectories) ids.set(t.name, t.id);
  else if (event.type === "entry" && quietEntry(event.entry) && ids.has(event.trajectory)) {
    const id = ids.get(event.trajectory)!;
    const quiet = readQuiet();
    localStorage.setItem(QUIET, JSON.stringify({ ...quiet, [id]: [...(quiet[id] ?? []), event.entry.seq] }));
    dispatchEvent(new Event("seen"));
  }
});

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

export function unread(seen: Record<string, number>, t: TrajectoryInfo) {
  if (t.last_seq === null) return 0;
  const from = seen[t.id] ?? -1;
  return t.last_seq - from - (readQuiet()[t.id] ?? []).filter((s) => s > from && s <= t.last_seq!).length;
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
