import { Fragment, useEffect, useState } from "react";
import * as api from "./api.ts";
import { HumanMark, Mark } from "./marks.tsx";
import { go, paths } from "./route.ts";
import { Words, RefChip } from "./words.tsx";
import "./observations.css";

const day = (at: string) => new Date(at).toLocaleDateString([], { dateStyle: "full" });
const clock = (at: string) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function countLabel(count: number, more: boolean) {
  return `${count} ${more ? "loaded" : count === 1 ? "observation" : "observations"}`;
}

function startsDay(row: api.Observation, previous?: api.Observation) {
  return !previous || day(row.created_at) !== day(previous.created_at);
}

export function Observations({ id, state }: { id?: number; state?: api.HostState | undefined }) {
  const [rows, setRows] = useState<api.Observation[] | null>(null);
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  async function read(before?: number) {
    setLoading(true);
    try {
      const page = id === undefined ? await api.observations(before) : [await api.observation(id)];
      setRows((old) => (before ? [...(old ?? []), ...page] : page));
      setMore(id === undefined && page.length === 50);
      setError("");
    } catch (error) {
      setError(String(error));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void read();
  }, [id]);
  const detail = id !== undefined;
  return (
    <section className="observations-page">
      <ObservationsHead
        id={id}
        count={rows?.length ?? null}
        more={more}
        loading={loading}
        refresh={() => void read()}
      />
      <div className="observations-list" aria-busy={loading}>
        <div className="observations-reading">
          {error && (
            <p className="fail-fact" role="alert">
              {error}
            </p>
          )}
          {!rows && !error && <p className="empty">Reading observations…</p>}
          {rows?.length === 0 && <p className="empty">No observations yet.</p>}
          {rows?.map((row, i) => (
            <Fragment key={row.id}>
              {startsDay(row, rows[i - 1]) && <h2 className="observation-day">{day(row.created_at)}</h2>}
              <ObservationRow row={row} detail={detail} state={state} />
            </Fragment>
          ))}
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

function ObservationsHead({
  id,
  count,
  more,
  loading,
  refresh,
}: {
  id: number | undefined;
  count: number | null;
  more: boolean;
  loading: boolean;
  refresh: () => void;
}) {
  return (
    <header className="viewhead observations-head">
      <div className="titles">
        <h1>{id !== undefined ? `Observation #${id}` : "Observations"}</h1>
        {id === undefined && count !== null && (
          <p className="observation-count">{countLabel(count, more)} · newest first</p>
        )}
      </div>
      {id !== undefined ? (
        <button className="btn" onClick={() => go(paths.observations())}>
          ← All observations
        </button>
      ) : (
        <button className="btn" disabled={loading} onClick={refresh}>
          Refresh
        </button>
      )}
    </header>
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
        {!detail && (
          <button className="link" aria-label={`Observation #${row.id}`} onClick={() => go(paths.observations(row.id))}>
            #{row.id}
          </button>
        )}
      </header>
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
    <button className="ref" onClick={() => go(paths.task(Number(value.slice(5))))}>
      {value}
    </button>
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
