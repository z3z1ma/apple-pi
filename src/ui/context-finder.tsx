import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { PAGE, replies, taskMessages, type HostState } from "./api.ts";
import { listIdeas } from "./idea-api.ts";
import { localOwner, session } from "./identity.ts";
import { RefPreview } from "./ref-chip.tsx";
import { Mark } from "./marks.tsx";
import { useSearch, type Hit } from "./workspace-search.ts";
import "./context-finder.css";

type Props = { state: HostState; name: string | undefined; refs: string[]; attach: (refs: string[]) => void };
type Choice = {
  ref: string;
  agent: string | null;
  label: string;
  at: string;
  before: string;
  match: string;
  after: string;
  body?: string;
  summary?: string;
  offset?: number;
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
              body: t.last_text,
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
    label: entry ? `#${seq} · ${hit.field} · L${hit.line}` : `Task ${task} · message ${seq}`,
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

type Source = { key: string; label: string; id: string; name: string; query?: string };
const ideas: Source = { key: "ideas", label: "Ideas", id: "ideas", name: "Ideas" };
function sources(state: HostState) {
  const agents = state.trajectories
    .map(({ id, name }) => ({ key: `agent:${id}`, label: name, id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const tasks = state.tasks
    .map(({ id, title }) => ({ key: `task:${id}`, label: `#${id} · ${title}`, id: String(id), name: title }))
    .sort((a, b) => Number(b.id) - Number(a.id));
  return { agents, tasks };
}

type Collection = { items: Choice[]; caption?: string; before?: number | undefined };
async function load(source: Source, before?: number): Promise<Collection> {
  if (source.key === ideas.key) {
    const { ideas: heads, nextOffset, total } = await listIdeas({ query: source.query ?? "", offset: before ?? 0 });
    return {
      caption: `${total.toLocaleString()} in library search`,
      before: nextOffset ?? undefined,
      items: heads.map(({ ref, revision, created_at, title, summary, author }) => ({
        ref,
        agent: null,
        label: `${author ?? "Human"} · r${revision}`,
        at: created_at,
        before: "",
        match: "",
        after: title,
        body: title,
        summary,
      })),
    };
  }
  if (source.key.startsWith("task:")) {
    const messages = await taskMessages(Number(source.id));
    return {
      items: messages.reverse().map((m) => ({
        ref: `message:${m.id}`,
        agent: m.sender,
        at: m.created_at,
        label: `Task ${source.id} · message ${m.id}`,
        before: "",
        match: "",
        after: m.body.slice(0, 320),
        body: m.body,
      })),
    };
  }
  const batch = await replies(source.id, before);
  return {
    items: batch.items.map((r) => ({
      ref: `entry:${source.name}/${r.entry}`,
      agent: source.name,
      at: r.at,
      label: `#${r.seq} · Reply`,
      before: "",
      match: "",
      after: r.body.slice(0, 320),
      body: r.body,
    })),
    before: batch.hasMore ? batch.items.at(-1)?.seq : undefined,
  };
}

// Source reads only follow an explicit choice. Keep a page stable across edits to
// the filter, and never relabel a late response with a different agent or task.
function useCollection(source: Source | undefined) {
  const [request, setRequest] = useState<{ source: Source; page: Collection } | null>(null);
  const [result, setResult] = useState<{ source: Source; page: Collection; error: boolean }>();
  const previous = request?.source === source ? request?.page : undefined;
  useEffect(() => {
    if (!source) return;
    let current = true;
    const timer = window.setTimeout(
      () => {
        void load(source, previous?.before).then(
          (batch) => {
            if (current)
              setResult({
                source,
                page: { ...batch, items: [...(previous?.items ?? []), ...batch.items] },
                error: false,
              });
          },
          () => {
            if (current) setResult({ source, page: previous ?? { items: [] }, error: true });
          },
        );
      },
      source.query && !previous ? 115 : 0,
    );
    return () => {
      clearTimeout(timer);
      current = false;
    };
  }, [request, previous, source]);
  const active = result?.source === source ? result : undefined;
  const page = active?.page ?? previous;
  return {
    page,
    error: active?.error,
    loading: Boolean(source && !active),
    next: () => {
      if (!active) return;
      setRequest({ source: active.source, page: active.page });
      setResult(undefined);
    },
    reset: useCallback(() => {
      setRequest(null);
      setResult(undefined);
    }, []),
  };
}

function filter(items: Choice[], query: string, includeAgent: boolean) {
  if (!query) return items;
  const find = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  return items.flatMap((item) => {
    const body = item.body ?? "";
    const hit = find.exec(body);
    if (!hit) return includeAgent && find.test(item.agent ?? "") ? [item] : [];
    const end = hit.index + hit[0].length;
    return [
      {
        ...item,
        before: (hit.index > 48 ? "…" : "") + body.slice(Math.max(0, hit.index - 48), hit.index),
        match: hit[0],
        offset: hit.index,
        after: body.slice(end, end + 210),
      },
    ];
  });
}

function useResults(scope: string, source: Source | undefined, query: string, limit: number, recent: Choice[]) {
  const filtered = useMemo(() => (source === ideas ? { ...ideas, query } : source), [source, query]);
  const collection = useCollection(filtered);
  const global = scope === "workspace" && query !== "";
  const search = useSearch(global ? query : "", limit);
  const loaded = collection.page;
  const local = source ? loaded?.items : recent;
  const matches = useMemo(
    () =>
      global
        ? search.hits.map((hit) => choice(hit, query))
        : source === ideas
          ? (local ?? [])
          : filter(local ?? [], query, !scope.startsWith("agent:")),
    [query, local, global, search.hits, scope, source],
  );
  const results = matches.slice(0, limit);
  const more = global ? search.total > limit : matches.length > limit;
  const older = !more && loaded?.before !== undefined;
  const { loading, error } = global ? { loading: search.searching, error: search.error } : collection;
  return { results, more, older, loading, error, collection, global, loaded };
}
function batchStatus(n: number, batch: Collection) {
  return shown(n, batch.caption ?? `${batch.items.length} replies loaded`);
}
function moreLabel(source?: Source) {
  return source === ideas ? "Show more" : "Load older replies";
}
function shown(count: number, caption = "newest first") {
  return `${count} shown · ${caption}`;
}
function status({ loading, error, global, results, loaded }: ReturnType<typeof useResults>, query: string) {
  if (loading) return "Searching…";
  if (error) return "Could not load results";
  if (global) return results.length ? shown(results.length) : "No matches · try a word start";
  if (loaded?.before !== undefined) return batchStatus(results.length, loaded);
  if (!results.length) return query ? "No matches" : "Nothing here yet";
  return loaded ? shown(results.length, loaded.caption) : "Latest replies · one per agent";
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
  preview,
}: {
  item: Choice;
  state: HostState;
  selected: boolean;
  attached: boolean;
  active: boolean;
  id: string;
  choose: () => void;
  preview: () => void;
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
      <span
        className="finder-inspect"
        aria-hidden="true"
        title="Preview (Shift+Enter)"
        onClick={(event) => {
          event.stopPropagation();
          preview();
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="M1 8Q8 -2 15 8Q8 18 1 8Z" />
          <circle cx="8" cy="8" r="2" />
        </svg>
      </span>
      <span className="finder-snippet">
        {item.before}
        {item.match && <mark>{item.match}</mark>}
        {item.after}
      </span>
    </li>
  );
}

function Preview({
  item,
  back,
  choose,
  selected,
  attached,
}: {
  item: Choice;
  back: () => void;
  choose: () => void;
  selected: boolean;
  attached: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    panel.current?.focus();
    panel.current?.querySelector("mark")?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <>
      <div className="finder-meta">
        <button className="link" type="button" onClick={back}>
          ← Back
        </button>
        <span>{timestamp(item.at)}</span>
      </div>
      <div
        className="finder-preview"
        role="region"
        aria-label="Context preview"
        tabIndex={0}
        ref={panel}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!e.repeat && !attached) choose();
        }}
      >
        <strong>
          {item.agent} {item.label}
        </strong>
        <code dir="ltr">{item.ref}</code>
        {item.body !== undefined ? (
          <p>
            {item.offset === undefined ? (
              item.body
            ) : (
              <>
                {item.body.slice(0, item.offset)}
                <mark>{item.match}</mark>
                {item.body.slice(item.offset + item.match.length)}
              </>
            )}
          </p>
        ) : (
          <>
            <p>
              {item.before}
              <mark>{item.match}</mark>
              {item.after}
            </p>
            <h3>Reference excerpt</h3>
            <RefPreview value={item.ref} />
          </>
        )}
        {item.summary && <p>{item.summary}</p>}
      </div>
      <footer>
        <span>Esc to return</span>
        <button className="btn primary" type="button" onClick={choose} disabled={attached}>
          {attached ? "Attached" : selected ? "Remove from selection" : "Select"}
        </button>
      </footer>
    </>
  );
}

function jump(e: KeyboardEvent<HTMLInputElement>, at: number, last: number) {
  const end = e.metaKey || e.ctrlKey;
  if (e.key === "ArrowUp") return end ? 0 : at - 1;
  if (e.key === "ArrowDown") return end ? last : at + 1;
  if (e.key === "PageUp") return at - 5;
  if (e.key === "PageDown") return at + 5;
  return null;
}

function Finder({ state, refs, attach, name, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const title = useId();
  const owner = session()?.person.role === "owner";
  const [text, setText] = useState("");
  const [recent] = useState(() => recentReplies(state));
  const [options] = useState(() => sources(state));
  const [scope, setScope] = useState(owner ? "workspace" : "latest");
  const [limit, setLimit] = useState(PAGE);
  const [index, setIndex] = useState(0);
  const [review, setReview] = useState<number | null>(null);
  const [preview, setPreview] = useState<Choice>();
  const [selected, setSelected] = useState(new Map<string, Choice>());
  const query = text.trim();
  const source = useMemo(
    () =>
      scope === ideas.key
        ? ideas
        : (options.agents.find((x) => x.key === scope) ?? options.tasks.find((x) => x.key === scope)),
    [options, scope],
  );
  const search = useResults(scope, source, query, limit, recent);
  const reviewing = review !== null;
  const items = reviewing ? [...selected.values()] : search.results;
  const at = Math.min(review ?? index, items.length - 1);
  const existing = new Set(refs);
  const active = items[at];
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  useLayoutEffect(() => {
    if (!preview) field.current?.focus({ preventScroll: true });
  }, [preview]);
  useLayoutEffect(() => {
    document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: "nearest" });
  }, [at, query, reviewing, scope, preview]);
  function move(i: number) {
    if (reviewing) setReview(i);
    else setIndex(i);
  }
  function choose(item: Choice | undefined) {
    if (!item || existing.has(item.ref)) return;
    setSelected((prev) => toggle(prev, item));
    if (reviewing && selected.size === 1) setReview(null);
    setPreview(undefined);
  }
  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    const to = jump(e, at, items.length - 1);
    if (to !== null) {
      e.preventDefault();
      move(Math.max(0, Math.min(items.length - 1, to)));
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.metaKey || e.ctrlKey) finish();
    else if (e.shiftKey) setPreview(active);
    else choose(active);
  }
  function finish() {
    const additions = [...selected.keys()].filter((ref) => !existing.has(ref));
    if (!additions.length) return;
    attach(additions);
    dialog.current?.close();
  }
  const reset = useCallback(() => {
    setIndex(0);
    setReview(null);
    setLimit(PAGE);
  }, []);
  function more() {
    if (search.older) search.collection.next();
    setLimit(limit + PAGE);
    setIndex(items.length);
    field.current?.focus({ preventScroll: true });
  }
  // The list is frozen on open. Avoid reconciling all options (and walking
  // them to reapply the controlled selection) on every filter or arrow key.
  const resetCollection = search.collection.reset;
  const sourcePicker = useMemo(
    () => (
      <select
        aria-label="Context source"
        value={scope}
        title={source?.label ?? "Search scope"}
        onChange={(e) => {
          if (e.target.value === ideas.key) setText((text) => text.slice(0, 256));
          setScope(e.target.value);
          resetCollection();
          reset();
        }}
      >
        {owner && <option value="workspace">Workspace</option>}
        {localOwner() && <option value={ideas.key}>{ideas.label}</option>}
        <option value="latest">Latest replies</option>
        <optgroup label="Agent replies">
          {options.agents.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Task messages">
          {options.tasks.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </optgroup>
      </select>
    ),
    [options, owner, scope, source, reset, resetCollection],
  );
  function renderQuery() {
    return (
      <div className="finder-query">
        {sourcePicker}
        <input
          ref={field}
          role="combobox"
          aria-label={source === ideas ? "Search ideas or authors" : "Search conversations and tasks"}
          aria-expanded="true"
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={
            source === ideas
              ? "Search ideas or authors…"
              : scope === "workspace"
                ? "Search conversations and tasks…"
                : scope.startsWith("agent:")
                  ? "Filter loaded replies…"
                  : "Filter by text or agent…"
          }
          maxLength={source === ideas ? 256 : undefined}
          value={text}
          onKeyDown={onKey}
          onChange={(e) => {
            setText(e.target.value);
            reset();
          }}
        />
      </div>
    );
  }
  function renderResults() {
    return (
      <>
        <div className="finder-meta">
          <span role="status">{reviewing ? `Selection order · ${items.length}` : status(search, query)}</span>
          <button
            type="button"
            className="link"
            disabled={!selected.size}
            aria-pressed={reviewing}
            onClick={() => {
              setReview(reviewing ? null : 0);
              field.current?.focus();
            }}
          >
            {reviewing ? "Back to results" : `Review ${selected.size} selected`}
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
                choose={() => {
                  move(i);
                  choose(item);
                }}
                preview={() => {
                  move(i);
                  setPreview(item);
                }}
              />
            ))}
          </ul>
          {!reviewing && source === ideas && search.collection.error && (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                search.collection.next();
                field.current?.focus();
              }}
            >
              Retry
            </button>
          )}
          {!reviewing && (search.more || search.older) && (
            <button type="button" className="btn small" disabled={search.loading} onClick={more}>
              {search.older ? moreLabel(source) : "Show more"}
            </button>
          )}
        </div>
      </>
    );
  }
  function renderDialog() {
    return (
      <dialog
        ref={dialog}
        className="context-finder"
        aria-labelledby={title}
        onClose={close}
        onCancel={(event) => {
          if (!preview && !reviewing) return;
          event.preventDefault();
          if (preview) setPreview(undefined);
          else {
            setReview(null);
            field.current?.focus();
          }
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "none";
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <header>
          <h2 id={title}>
            {preview ? "Preview" : "Find context"}
            {name && (
              <>
                {" "}
                for <Mark state={state} name={name} size="sm" /> <bdi>{name}</bdi>
              </>
            )}
          </h2>
          <button type="button" className="link" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </header>
        {preview ? (
          <Preview
            item={preview}
            back={() => setPreview(undefined)}
            choose={() => choose(preview)}
            selected={selected.has(preview.ref)}
            attached={existing.has(preview.ref)}
          />
        ) : (
          <>
            {renderQuery()}
            {renderResults()}
            <footer>
              <span>↑ ↓ browse · Enter select</span>
              <button
                type="button"
                className="btn"
                aria-keyshortcuts="Shift+Enter"
                title="Preview (Shift+Enter)"
                disabled={!active}
                onClick={() => setPreview(active)}
              >
                Preview <span aria-hidden="true">⇧↵</span>
              </button>
              <button
                type="button"
                className="btn primary"
                aria-keyshortcuts="Control+Enter Meta+Enter"
                title="Attach to draft (Ctrl/⌘+Enter)"
                disabled={!selected.size}
                onClick={finish}
              >
                Attach {selected.size || ""} to draft
              </button>
            </footer>
          </>
        )}
      </dialog>
    );
  }

  return renderDialog();
}
export function ContextFinder(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="composer-attach find-context"
        aria-label="Find context"
        title="Find context"
        aria-expanded={open}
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
        <span className="finder-label">Find context</span>
      </button>
      {open && createPortal(<Finder {...props} close={() => setOpen(false)} />, document.body)}
    </>
  );
}
