import { WorkspaceChip } from "./ref-chip.tsx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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

function matching(rows: api.Observation[], filter: string) {
  const terms = filter.toLowerCase().split(/\s+/).filter(Boolean);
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
    return terms.every((term) => text.includes(term));
  });
}

type State = { state?: api.HostState | undefined };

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
  const visible = useMemo(() => matching(rows ?? [], filter), [rows, filter]);
  function rewind() {
    top.current = 0;
    scroll.current?.scrollTo(0, 0);
  }
  async function read(before?: number) {
    setLoading(true);
    try {
      const page = await api.observations(before);
      if (!before) rewind();
      setRows((old) => (before ? [...(old ?? []), ...page] : page));
      setMore(page.length === 50);
      setError("");
    } catch (error) {
      setError(String(error));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (id === undefined && !rows && !loading && !error) void read();
  }, [id, rows, loading, error]);
  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, top.current);
  }, [id]);
  if (id !== undefined) return <ObservationDetail key={id} id={id} state={state} rows={visible} />;
  return (
    <section className="observations-page">
      <header className="viewhead observations-head">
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
          openFirst={() => {
            if (visible[0]) go(paths.observations(visible[0].id));
          }}
          focusResult={(index) =>
            Array.from(scroll.current!.querySelectorAll<HTMLButtonElement>(".observation-number")).at(index)?.focus()
          }
          update={(value) => {
            rewind();
            setFilter(value);
          }}
        />
        <button className="btn" disabled={loading} onClick={() => void read()}>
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
          <ReadingStatus error={error} loading={loading} empty={!visible.length} filtered={!!filter.trim()} />
          <ObservationDays rows={visible} state={state} />
          {more && (
            <div className="observations-more">
              <button className="btn" disabled={loading} onClick={() => void read(rows?.at(-1)?.id)}>
                Older observations ↓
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

function ObservationDays({ rows, state }: State & { rows: api.Observation[] }) {
  const days = useMemo(() => Map.groupBy(rows, (row) => day(row.created_at)), [rows]);
  return Array.from(days, ([date, entries]) => (
    <section key={date} className="observation-group">
      <h2 className="observation-day">
        {date}
        <span className="count">{countLabel(entries.length, false)}</span>
      </h2>
      {entries.map((row) => (
        <ObservationRow key={row.id} row={row} detail={false} state={state} />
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
  useEffect(() => {
    void api
      .observation(id)
      .then(setRow)
      .catch((error) => setError(String(error)));
  }, [id]);
  return (
    <section className="observations-page observation-detail">
      <header className="viewhead observations-head">
        <button className="link" onClick={() => go(paths.observations())}>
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
              <ObservationRow row={row} detail state={state} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function ObservationRow({
  row,
  detail,
  state,
}: {
  row: api.Observation;
  detail: boolean;
  state?: api.HostState | undefined;
}) {
  return (
    <article className="observation">
      <header className="observation-byline">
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
      {!detail && (
        <button
          className="observation-number"
          aria-label={`Observation #${row.id}`}
          onClick={() => go(paths.observations(row.id))}
        >
          #{row.id} <span aria-hidden="true">↗</span>
        </button>
      )}
      <div className="observation-content">
        {row.subject && (
          <div className="observation-about">
            <span className="label">About</span>
            <ObservationReference value={row.subject} />
          </div>
        )}
        <div className="observation-words">
          <Words text={row.body} />
        </div>
        {row.refs.length > 0 && (
          <div className="observation-evidence">
            <span className="label">References</span>
            <ul>
              {row.refs.map((ref, i) => (
                <li key={i}>
                  <ObservationReference value={ref} />
                </li>
              ))}
            </ul>
          </div>
        )}
        <ObservationMetadata row={row} detail={detail} />
      </div>
    </article>
  );
}

function ObservationReference({ value }: { value: string }) {
  return /^task:\d+$/.test(value) ? (
    <WorkspaceChip value={value} ariaLabel={value} activate={() => go(paths.task(Number(value.slice(5))))} />
  ) : /^(?:https?:\/\/|(?:file|entry|run|message|observation|task):)/.test(value) ? (
    <RefChip value={value} />
  ) : (
    <Words text={value} />
  );
}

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
