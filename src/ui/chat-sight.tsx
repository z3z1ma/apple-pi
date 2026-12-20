import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Collaborator, Sight } from "../core/collaboration.ts";
import "./chat-sight.css";

type Row = { element: HTMLElement; first: number; last: number };
type Report = (sight: Sight | null) => void;
const contains = (row: Row, seq: number | null) => seq !== null && row.first <= seq && seq <= row.last;

// Local tool results share a row with their call. Use that span to locate a
// peer's marker, but publish only the public call's sequence, not private gaps.
function reading(rows: Row[], focus: Element | null): Sight | null {
  if (document.hidden || !rows.length) return null;
  const ids = rows.map((row) => row.first);
  return {
    first: Math.min(...ids),
    last: Math.max(...ids),
    focus: rows.find((row) => row.element.contains(focus))?.first ?? null,
  };
}

function watch(log: HTMLElement, report: Report, render: (rows: Row[], visible: Row[]) => void) {
  const selector = log.closest(".remote-thread") ? "article.entry[data-seq]" : "article.entry[data-sight]";
  const visible = new Set<Element>();
  let rows: Row[] = [];
  let hover: Element | null = null;
  let previous = "";
  function update() {
    const shown = rows.filter((row) => visible.has(row.element));
    const sight = reading(shown, hover ?? document.activeElement);
    const key = JSON.stringify(sight);
    if (key !== previous) report(sight);
    previous = key;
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
    { root: log },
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
  function point(target: EventTarget | null) {
    const row = target instanceof Element ? target.closest(selector) : null;
    if (row === hover) return;
    hover = row;
    update();
  }
  log.addEventListener("pointerover", (e) => point(e.target), { signal });
  log.addEventListener("pointerleave", () => point(null), { signal });
  log.addEventListener(
    "focusin",
    () => {
      hover = null;
      update();
    },
    { signal },
  );
  log.addEventListener("focusout", update, { signal });
  document.addEventListener("visibilitychange", update, { signal });
  collect();
  return () => {
    events.abort();
    changes.disconnect();
    observer.disconnect();
    report(null);
  };
}

function markers(row: Row, peers: Collaborator[]) {
  const here = peers.filter(({ sight }) => sight && sight.first <= row.last && row.first <= sight.last);
  if (!here.length) return null;
  // Reserve the narrowest transcript gutter; prioritize people pointing here.
  const priority = (peer: Collaborator) => Number(contains(row, peer.sight!.focus));
  here.sort((a, b) => priority(b) - priority(a));
  return createPortal(
    <span className="sight-marks" aria-hidden="true">
      {here.slice(0, 3).map(({ key, color, sight }) => (
        <i key={key} style={{ color }} data-focus={contains(row, sight!.focus)} />
      ))}
    </span>,
    row.element,
    String(row.first),
  );
}

function Reader({ peer, rows }: { peer: Collaborator; rows: Row[] }) {
  const { sight, color, name, writable } = peer;
  const title = `${name} · ${writable ? "Can write" : "Read only"}`;
  const label = (
    <>
      <i style={{ color }} />
      <bdi>{name}</bdi>
    </>
  );
  if (!sight) return <span title={title}>{label}</span>;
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
      <span>
        {range}
        {focus !== null && first !== last && ` · On #${focus}`}
      </span>
      {target && <span aria-hidden="true">↗</span>}
    </button>
  );
}

export function ChatSight({ peers, report }: { peers: Collaborator[]; report: Report }) {
  const strip = useRef<HTMLDivElement>(null);
  const send = useRef(report);
  send.current = report;
  const [{ rows, shown }, display] = useState<{ rows: Row[]; shown: Row[] }>({ rows: [], shown: [] });
  useLayoutEffect(() => {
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
    <div className="chat-sight" ref={strip} role="group" aria-label="Others in this chat" hidden={!peers.length}>
      {peers.map((peer) => (
        <Reader key={peer.key} peer={peer} rows={rows} />
      ))}
      {shown.map((row) => markers(row, peers))}
    </div>
  );
}
