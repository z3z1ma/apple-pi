import { WorkspaceChip } from "./ref-chip.tsx";
import { memo, useEffect, useState } from "react";
import * as api from "./api.ts";
import { Copy } from "./controls.tsx";
import { HumanMark, Mark } from "./marks.tsx";
import { go, paths } from "./route.ts";
import { Words, RefChip } from "./words.tsx";
import "./observations.css";

const dateFormat = new Intl.DateTimeFormat([], { dateStyle: "full" });
const clockFormat = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit" });
const day = (at: string) => dateFormat.format(new Date(at));
const clock = (at: string) => clockFormat.format(new Date(at));

type State = { state?: api.HostState | undefined };

export function ObservationDetail({ id, state }: State & { id: number }) {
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
        <div className="titles">
          <h1>Observation #{id}</h1>
        </div>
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

function ObservationRow({ row, state }: State & { row: api.Observation }) {
  return (
    <article className="observation">
      <ObservationByline row={row} state={state} />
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
        {row.refs.length > 0 && <Evidence values={row.refs} />}
        <ObservationMetadata row={row} />
      </div>
    </article>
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
  ) : /^(?:https?:\/\/|(?:file|entry|run|message|observation|task|state):)/.test(value) ? (
    <RefChip value={value} />
  ) : (
    <Words text={value} />
  );
});

function ObservationMetadata({ row }: { row: api.Observation }) {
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
    <details className="observation-provenance" open>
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
