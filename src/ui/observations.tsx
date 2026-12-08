import { useEffect, useState } from "react";
import * as api from "./api.ts";
import { go, paths } from "./route.ts";
import { Words, RefChip } from "./words.tsx";

export function Observations({ id }: { id?: number }) {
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
  return (
    <section className="tasks-page">
      <header className="viewhead">
        <div className="titles">
          <h1>Observations</h1>
        </div>
        {id === undefined ? (
          <button className="btn" disabled={loading} onClick={() => void read()}>
            Refresh
          </button>
        ) : (
          <button className="btn" onClick={() => go(paths.observations())}>
            All observations
          </button>
        )}
      </header>
      <div className="task-list">
        {error && <p className="fail-fact">{error}</p>}
        {!rows && !error && <p>Reading observations…</p>}
        {rows?.length === 0 && <p className="empty">No observations yet.</p>}
        {rows?.map((row) => (
          <article key={row.id} style={{ borderBottom: "1px solid var(--line)", paddingBottom: "var(--s3)" }}>
            <p className="label">
              <button className="link" onClick={() => go(paths.observations(row.id))}>
                #{row.id}
              </button>{" "}
              · {row.author ?? "human"} ·{" "}
              <time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString()}</time>
            </p>
            {(row.model || row.focused_task_id !== null) && (
              <p className="label">
                {row.model}
                {row.context_inference_id !== null && ` · inference ${row.context_inference_id}`}
                {row.focused_task_id !== null && (
                  <>
                    {" "}
                    ·{" "}
                    <button className="link" onClick={() => go(paths.task(row.focused_task_id!))}>
                      task:{row.focused_task_id}
                    </button>
                  </>
                )}
              </p>
            )}
            {row.subject && (
              <div>
                About: <Words text={row.subject} />
              </div>
            )}
            <Words text={row.body} />
            {row.refs.length > 0 && (
              <ul>
                {row.refs.map((ref, i) => (
                  <li key={i}>
                    <Words text={ref} />
                  </li>
                ))}
              </ul>
            )}
            {row.author && row.source_entry_id && <RefChip value={`entry:${row.author_id}/${row.source_entry_id}`} />}
            {row.script_call_id !== null && <span className="label"> · script call {row.script_call_id}</span>}
          </article>
        ))}
        {more && (
          <button className="btn" disabled={loading} onClick={() => void read(rows?.at(-1)?.id)}>
            Older observations
          </button>
        )}
      </div>
    </section>
  );
}
