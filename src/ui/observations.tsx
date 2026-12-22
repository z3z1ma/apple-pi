import { WorkspaceChip } from "./ref-chip.tsx";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import { Copy } from "./controls.tsx";
import { HumanMark, Mark } from "./marks.tsx";
import { RegisterFilter } from "./register-filter.tsx";
import { go, paths } from "./route.ts";
import { Words, RefChip } from "./words.tsx";
import "./observations.css";

const dateFormat = new Intl.DateTimeFormat([], { dateStyle: "full" });
const clockFormat = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit" });
const day = (at: string) => dateFormat.format(new Date(at));
const clock = (at: string) => clockFormat.format(new Date(at));

function countLabel(count: number, more: boolean) {
  return `${count} ${more ? "loaded" : count === 1 ? "observation" : "observations"}`;
}

// A copied permalink id is a destination, even outside the loaded pages.
// Show its mentions too, without treating #179 as a mention of #17.
function search(filter: string) {
  const terms = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const match = /^(?:#|observation:)([1-9]\d*)$/i.exec(filter.trim());
  const id = Number(match?.[1]);
  const target = Number.isSafeInteger(id) ? id : undefined;
  const reference = target ? new RegExp(`(?:#|observation:)${target}(?![0-9])`, "i") : undefined;
  return { terms, target, reference };
}
type Search = ReturnType<typeof search>;

// An Enter in the search field synchronously focuses the detail's Back
// button. Don't let the same keystroke activate that button in Chrome.
function preventSecondOpen(event: KeyboardEvent<HTMLElement>) {
  if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing)
    event.preventDefault();
}

function matching(rows: api.Observation[], { terms, reference }: Search) {
  if (!terms.length) return rows;
  return rows.filter((row) => {
    const text = [
      row.author ?? "human",
      row.body,
      row.subject,
      ...row.refs,
      `#${row.id}`,
      `observation:${row.id}`,
      row.focused_task_id && `task:${row.focused_task_id}`,
      row.model,
    ]
      .join(" ")
      .toLowerCase();
    if (reference) return reference.test(text);
    return terms.every((term) => text.includes(term));
  });
}

type State = { state?: api.HostState | undefined };

// The list owns disclosures so following a permalink, filtering, or switching
// to full text does not discard the reader's place in a long page.
function useDisclosures() {
  const [expanded, setExpanded] = useState(() => new Set<number>());
  function toggle(id: number) {
    setExpanded((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  return { expanded, toggle };
}

function useReading(query: Search) {
  const [full, setFull] = useState(false);
  const body = useDisclosures();
  const evidence = useDisclosures();
  return { full, setFull, body, evidence, query };
}
type Reading = ReturnType<typeof useReading>;

// Keep the loaded pages and reading position while following observation links, without
// mounting the feed (or fetching its first page) on direct links to individual records.
export function Observations({ id, state }: State & { id?: number }) {
  const [rows, setRows] = useState<api.Observation[] | null>(null);
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const top = useRef(0);
  const query = useMemo(() => search(filter), [filter]);
  const { target } = query;
  const visible = useMemo(() => matching(rows ?? [], query), [rows, query]);
  const reading = useReading(query);
  function openFirst() {
    const first = target ?? visible[0]?.id;
    if (first) go(paths.observations(first));
  }
  const opened = useRef<number | undefined>(undefined);
  const nextPage = useRef<number | undefined>(undefined);
  const anchor = useRef<HTMLElement | undefined>(undefined);
  function switchMode() {
    const list = scroll.current!;
    const edge = list.getBoundingClientRect().top + parseFloat(getComputedStyle(list).scrollPaddingTop);
    if (list.scrollTop > 0) {
      anchor.current = Array.from(list.querySelectorAll<HTMLElement>(".observation")).find(
        (item) => item.getBoundingClientRect().bottom > edge,
      );
    }
    reading.setFull(!reading.full);
  }
  useLayoutEffect(() => {
    anchor.current?.scrollIntoView({ block: "start" });
    anchor.current = undefined;
  }, [reading.full]);
  function rewind() {
    top.current = 0;
    scroll.current?.scrollTo(0, 0);
  }
  async function read(before?: number) {
    setLoading(true);
    try {
      const page = await api.observations(before);
      if (!before) rewind();
      else if (scroll.current?.querySelector(".observations-more button:focus-visible")) nextPage.current = before;
      setRows((old) => (before ? [...(old ?? []), ...page] : page));
      setMore(page.length === 50);
      setError("");
    } catch (error) {
      setError(String(error));
    } finally {
      setLoading(false);
    }
  }
  useLayoutEffect(() => {
    const before = nextPage.current;
    if (!before) return;
    nextPage.current = undefined;
    const first = visible.find((row) => row.id < before);
    if (first) focusObservation(scroll.current?.querySelector<HTMLButtonElement>(`[data-observation="${first.id}"]`));
  }, [visible]);
  useEffect(() => {
    if (id === undefined && !rows && !loading && !error) void read();
  }, [id, rows, loading, error]);
  useLayoutEffect(() => {
    if (id !== undefined) {
      opened.current ??= id;
      return;
    }
    scroll.current?.scrollTo(0, top.current);
    const origin = scroll.current?.querySelector<HTMLButtonElement>(`[data-observation="${opened.current}"]`);
    const jump = scroll.current?.querySelector<HTMLButtonElement>(".observation-jump");
    (origin ?? jump)?.focus({ preventScroll: true });
    opened.current = undefined;
  }, [id]);
  if (id !== undefined) return <ObservationDetail key={id} id={id} state={state} rows={visible} />;
  return (
    <section className="observations-page">
      <header className="viewhead observations-head" onKeyDown={preventSecondOpen}>
        <div className="titles">
          <h1>Observations</h1>
          {rows && (
            <p className="observation-count" role="status">
              {filter.trim()
                ? `${visible.length} of ${rows.length} loaded`
                : `${countLabel(rows.length, more)} · newest first`}
            </p>
          )}
        </div>
        <RegisterFilter
          place="observations"
          value={filter}
          placeholder="Filter loaded or open #…"
          openFirst={openFirst}
          focusResult={(index) =>
            focusObservation(
              Array.from(scroll.current!.querySelectorAll<HTMLButtonElement>(".observation-number")).at(index),
            )
          }
          update={(value) => {
            rewind();
            setFilter(value);
          }}
        />
        <button
          className="btn small observation-mode"
          aria-pressed={reading.full}
          onClick={switchMode}
          title="Show the full text and references of all loaded observations"
        >
          Full text
        </button>
        <button className="btn small" disabled={loading} onClick={() => void read()}>
          Refresh
        </button>
      </header>
      <div
        className="observations-list"
        ref={scroll}
        onScroll={(event) => {
          top.current = event.currentTarget.scrollTop;
        }}
        aria-busy={loading}
      >
        <div className="observations-reading">
          {target && (
            <button className="btn small observation-jump" onClick={openFirst}>
              Open observation #{target} <span aria-hidden="true">↵</span>
            </button>
          )}
          <ReadingStatus error={error} loading={loading} empty={!visible.length} filtered={!!filter.trim()} />
          <ObservationDays rows={visible} state={state} reading={reading} />
          {more && (
            <div className="observations-more">
              <button
                className="btn"
                aria-disabled={loading}
                onKeyDown={moveObservation}
                onClick={() => {
                  if (!loading) void read(rows?.at(-1)?.id);
                }}
              >
                {loading ? "Reading observations…" : "Older observations ↓"}
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function ReadingStatus({
  error,
  loading,
  empty,
  filtered,
}: {
  error: string;
  loading: boolean;
  empty: boolean;
  filtered: boolean;
}) {
  if (error)
    return (
      <p className="fail-fact" role="alert">
        {error}
      </p>
    );
  if (!empty) return null;
  return (
    <p className="empty">
      {loading ? "Reading observations…" : filtered ? "No matches in loaded observations." : "No observations yet."}
    </p>
  );
}

function ObservationDays({ rows, state, reading }: State & { rows: api.Observation[]; reading: Reading }) {
  const days = useMemo(() => Map.groupBy(rows, (row) => day(row.created_at)), [rows]);
  return Array.from(days, ([date, entries]) => (
    <section key={date} className="observation-group">
      <h2 className="observation-day">
        {date}
        <span className="observation-keys" aria-hidden="true">
          ↑ ↓ Move{!reading.full && " · → Expand · ← Collapse"} · Enter Open
        </span>
        <span className="count">{countLabel(entries.length, false)}</span>
      </h2>
      {entries.map((row) => (
        <ObservationRow key={row.id} row={row} reading={reading} state={state} />
      ))}
    </section>
  ));
}

function AdjacentObservations({ id, rows }: { id: number; rows: api.Observation[] }) {
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0 || rows.length < 2) return null;
  const newer = rows[index - 1];
  const older = rows[index + 1];
  return (
    <nav className="observation-browse" aria-label="Browse loaded observations">
      <button className="btn small" disabled={!newer} onClick={() => newer && go(paths.observations(newer.id))}>
        ↑ Newer
      </button>
      <span className="count">
        {index + 1} / {rows.length}
      </span>
      <button className="btn small" disabled={!older} onClick={() => older && go(paths.observations(older.id))}>
        Older ↓
      </button>
    </nav>
  );
}

function ObservationDetail({ id, state, rows }: State & { id: number; rows: api.Observation[] }) {
  const [row, setRow] = useState<api.Observation>();
  const [error, setError] = useState("");
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (rows.length) back.current?.focus({ preventScroll: true });
  }, [id]);
  useEffect(() => {
    void api
      .observation(id)
      .then(setRow)
      .catch((error) => setError(String(error)));
  }, [id]);
  return (
    <section className="observations-page observation-detail">
      <header className="viewhead observations-head">
        <button ref={back} className="link" onClick={() => go(paths.observations())}>
          ← All observations
        </button>
        <div className="titles">
          <h1>Observation #{id}</h1>
        </div>
        <AdjacentObservations id={id} rows={rows} />
        {row && (
          <div className="observation-copy">
            <span>observation:{id}</span>
            <Copy value={`observation:${id}`} label="Copy observation reference" />
          </div>
        )}
      </header>
      <div className="observations-list">
        <div className="observations-reading">
          {error && (
            <p className="fail-fact" role="alert">
              {error}
            </p>
          )}
          {!row && !error && <p className="empty">Reading observation…</p>}
          {row && (
            <>
              <h2 className="observation-day">{day(row.created_at)}</h2>
              <ObservationRow row={row} state={state} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

// From the filter, arrows put focus on the permalink. Continue through the loaded
// results without tabbing through every reference or leaving the reading column.
function moveObservation(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
  if (event.currentTarget.classList.contains("observation-refs")) return movePermalink(event);
  if (["ArrowRight", "ArrowLeft"].includes(event.key)) {
    const toggle = event.currentTarget.closest(".observation")?.querySelector<HTMLButtonElement>(".observation-toggle");
    if (!toggle) return;
    event.preventDefault();
    if (toggle.ariaExpanded !== String(event.key === "ArrowRight")) toggle.click();
    return;
  }
  movePermalink(event);
}

function focusObservation(link: HTMLButtonElement | null | undefined) {
  if (!link) return;
  link.focus();
  link.closest(".observation")?.scrollIntoView({ block: "nearest" });
}

function movePermalink(event: KeyboardEvent<HTMLButtonElement>) {
  const button = event.currentTarget;
  const list = button.closest(".observations-list");
  if (!list) return;
  if (!["Home", "End", "ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const links = Array.from(list.querySelectorAll<HTMLButtonElement>(".observation-number"));
  const row = button.closest(".observation");
  const index = row ? links.findIndex((link) => row.contains(link)) : links.length;
  const target = { Home: 0, End: links.length - 1, ArrowUp: index - 1, ArrowDown: index + 1 }[event.key];
  if (target === links.length) list.querySelector<HTMLButtonElement>(".observations-more button")?.focus();
  else if (target !== undefined) focusObservation(links[target]);
}

function excerptMatch(text: string, { terms, reference }: Search) {
  if (reference) {
    const exact = reference.exec(text);
    return { match: exact?.[0], at: exact?.index ?? 0 };
  }
  const lower = terms.length ? text.toLowerCase() : "";
  const match = terms.find((term) => lower.includes(term));
  return { match, at: match ? lower.indexOf(match) : 0 };
}

// Don't mount Markdown, views and evidence previews for every loaded record.
// Bring a body match into the excerpt even if it's far below the opening line.
const Excerpt = memo(function Excerpt({ body, query }: { body: string; query: Search }) {
  const text = body.trim().replace(/\s+/g, " ");
  const { match, at } = excerptMatch(text, query);
  const start = Math.max(0, at - 30);
  const end = start + 300;
  const after = at + (match?.length ?? 0);
  return (
    <span className="observation-excerpt">
      {start > 0 && "…"}
      {text.slice(start, at)}
      {match && <mark>{text.slice(at, after)}</mark>}
      {text.slice(after, end)}
      {text.length > end && "…"}
    </span>
  );
});

function ObservationRow({
  row,
  reading,
  state,
}: State & {
  row: api.Observation;
  reading?: Reading;
}) {
  const expanded = !reading || reading.full || reading.body.expanded.has(row.id);
  return (
    <article className="observation">
      <ObservationByline row={row} state={state} />
      {reading && <ObservationNumber row={row} full={reading.full} expanded={expanded} />}
      <div className="observation-content">
        {row.subject && (
          <div className="observation-about">
            <span className="label">About</span>
            <ObservationReference value={row.subject} />
          </div>
        )}
        {reading && !reading.full && <ObservationPreview row={row} reading={reading} expanded={expanded} />}
        {expanded && <ObservationBody row={row} detail={!reading} />}
      </div>
    </article>
  );
}

function ObservationNumber({ row, full, expanded }: { row: api.Observation; full: boolean; expanded: boolean }) {
  return (
    <button
      className="observation-number"
      data-observation={row.id}
      aria-label={`Observation #${row.id}`}
      aria-describedby={expanded ? `byline-${row.id}` : `byline-${row.id} preview-${row.id}`}
      aria-keyshortcuts={full ? "ArrowUp ArrowDown Home End" : "ArrowUp ArrowDown Home End ArrowRight ArrowLeft"}
      title={full ? "Open observation · ↑ ↓ move" : "Open observation · ↑ ↓ move · → expand · ← collapse"}
      onKeyDown={moveObservation}
      onClick={() => go(paths.observations(row.id))}
    >
      #{row.id} <span aria-hidden="true">↗</span>
    </button>
  );
}

function ObservationByline({ row, state }: State & { row: api.Observation }) {
  return (
    <header id={`byline-${row.id}`} className="observation-byline">
      <div className="observation-author">
        {row.author ? (
          <Mark state={state} name={row.author} id={row.author_id ?? undefined} size="sm" />
        ) : (
          <HumanMark size="sm" />
        )}
        <b>{row.author ?? "human"}</b>
      </div>
      <time dateTime={row.created_at} title={new Date(row.created_at).toLocaleString()}>
        {clock(row.created_at)}
      </time>
    </header>
  );
}

type PreviewProps = { row: api.Observation; reading: Reading; expanded: boolean };

// Prefer the most specific hits, e.g. the named file rather than the first
// two file: chips. Keep the rest behind the count, independent of the body.
function matchingRefs(refs: string[], { terms, reference }: Search) {
  if (!terms.length) return [];
  if (reference) return refs.filter((value) => reference.test(value)).slice(0, 2);
  const hits: string[] = [];
  let best = 1;
  for (const value of refs) {
    const text = value.toLowerCase();
    const score = terms.filter((term) => text.includes(term)).length;
    if (score > best) {
      hits.length = 0;
      best = score;
    }
    if (score === best && hits.length < 2) hits.push(value);
  }
  return hits;
}

function refCount(count: number, more: boolean) {
  return `${count} ${more ? "more " : ""}${count === 1 ? "ref" : "refs"}`;
}

function ObservationPreview({ row, reading, expanded }: PreviewProps) {
  const matches = useMemo(() => matchingRefs(row.refs, reading.query), [row.refs, reading.query]);
  const remaining = row.refs.length - matches.length;
  const open = reading.evidence.expanded.has(row.id);
  const shown = open ? row.refs : matches;
  return (
    <>
      <div className="observation-preview">
        <ObservationToggle row={row} reading={reading} expanded={expanded} />
        {!expanded && remaining > 0 && (
          <button
            className="observation-refs"
            aria-expanded={open}
            aria-label={`All references for observation #${row.id} (${row.refs.length})`}
            onClick={() => reading.evidence.toggle(row.id)}
            onKeyDown={moveObservation}
          >
            {refCount(open ? row.refs.length : remaining, !open && matches.length > 0)}
            <svg aria-hidden="true" viewBox="0 0 16 16">
              <path d="m4 6 4 4 4-4" />
            </svg>
          </button>
        )}
      </div>
      {!expanded && shown.length > 0 && <Evidence values={shown} />}
    </>
  );
}

function ObservationToggle({ row, reading, expanded }: PreviewProps) {
  const control = useRef<HTMLButtonElement>(null);
  const wasExpanded = useRef(expanded);
  useLayoutEffect(() => {
    if (expanded && !wasExpanded.current)
      control.current?.closest(".observation")?.scrollIntoView({ block: "nearest" });
    wasExpanded.current = expanded;
  }, [expanded]);
  return (
    <button
      ref={control}
      id={`preview-${row.id}`}
      className="observation-toggle"
      aria-expanded={expanded}
      onKeyDown={moveObservation}
      onClick={() => reading.body.toggle(row.id)}
    >
      <svg aria-hidden="true" viewBox="0 0 16 16">
        <path d="m6 3 5 5-5 5" />
      </svg>
      {expanded ? <span>Collapse</span> : <Excerpt body={row.body} query={reading.query} />}
    </button>
  );
}

const ObservationBody = memo(function ObservationBody({ row, detail }: { row: api.Observation; detail: boolean }) {
  return (
    <>
      <div className="observation-words">
        <Words text={row.body} />
      </div>
      {row.refs.length > 0 && <Evidence values={row.refs} />}
      <ObservationMetadata row={row} detail={detail} />
    </>
  );
});

function Evidence({ values }: { values: string[] }) {
  return (
    <div className="observation-evidence">
      <span className="label">References</span>
      <ul>
        {values.map((ref, i) => (
          <li key={`${i}:${ref}`}>
            <ObservationReference value={ref} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const ObservationReference = memo(function ObservationReference({ value }: { value: string }) {
  return /^task:\d+$/.test(value) ? (
    <WorkspaceChip value={value} ariaLabel={value} activate={() => go(paths.task(Number(value.slice(5))))} />
  ) : /^(?:https?:\/\/|(?:file|entry|run|message|observation|task):)/.test(value) ? (
    <RefChip value={value} />
  ) : (
    <Words text={value} />
  );
});

function ObservationMetadata({ row, detail }: { row: api.Observation; detail: boolean }) {
  const fields = [
    {
      label: "Source",
      value:
        row.author_id && row.source_entry_id ? (
          <RefChip value={`entry:${row.author_id}/${row.source_entry_id}`} />
        ) : null,
    },
    { label: "Model", value: row.model },
    { label: "Inference", value: row.context_inference_id },
    {
      label: "Task",
      value: row.focused_task_id === null ? null : <ObservationReference value={`task:${row.focused_task_id}`} />,
    },
    { label: "Script call", value: row.script_call_id },
  ].filter((field) => field.value !== null);
  if (!fields.length) return null;
  return (
    <details className="observation-provenance" open={detail || undefined}>
      <summary>Provenance</summary>
      <dl>
        {fields.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
