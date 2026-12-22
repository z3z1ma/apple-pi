import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { PAGE, type HostState } from "./api.ts";
import { Mark } from "./marks.tsx";
import { useSearch, type Hit } from "./workspace-search.ts";
import "./context-finder.css";

type Props = { state: HostState; name: string; refs: string[]; attach: (refs: string[]) => void };
type Choice = {
  ref: string;
  agent: string | null;
  label: string;
  at: string;
  before: string;
  match: string;
  after: string;
};

// Freeze recents while the finder is open: new answers shouldn't move the
// keyboard cursor or change the identity of a selection under the pointer.
function recentReplies(state: HostState): Choice[] {
  return state.trajectories
    .flatMap((t) =>
      t.last_text_id && t.last_text
        ? [
            {
              ref: `entry:${t.name}/${t.last_text_id}`,
              agent: t.name,
              label: "Latest reply",
              at: t.last_text_at ?? t.created_at,
              before: "",
              match: "",
              after: t.last_text.slice(0, 320),
            },
          ]
        : [],
    )
    .sort((a, b) => b.at.localeCompare(a.at));
}

// Collect the same whole entry as A in the transcript, not the abbreviated
// search snippet. Identical-looking results have distinct ids and stay separate.
function choice(hit: Hit, query: string): Choice {
  const { text, offset, address, entry, seq, agent, task, at } = hit;
  const end = offset + Array.from(query).length;
  const chars = Array.from(text);
  return {
    ref: entry ? `entry:${address}/${entry}` : `message:${seq}`,
    agent,
    at,
    label: entry ? `#${seq} · ${hit.field}` : `Task ${task} · message ${seq}`,
    before: (offset > 52 ? "…" : "") + chars.slice(Math.max(0, offset - 52), offset).join(""),
    match: chars.slice(offset, end).join(""),
    after: chars.slice(end).join(""),
  };
}

function toggle(selected: Map<string, Choice>, item: Choice) {
  const next = new Map(selected);
  if (!next.delete(item.ref)) next.set(item.ref, item);
  return next;
}

function status(query: string, search: ReturnType<typeof useSearch>, reviewing: boolean) {
  if (reviewing) return "Selection order";
  if (!query) return "Latest replies · one per agent";
  if (search.searching) return "Searching…";
  if (search.error) return "Could not search records.";
  return search.hits.length ? "Matching entries and task messages" : "No matches";
}
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function timestamp(at: string) {
  const value = Date.parse(at);
  return Number.isFinite(value) ? date.format(value) : "";
}
function Result({
  item,
  state,
  selected,
  attached,
  active,
  id,
  choose,
}: {
  item: Choice;
  state: HostState;
  selected: boolean;
  attached: boolean;
  active: boolean;
  id: string;
  choose: () => void;
}) {
  return (
    <li
      role="option"
      id={id}
      aria-selected={selected || attached}
      aria-disabled={attached}
      data-active={active || undefined}
      onMouseDown={(e) => e.preventDefault()}
      onClick={choose}
    >
      <span className="finder-check" aria-hidden="true">
        {selected || attached ? "✓" : ""}
      </span>
      <span className="finder-source">
        {item.agent && (
          <>
            <Mark state={state} name={item.agent} size="xs" />
            <strong>{item.agent}</strong>
          </>
        )}
        <span>{item.label}</span>
        {attached ? <strong>Attached</strong> : <time dateTime={item.at}>{timestamp(item.at)}</time>}
      </span>
      <span className="finder-snippet">
        {item.before}
        {item.match && <mark>{item.match}</mark>}
        {item.after}
      </span>
    </li>
  );
}

function Finder({ state, name, refs, attach, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const [text, setText] = useState("");
  const [recent] = useState(() => recentReplies(state));
  const [limit, setLimit] = useState(PAGE);
  const [index, setIndex] = useState(0);
  const [reviewing, setReviewing] = useState(false);
  const [selected, setSelected] = useState(new Map<string, Choice>());
  const query = text.trim();
  const search = useSearch(query, limit);
  const results = query ? search.hits.map((hit) => choice(hit, query)) : recent.slice(0, limit);
  const items = reviewing ? [...selected.values()] : results;
  const more = !reviewing && (query ? search.total : recent.length) > results.length;
  const at = Math.min(index, items.length - 1);
  const existing = new Set(refs);
  useLayoutEffect(() => {
    dialog.current!.showModal();
    field.current!.focus();
  }, []);
  useLayoutEffect(() => {
    document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: "nearest" });
  }, [at, query, reviewing]);
  function choose(i: number) {
    const item = items[i];
    if (!item || existing.has(item.ref)) return;
    setIndex(i);
    setSelected((prev) => toggle(prev, item));
    if (reviewing && selected.size === 1) setReviewing(false);
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat) choose(at);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      setIndex(Math.max(0, Math.min(items.length - 1, at + (e.key === "ArrowUp" ? -1 : 1))));
    }
  }
  function finish() {
    attach([...selected.keys()]);
    dialog.current?.close();
  }
  return (
    <dialog
      ref={dialog}
      className="context-finder"
      aria-label={`Find context for ${name}`}
      onClose={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <h2>
          Find context for <Mark state={state} name={name} size="sm" /> <bdi>{name}</bdi>
        </h2>
        <button type="button" className="link" onClick={() => dialog.current?.close()}>
          Cancel
        </button>
      </header>
      <input
        ref={field}
        role="combobox"
        aria-label="Search conversations and tasks"
        aria-expanded="true"
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder="Search conversations and tasks…"
        value={text}
        onKeyDown={onKey}
        onChange={(e) => {
          setText(e.target.value);
          setLimit(PAGE);
          setIndex(0);
          setReviewing(false);
        }}
      />
      <div className="finder-meta">
        <span role="status">{status(query, search, reviewing)}</span>
        <button
          type="button"
          className="link"
          disabled={!selected.size}
          aria-pressed={reviewing}
          onClick={() => {
            setReviewing(!reviewing);
            setIndex(0);
            field.current?.focus();
          }}
        >
          {reviewing ? "Back to results" : `${selected.size} selected`}
        </button>
      </div>
      <div className="finder-scroll">
        <ul role="listbox" id={id} aria-label="Context results" aria-multiselectable="true">
          {items.map((item, i) => (
            <Result
              key={item.ref}
              id={`${id}-${i}`}
              item={item}
              state={state}
              selected={selected.has(item.ref)}
              attached={existing.has(item.ref)}
              active={at === i}
              choose={() => choose(i)}
            />
          ))}
        </ul>
        {more && (
          <button type="button" className="btn small" onClick={() => setLimit(limit + PAGE)}>
            Show more
          </button>
        )}
      </div>
      <footer>
        <span>↑ ↓ to browse · Enter to select</span>
        <button type="button" className="btn primary" disabled={!selected.size} onClick={finish}>
          Attach {selected.size || ""} to draft
        </button>
      </footer>
    </dialog>
  );
}

export function ContextFinder(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="composer-attach find-context"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <svg
          viewBox="0 0 16 16"
          width="16"
          height="16"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5 14 14" />
        </svg>
        Find context
      </button>
      {open && createPortal(<Finder {...props} close={() => setOpen(false)} />, document.body)}
    </>
  );
}
