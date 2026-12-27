import { useContext } from "react";
import type * as api from "./api.ts";
import { summary } from "./reply-summary.ts";
import { dollars, elapsed } from "./facts.ts";
import { Mark } from "./marks.tsx";
import { go, openSplit, paths, setParam } from "./route.ts";
import { fullTime, When } from "./time.tsx";
import { Copy } from "./controls.tsx";
import { AnnotationButton } from "./annotations.tsx";
import { session } from "./identity.ts";
import { projectPath } from "./view-root.ts";
import { Path } from "./path.tsx";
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
function InputMessages({ row }: { row: api.WorkResult }) {
  const { open } = useContext(Workspace);
  if (!row.asks.length) return null;
  return (
    <section className="catch-asks" aria-label="Wake messages and human follow-ups">
      {row.asks.map((ask) => (
        <button
          key={ask.id}
          className="catch-question"
          onClick={() => (ask.peer ? open(`message:${ask.id}`) : setParam("panel", `work:${ask.id}`))}
        >
          <span className="catch-byline">
            <b>
              {ask.author ?? (ask.peer ? "agent" : "human")} · {ask.wake ? "wake" : "delivered during work"}
            </b>
            <span className="link">{ask.peer ? "Open message" : "Follow work"} →</span>
          </span>
          <strong>{summary(ask.body) || `Message ${ask.id}`}</strong>
        </button>
      ))}
      {row.moreAsks && <p className="catch-meta">Showing 12 messages.</p>}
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
type Command = api.WorkResult["shell"]["commands"][number];
function CommandLine({ cmd, row }: { cmd: Command; row: api.WorkResult }) {
  const exit = cmd.state === "exited" && cmd.exit_code !== null ? `exit ${cmd.exit_code}` : cmd.state;
  return (
    <div className="catch-command">
      <div>
        <span className={cmd.mismatch ? "fail-fact" : undefined}>
          {exit}
          {cmd.mismatch ? " · unexpected" : ""}
        </span>
        {cmd.expect && ` · expected ${cmd.expect}`}
        {` · #${cmd.id}`}
        {row.runs > 1 && ` · run ${cmd.owner}`}
        {cmd.entry && (
          <button className="link" onClick={() => openSplit(paths.trajectory(row.trajectory_id, cmd.entry))}>
            {cmd.launch ? "Launch" : "Receipt"} ↗
          </button>
        )}
      </div>
      <code>
        {cmd.command}
        {cmd.clipped ? "…" : ""}
      </code>
    </div>
  );
}
function ShellEvidence({ row }: { row: api.WorkResult }) {
  const { commands, total } = row.shell;
  if (!total) return <p className="catch-meta">No shell commands linked to this work.</p>;
  const lines = commands.map((cmd) => <CommandLine key={cmd.id} cmd={cmd} row={row} />);
  return (
    <div className="catch-shell">
      <h2 className="label">Shell commands · {total}</h2>
      {commands.length > 1 && <p>Unexpected outcomes first, then nonzero or incomplete exits.</p>}
      {lines.slice(0, 3)}
      {lines.length > 3 && (
        <details>
          <summary>
            {lines.length - 3} more {lines.length === 4 ? "command" : "commands"}
          </summary>
          {lines.slice(3)}
        </details>
      )}
      {total > lines.length && (
        <p>
          Showing {lines.length} of {total}. Inspect work for the full record.
        </p>
      )}
      <p className="catch-limits">
        {row.authored && `The reply is ${row.agent}’s account. `}Shell exits alone don’t establish which checks passed
        or which files changed.
      </p>
    </div>
  );
}
function InspectFiles({ row }: { row: api.WorkResult }) {
  const { state } = useContext(Workspace);
  if (!row.shell.total || session()?.person.role !== "owner") return null;
  const root = state?.trajectories.find((t) => t.id === row.trajectory_id)?.cwd;
  if (!root) return null;
  return (
    <div className="catch-changes">
      <h2 className="label">Current workspace · not a run snapshot</h2>
      <Path value={root} />
      <div className="catch-actions">
        <button className="btn small" onClick={() => openSplit(projectPath(paths.codebase, root))}>
          Browse files ↗
        </button>
        <button className="btn small" onClick={() => openSplit(projectPath(paths.changes, root))}>
          Git changes ↗
        </button>
      </div>
    </div>
  );
}
function ResultEvidence({ row }: { row: api.WorkResult }) {
  const refs = [...new Set([...row.refs, ...row.files])];
  return (
    <>
      {row.changes.length > 0 && (
        <div className="catch-changes">
          <h2 className="label">State changes</h2>
          {row.changes.map((change) => (
            <div key={change.ref}>
              <RefChip value={change.ref} />
              {change.removed && " · removed"}
            </div>
          ))}
        </div>
      )}
      {refs.length > 0 && (
        <div className="catch-changes">
          <h2 className="label">References from {row.agent}</h2>
          <div className="catch-actions">
            {refs.map((ref) => (
              <RefChip key={ref} value={ref} />
            ))}
          </div>
        </div>
      )}
      {row.moreChanges && <p className="catch-meta">Showing up to 12 recent state changes and 12 file links.</p>}
      {row.result !== "null" && (
        <details className="catch-data">
          <summary>Structured result</summary>
          <pre>{JSON.stringify(JSON.parse(row.result), null, 2)}</pre>
        </details>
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
        <summary>
          Work record{row.shell.surprises > 0 && <span className="fail-fact"> · {row.shell.surprises} unexpected</span>}
        </summary>
        <p className="catch-meta">
          Run {row.run_id}
          {row.outcome !== "suspended" && ` · ${row.outcome}`} · {fullTime(row.ended_at)} ·{" "}
          {elapsed(row.started_at, Date.parse(row.ended_at))} elapsed
          {row.usd !== null && ` · ${dollars(row.usd)} recorded`} · {row.commands}{" "}
          {row.commands === 1 ? "command" : "commands"}
        </p>
        <ResultActions row={row} />
        {row.runs > 1 && (
          <p className="catch-meta">
            Below: {row.runs} runs linked by select waits. Figures above cover the last run only.
          </p>
        )}
        <InputMessages row={row} />
        <ShellEvidence row={row} />
        <ResultEvidence row={row} />
        <InspectFiles row={row} />
      </details>
    </div>
  );
}
