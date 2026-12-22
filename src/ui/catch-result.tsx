import { useContext } from "react";
import type * as api from "./api.ts";
import { summary } from "./reply-summary.ts";
import { dollars, elapsed } from "./facts.ts";
import { Mark } from "./marks.tsx";
import { go, openSplit, paths, setParam } from "./route.ts";
import { fullTime, When } from "./time.tsx";
import { Copy } from "./controls.tsx";
import { AnnotationButton } from "./annotations.tsx";
import { InlineRenderer } from "./render-context.ts";
import { InlineView } from "./instruments.tsx";
import { safeViews } from "./views/safe.tsx";
import { Workspace } from "./views/host.tsx";
import { Words, RefChip } from "./words.tsx";
type Row = Omit<api.WorkPage["rows"][number], "presentation" | "unread">;
const issue = (row: Row) => row.outcome === "failure" || row.outcome === "interrupted";
export const record = (row: Row) => paths.trajectory(row.trajectory_id, row.entry_id ?? undefined);
export const resultPath = (row: Row) => `${paths.catchUp}?result=${row.run_id}`;
export function preview(row: Row) {
  return summary(row.body) || (row.body.includes("```view") ? "View in reply" : "Open reply");
}
export function Byline({ state, row }: { state: api.HostState; row: Row }) {
  return (
    <>
      <Mark state={state} name={row.agent} id={row.trajectory_id} size="sm" />
      <b>{row.agent}</b>
      {issue(row) && <span className="fail-fact">{row.outcome === "failure" ? "Failed" : "Interrupted"}</span>}
      <When at={row.ended_at} />
    </>
  );
}

export type Preview = api.WorkPage["rows"][number];
function WakeMessages({ row }: { row: api.WorkResult }) {
  if (!row.asks.length) return null;
  return (
    <section className="catch-asks" aria-label="Human wake messages">
      {row.asks.map((ask) => (
        <button key={ask.id} className="catch-question" onClick={() => setParam("panel", `work:${ask.id}`)}>
          <span className="catch-byline">
            <b>{ask.author ?? "human"} · wake</b>
            <span className="link">Follow work →</span>
          </span>
          <strong>{summary(ask.body) || `Message ${ask.id}`}</strong>
        </button>
      ))}
    </section>
  );
}
function ResultActions({ row }: { row: api.WorkResult }) {
  const ref = row.entry_id ? `entry:${row.trajectory_id}/${row.entry_id}` : null;
  return (
    <div className="catch-actions">
      <button className="btn small" onClick={() => openSplit(record(row))}>
        Inspect work
      </button>
      {row.task_id !== null && (
        <button className="btn small" onClick={() => go(paths.task(row.task_id!))}>
          Open task
        </button>
      )}
      {ref && <AnnotationButton reference={ref} label={`run ${row.run_id} · ${row.agent}`} />}
    </div>
  );
}
function ResultEvidence({ row }: { row: api.WorkResult }) {
  return (
    <>
      {row.refs.length > 0 && (
        <div className="catch-actions">
          {row.refs.map((ref, i) => (
            <RefChip key={i} value={ref} />
          ))}
        </div>
      )}
      {row.result !== "null" && (
        <details className="catch-data">
          <summary>Structured result</summary>
          <pre>{JSON.stringify(JSON.parse(row.result), null, 2)}</pre>
        </details>
      )}
      {row.unexpected.length > 0 && (
        <section className="catch-unexpected">
          <h2 className="label">Unexpected command outcomes</h2>
          {row.unexpected.map((cmd) => (
            <button
              className="link"
              key={cmd.id}
              onClick={() => openSplit(paths.trajectory(row.trajectory_id, cmd.fork_entry_id ?? undefined))}
            >
              Command {cmd.id} · expected {cmd.expect} · {cmd.exit_code === null ? cmd.state : `exit ${cmd.exit_code}`}{" "}
              ↗
            </button>
          ))}
          {row.surprises > row.unexpected.length && (
            <p>
              First {row.unexpected.length} of {row.surprises}
            </p>
          )}
        </section>
      )}
    </>
  );
}
// Exit/yield text and archived replies still get their presentation. They have no
// active, verifiable reply address for a draft, proposal or choice.
function ReadOnlyView({ text, n }: { text: string; n: number }) {
  return (
    <>
      <p className="catch-meta">Read-only view</p>
      <div inert>
        <InlineView text={text} n={n} said={null} />
      </div>
    </>
  );
}
export function Presentation({ row, state }: { row: api.WorkResult; state: api.HostState }) {
  if (!row.authored) return <pre className="catch-host">{row.body}</pre>;
  const active = state.trajectories.some((t) => t.id === row.trajectory_id && t.name === row.agent);
  if (safeViews) return <Words text={row.body} />;
  if (active && row.replyEntry)
    return <Words text={row.body} said={{ agent: row.agent, ref: `entry:${row.agent}/${row.replyEntry}` }} />;
  return (
    <InlineRenderer.Provider value={ReadOnlyView}>
      <Words text={row.body} />
    </InlineRenderer.Provider>
  );
}
export function Details({ row }: { row: api.WorkResult }) {
  const { pick, focusComposer } = useContext(Workspace);
  const ref = row.entry_id ? `entry:${row.trajectory_id}/${row.entry_id}` : null;
  return (
    <div className="catch-tools">
      {ref && (
        <button
          className="link catch-attach"
          title={`Attach ${ref} to your draft`}
          onClick={() => {
            if (pick(ref) !== false) focusComposer?.();
          }}
        >
          Attach to draft
        </button>
      )}
      {row.body && <Copy value={row.body} label="Copy full reply" />}
      <details className="catch-details">
        <summary>Details</summary>
        <p className="catch-meta">
          {fullTime(row.ended_at)} · {elapsed(row.started_at, Date.parse(row.ended_at))} elapsed
          {row.usd !== null && ` · ${dollars(row.usd)} recorded`} · {row.commands}{" "}
          {row.commands === 1 ? "command" : "commands"}
        </p>
        <ResultActions row={row} />
        <WakeMessages row={row} />
        <ResultEvidence row={row} />
      </details>
    </div>
  );
}
