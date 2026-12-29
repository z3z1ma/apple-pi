import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChatFullscreen } from "./chat-focus-controls.tsx";
import { Kbd, KEYS, typing } from "./keys.tsx";
import { mainCovered } from "./route.ts";
import type { NetworkDecision } from "../core/network.ts";
import type { RemoteEntry } from "./network-api.ts";

type Viewport = RefObject<HTMLDivElement | null>;
function available(event: KeyboardEvent) {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    !event.altKey &&
    !mainCovered() &&
    event.target instanceof HTMLElement &&
    !event.target.closest(".panel, .xterm, dialog, [popover]:popover-open:not(#drawer)") &&
    !document.querySelector("dialog[open]")
  );
}

// Read-only navigation. Never relay a key to a local agent or invoke owner actions.
function move(log: HTMLElement, key: string) {
  const turn = key === "[" || key === "]";
  const backwards = key === "k" || key === "[" || key === "ArrowUp";
  const rows = [...log.querySelectorAll<HTMLElement>(turn ? ".entry[data-turn]" : ".entry")];
  const current = rows.findIndex((row) => row.contains(document.activeElement));
  if (!turn && current < 0) return rows.at(-1);
  if (current >= 0) return rows[current + (backwards ? -1 : 1)];
  const top = log.getBoundingClientRect().top;
  return backwards
    ? rows.findLast((r) => r.getBoundingClientRect().top < top - 1)
    : rows.find((r) => r.getBoundingClientRect().top > top + 1);
}

function navKey(event: KeyboardEvent, log: HTMLElement) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || typing(event.target)) return false;
  if (["j", "k", "[", "]"].includes(event.key)) return true;
  return (
    ["ArrowDown", "ArrowUp"].includes(event.key) &&
    event.target instanceof HTMLElement &&
    log.contains(event.target) &&
    event.target.matches(".entry, .log")
  );
}

function useEntryKeys(viewport: Viewport, pause: () => void, resume: () => void) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const log = viewport.current;
      if (!log || !available(event) || !navKey(event, log)) return;
      event.preventDefault();
      const next = move(log, event.key);
      if (!next) {
        if (event.key === "]") resume();
        return;
      }
      pause();
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: event.key === "[" || event.key === "]" ? "start" : "nearest" });
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
}

// Search only the loaded projection, including collapsed tool text. The owner's
// full-text index contains private fields and is never used by this surface.
function matches(viewport: HTMLElement, query: string) {
  const hits = new Map<HTMLElement, HTMLElement>();
  for (const el of viewport.querySelectorAll<HTMLElement>(
    ".entry :is(.by, .said, .remote-tool summary, .remote-tool pre)",
  )) {
    const row = el.closest<HTMLElement>(".entry")!;
    if (!hits.has(row) && el.textContent.toLowerCase().includes(query)) hits.set(row, el);
  }
  return hits;
}

// Select a real glyph range where possible. Markdown can split a phrase between
// nodes, in which case the enclosing entry's highlight is still useful.
function reveal(element: HTMLElement, query: string) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    const at = text.toLowerCase().indexOf(query);
    if (at < 0 || at + query.length > text.length) continue;
    const detail = node.parentElement?.closest("details");
    if (detail) detail.open = true;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + query.length);
    if (CSS.highlights && typeof Highlight !== "undefined") CSS.highlights.set("record-match", new Highlight(range));
    return range;
  }
  return;
}
function showHit(element: HTMLElement, query: string, log: HTMLElement) {
  const range = reveal(element, query);
  element.scrollIntoView({ block: "center" });
  if (!range) return;
  const pre = element.closest("pre");
  if (pre) center(pre, range);
  center(log, range);
}
function center(scroll: HTMLElement, range: Range) {
  const top = range.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
  if (top < 0 || top > scroll.clientHeight - 20) scroll.scrollTop += top - scroll.clientHeight / 2;
}
function useMatches(viewport: Viewport, entries: RemoteEntry[] | undefined, query: string) {
  const [rows, setRows] = useState(new Map<HTMLElement, HTMLElement>());
  const [chosen, choose] = useState<HTMLElement>();
  useLayoutEffect(() => {
    const hits = query && viewport.current ? matches(viewport.current, query) : new Map<HTMLElement, HTMLElement>();
    setRows(hits);
    choose((old) => (old && hits.has(old) ? old : [...hits.keys()].at(-1)));
  }, [entries, query, viewport]);
  const element = chosen && rows.get(chosen);
  useLayoutEffect(() => {
    if (!chosen || !element || !query || !element.textContent.toLowerCase().includes(query)) return;
    chosen.classList.add("highlight");
    showHit(element, query, viewport.current!);
    return () => {
      chosen.classList.remove("highlight");
      CSS.highlights?.delete("record-match");
    };
  }, [chosen, element, query, viewport]);
  const order = [...rows.keys()];
  const i = chosen ? order.indexOf(chosen) : -1;
  const step = (by: number) => choose(order[(i + by + order.length) % order.length]);
  return { count: rows.size, i, step, seq: chosen?.dataset.seq };
}

function DecisionJump({ items, viewport, pause }: { items: NetworkDecision[]; viewport: Viewport; pause: () => void }) {
  const pending = items.filter((i) => !i.status || i.status === "pending");
  function jump(key: string) {
    const card = viewport.current?.querySelector<HTMLElement>(`[data-shared-decision="${key}"]`);
    if (!card) return;
    pause();
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "start" });
  }
  const key = (item: NetworkDecision) => `${item.type}:${item.id}`;
  if (!pending.length) return null;
  if (pending.length === 1)
    return (
      <button type="button" className="btn small" onClick={() => jump(key(pending[0]!))}>
        1 open decision
      </button>
    );
  return (
    <select aria-label="Jump to open decision" value="" onChange={(e) => jump(e.target.value)}>
      <option disabled value="">
        {pending.length} open decisions
      </option>
      {pending.map((item) => (
        <option key={key(item)} value={key(item)}>
          #{item.id} · {item.title}
        </option>
      ))}
    </select>
  );
}

export function TranscriptControls({
  viewport,
  entries,
  decisions,
  failed,
  more,
  loading,
  pause,
  resume,
}: {
  viewport: Viewport;
  entries: RemoteEntry[] | undefined;
  decisions: NetworkDecision[];
  failed: boolean;
  more: boolean;
  loading: boolean;
  pause: () => void;
  resume: () => void;
}) {
  const [open, show] = useState(false);
  const [text, edit] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  const query = text.trim().toLowerCase();
  const { count, i, step, seq } = useMatches(viewport, entries, query);
  useEntryKeys(viewport, pause, resume);
  useEffect(() => {
    function find(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== "f" || !available(event))
        return;
      event.preventDefault();
      show(true);
      field.current?.select();
    }
    addEventListener("keydown", find);
    return () => removeEventListener("keydown", find);
  }, []);
  useLayoutEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  function close() {
    edit("");
    show(false);
    if (toggle.current?.getClientRects().length) toggle.current.focus();
    else viewport.current?.focus();
  }
  return (
    <div className="record-toolbar">
      <strong>Shared transcript</strong>
      {failed ? (
        <span role="status">Decisions unavailable</span>
      ) : (
        <DecisionJump items={decisions} viewport={viewport} pause={pause} />
      )}
      {entries && <span className="remote-loaded">{entries.length} loaded</span>}
      <button
        className="btn record-find-toggle"
        ref={toggle}
        aria-controls={id}
        aria-expanded={open}
        onClick={() => (open ? close() : show(true))}
      >
        Find <Kbd of={KEYS.record.find} />
      </button>
      <ChatFullscreen />
      <div
        id={id}
        className="record-find"
        role="search"
        hidden={!open}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            close();
          }
        }}
      >
        <div className="record-find-controls">
          <input
            ref={field}
            type="search"
            aria-label="Find in loaded entries"
            placeholder="Find in loaded entries…"
            value={text}
            onChange={(event) => {
              pause();
              edit(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (count) step(event.shiftKey ? -1 : 1);
            }}
          />
          {([-1, 1] as const).map((by) => (
            <button
              key={by}
              className="btn"
              disabled={!count}
              aria-label={by === 1 ? "Next match" : "Previous match"}
              onClick={() => step(by)}
            >
              {by === 1 ? "↓" : "↑"}
            </button>
          ))}
          <button className="btn" aria-label="Close find" onClick={close}>
            ×
          </button>
        </div>
        <div className="remote-find-scope">
          <span role="status" className="record-find-count">
            {query &&
              (count ? `#${seq} · ${i + 1} of ${count} ${count === 1 ? "entry" : "entries"} · ` : "No matches · ")}
            {entries
              ? `${entries.length} loaded${loading ? " · Loading earlier…" : more ? " · Scroll up for more" : ""}`
              : "No entries loaded"}
          </span>
        </div>
      </div>
    </div>
  );
}
