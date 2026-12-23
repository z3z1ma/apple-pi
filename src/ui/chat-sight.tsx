import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Collaborator, Sight } from "../core/collaboration.ts";
import { inFront, watchVisibility } from "./reading-visibility.ts";
import "./chat-sight.css";

type Row = { element: HTMLElement; first: number; last: number };
type Report = (sight: Sight | null) => void;
const contains = (row: Row, seq: number | null) => seq !== null && row.first <= seq && seq <= row.last;

// Local tool results share a row with their call. Use that span to locate a
// peer's marker, but publish only the public call's sequence, not private gaps.
function position(row: Row, event: PointerEvent): Sight["pointer"] {
  const rect = row.element.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  // Captured drags can leave the article. Don't project them onto the edge.
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
  return { seq: row.first, x, y };
}

function reading(rows: Row[], hover: PointerEvent | null): Sight | null {
  if (document.hidden || !rows.length) return null;
  const ids = rows.map((row) => row.first);
  const pointed = hover?.target instanceof Element ? hover.target : null;
  const row = rows.find((row) => row.element.contains(pointed ?? document.activeElement));
  return {
    first: Math.min(...ids),
    last: Math.max(...ids),
    focus: row?.first ?? null,
    pointer: row && hover ? position(row, hover) : null,
  };
}

function watch(log: HTMLElement, report: Report, render: (rows: Row[], visible: Row[]) => void) {
  const selector = log.closest(".remote-thread") ? "article.entry[data-seq]" : "article.entry[data-sight]";
  const visible = new Set<Element>();
  let rows: Row[] = [];
  let shown: Row[] = [];
  let hover: PointerEvent | null = null;
  // Pointer moves update only the sample read by the room's heartbeat. Don't
  // walk the entire history or render the transcript for every mouse event.
  function publish() {
    report(reading(shown, hover));
  }
  function update() {
    shown = rows.filter((row) => visible.has(row.element) && inFront(row.element, log));
    publish();
    render(rows, shown);
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) visible.add(target);
        else visible.delete(target);
      }
      update();
    },
    { root: log, threshold: [0, 0.001] },
  );
  function collect() {
    const next = new Set(log.querySelectorAll<HTMLElement>(selector));
    for (const { element } of rows) {
      if (next.has(element)) continue;
      observer.unobserve(element);
      visible.delete(element);
    }
    rows = Array.from(next, (element) => {
      observer.observe(element);
      const first = Number(element.dataset.seq);
      return { element, first, last: Number(element.dataset.last ?? first) };
    });
    update();
  }
  const includesRow = (node: Node) =>
    node instanceof Element && (node.matches(selector) || node.querySelector(selector));
  const changes = new MutationObserver((records) => {
    const changed = records.some(
      (record) => record.type === "attributes" || [...record.addedNodes, ...record.removedNodes].some(includesRow),
    );
    if (changed) collect();
  });
  changes.observe(log, { childList: true, subtree: true, attributeFilter: ["data-last", "data-sight", "data-seq"] });
  const events = new AbortController();
  const { signal } = events;
  function point(event: PointerEvent) {
    hover = event.pointerType === "touch" ? null : event;
    publish();
  }
  function clear() {
    hover = null;
    publish();
  }
  log.addEventListener("pointerover", point, { signal });
  log.addEventListener("pointermove", point, { signal });
  log.addEventListener("pointerleave", clear, { signal });
  log.addEventListener("pointercancel", clear, { signal });
  log.addEventListener("scroll", clear, { signal });
  log.addEventListener("focusin", clear, { signal });
  log.addEventListener("focusout", publish, { signal });
  // Coverage can change without a scroll or pointerleave. Never replay a
  // previous pointer position when this pane becomes visible again.
  const stop = watchVisibility(() => {
    hover = null;
    update();
  });
  collect();
  return () => {
    stop();
    events.abort();
    changes.disconnect();
    observer.disconnect();
    report(null);
  };
}

// Keep the label out of the transcript's selectable text and search index.
function cursor(row: Row, { key, name, color, sight }: Collaborator) {
  const pointer = sight?.pointer;
  if (!pointer || !contains(row, pointer.seq)) return null;
  const { x, y } = pointer;
  return (
    <span
      key={key}
      className="sight-pointer"
      data-name={name}
      aria-hidden="true"
      data-left={x > 0.5}
      data-above={y > 0.5}
      style={{ color, left: `${100 * x}%`, top: `${100 * y}%` }}
    >
      <svg width="18" height="18" viewBox="0 0 18 18">
        <path d="M1 1 16 7 9 9 6 16Z" fill="currentColor" stroke="white" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

function markers(row: Row, peers: Collaborator[]) {
  const here = peers.filter(({ sight }) => sight && sight.first <= row.last && row.first <= sight.last);
  if (!here.length) return null;
  // Reserve the narrowest transcript gutter; prioritize people pointing here.
  const priority = (peer: Collaborator) => Number(contains(row, peer.sight!.focus));
  here.sort((a, b) => priority(b) - priority(a));
  return createPortal(
    <>
      <span className="sight-marks" aria-hidden="true">
        {here.slice(0, 3).map(({ key, color, sight }) => (
          <i key={key} style={{ color }} data-focus={contains(row, sight!.focus)} />
        ))}
      </span>
      {here.map((peer) => cursor(row, peer))}
    </>,
    row.element,
    String(row.first),
  );
}

function locationLabel(range: string, { first, last, focus }: Sight) {
  if (focus === null) return range;
  return first === last ? `On #${focus}` : `${range} · On #${focus}`;
}

function Reader({ peer, rows, orbit }: { peer: Collaborator; rows: Row[]; orbit: boolean }) {
  const { sight, color, name, writable } = peer;
  const title = `${name} · ${writable ? "Can write" : "Read only"}`;
  const label = (
    <>
      <i style={{ color }} />
      <bdi>{name}</bdi>
    </>
  );
  if (peer.orbit || orbit || !sight)
    return (
      <span title={title}>
        {label} · {peer.orbit ? "Orbit" : "Chat"}
      </span>
    );
  const { first, last, focus } = sight;
  const range = first === last ? `#${first}` : `#${first}–${last}`;
  const target = rows.find((row) => contains(row, focus ?? first));
  const hint = target ? "Jump to message" : "Message folded or not loaded";
  return (
    <button
      type="button"
      disabled={!target}
      title={`${title} · Viewing ${range} · ${hint}`}
      aria-label={`${name} · Viewing ${range}${focus === null ? "" : ` · On #${focus}`} · ${hint}`}
      onClick={() => target?.element.scrollIntoView({ block: "center" })}
    >
      {label}
      <span>{locationLabel(range, sight)}</span>
      {target && <span aria-hidden="true">↗</span>}
    </button>
  );
}

export function ChatSight({ peers, report, orbit }: { peers: Collaborator[]; report: Report; orbit: boolean }) {
  const strip = useRef<HTMLDivElement>(null);
  const send = useRef(report);
  send.current = report;
  const [{ rows, shown }, display] = useState<{ rows: Row[]; shown: Row[] }>({ rows: [], shown: [] });
  useLayoutEffect(() => {
    if (orbit) return;
    const scope = strip.current?.closest(".record-view, main");
    const log = scope?.querySelector<HTMLElement>(".log-frame > .log");
    if (log)
      return watch(
        log,
        (value) => send.current(value),
        (rows, shown) => display({ rows, shown }),
      );
    return;
  }, []);
  return (
    <div className="chat-sight" ref={strip} role="group" aria-label="Others with this agent" hidden={!peers.length}>
      {peers.map((peer) => (
        <Reader key={peer.key} peer={peer} rows={rows} orbit={orbit} />
      ))}
      {shown.map((row) => markers(row, peers))}
    </div>
  );
}
