import { useContext, useEffect, useMemo, useState } from "react";
import { introspect, onHostEvent, type HostState } from "./api.ts";
import { Live } from "./facts.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { showActivity, type TimeEvent } from "./time-inspector.tsx";

import { sql } from "./handoff-sample.ts";
export type Handoff = TimeEvent & {
  kind: "handoff";
  from: string;
  sender: string;
  receiver: string;
  lane: string;
  sent: number;
  message: number;
  record: { lane: string; id: string };
};
const stamp = (t: number) => new Date(t).toLocaleTimeString([], { hourCycle: "h23" });
type Roster = readonly { id: string; name: string }[];
function deliveries(rows: unknown[][], agents: Roster): Handoff[] {
  const names = new Map(agents.map((t) => [t.id, t.name]));
  const items: Handoff[] = [];
  for (const [message, sender, receiver, start, end, id] of rows as [
    number,
    string,
    string,
    string,
    string,
    string,
  ][]) {
    if (message === null) continue;
    const from = names.get(sender),
      lane = names.get(receiver);
    const sent = Date.parse(start),
      at = Date.parse(end);
    if (!from || !lane || !Number.isFinite(sent) || !Number.isFinite(at)) continue;
    const label = `${from} → ${lane}`;
    items.push({
      kind: "handoff",
      from,
      sender,
      receiver,
      lane,
      sent,
      at,
      message,
      record: { lane, id },
      label,
      fact: `${label} · Message ${message} · Sent ${stamp(sent)} · Delivered ${stamp(at)}`,
    });
  }
  return items.sort((a, b) => a.at - b.at || a.message - b.message || a.lane.localeCompare(b.lane));
}

// One bounded tail for the whole chart, never a read per agent or hover.
// Skip the day strip, pause in background and coalesce busy host updates.
export function useHandoffs(state: HostState, duration: number, until?: number, agents?: Roster) {
  const live = useContext(Live);
  const [snapshot, set] = useState<{ key: string; rows: unknown[][] | null }>();
  const key = `${duration}:${until}`;
  useEffect(() => {
    if (!live || !duration) return;
    const controller = new AbortController();
    const { signal } = controller;
    let busy = false,
      dirty = false,
      timer = 0;
    function schedule() {
      dirty = true;
      if (!timer && !busy && !document.hidden) timer = window.setTimeout(load, 3500);
    }
    async function load() {
      timer = 0;
      if (signal.aborted || document.hidden) return;
      busy = true;
      dirty = false;
      const end = until ?? Date.now();
      try {
        const result = await introspect(sql, signal, [
          new Date(end - duration).toISOString(),
          new Date(end).toISOString(),
        ]);
        if (!signal.aborted) set({ key, rows: "rows" in result ? result.rows : null });
      } catch {
        if (!signal.aborted) set({ key, rows: null });
      } finally {
        busy = false;
        if (dirty && !signal.aborted) schedule();
      }
    }
    const stop = onHostEvent((event) => {
      if (until === undefined && event.type === "state") schedule();
    });
    document.addEventListener("visibilitychange", schedule);
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      stop();
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [key, duration, until, live]);
  const sources = agents ?? state.trajectories;
  const roster = duration && sources.map((t) => `${t.id}:${t.name}`).join(",");
  return useMemo(() => {
    const data = !live ? null : snapshot?.key === key ? snapshot.rows : undefined;
    const rows = data ?? [];
    const cutoff = rows.find((row) => row[0] === null)?.[3];
    return {
      status: data === undefined ? "loading" : data === null ? "unavailable" : "ready",
      items: deliveries(rows, sources),
      since: typeof cutoff === "string" ? Date.parse(cutoff) : null,
    };
  }, [snapshot, key, roster, live]);
}
export const touches = (item: Handoff, name: string) => item.from === name || item.lane === name;
export function Handoffs({
  items,
  state,
  lane,
  moment,
  entry,
}: {
  items: Handoff[];
  state: HostState;
  lane: string;
  moment: number;
  entry: string | null | undefined;
}) {
  // Follow one person's thread across outbound deliveries: the playhead
  // opens the recipient's exact record without losing the original sender.
  const current = items.find((h) => h.lane === lane && h.record.id === entry && h.at === moment);
  const via = new URLSearchParams(location.search).get("handoffs");
  const pivot = via && current && touches(current, via) ? via : lane;
  const list = items.filter((h) => touches(h, pivot));
  if (!list.length) return null;
  const here = current ? list.indexOf(current) : -1;
  const index = here < 0 ? list.findIndex((h) => h.at >= moment) : here;
  const split = index < 0 ? list.length : index;
  const adjacent = [list[split - 1], list[here < 0 ? split : split + 1]];
  return (
    <nav className="time-handoffs" aria-label={`Surrounding handoffs for ${pivot}`}>
      <span title="Recent direct deliveries between agents in this window">Handoffs · {pivot}</span>
      {adjacent.map((item, i) => {
        if (!item) return null;
        const peer = item.from === pivot ? item.lane : item.from;
        const direction = item.from === pivot ? "To" : "From";
        return (
          <button
            key={i}
            title={item.fact}
            aria-label={`${i ? "Next" : "Previous"} handoff · ${item.fact}`}
            onClick={() => showActivity(item, pivot)}
          >
            {!i && "‹"}
            <Mark state={state} name={peer} size="xs" />
            <strong>
              {direction} {peer}
            </strong>
            <time>{stamp(item.at)}</time>
            {!!i && "›"}
          </button>
        );
      })}
      {here >= 0 && (
        <span>
          Message {list[here]!.message} · {list[here]!.label}
        </span>
      )}
    </nav>
  );
}

// Counts are direct, delivered mail in the sample. An arc may be visually
// coincident with another; both directions have independent hit targets here.
export function PairReadout({ items, state, pair }: { items: Handoff[]; state: HostState; pair: string[] }) {
  if (!items.length) return null;
  return (
    <nav className="time-pair" aria-label="Sampled direct deliveries">
      {pair.map((from, i) => {
        const to = pair[1 - i]!;
        const sent = items.filter((h) => h.from === from && h.lane === to);
        const last = sent.at(-1);
        return (
          <button
            key={from}
            disabled={!last}
            onClick={() => last && showActivity(last, from)}
            title={last ? `Inspect latest · ${last.fact}` : "No sampled deliveries in this direction"}
          >
            <span style={agentStyle(state, from)}>{from}</span> → <span style={agentStyle(state, to)}>{to}</span>
            <b>{sent.length}</b>
            <small>{last ? `Latest ${stamp(last.at)} ›` : "No deliveries in sample"}</small>
          </button>
        );
      })}
    </nav>
  );
}
