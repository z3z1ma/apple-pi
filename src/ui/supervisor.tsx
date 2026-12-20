import { Fragment, memo, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SupervisorReview as Review, Supervision } from "../browser-contract.ts";
import { AgentPicker } from "./agent-picker.tsx";
import { clock, reviewWork, type HostState } from "./api.ts";
import { Copy } from "./controls.tsx";
import { dollars, elapsed, indexOf, Live, primaryAgents } from "./facts.ts";
import { canReadUnderstanding } from "./identity.ts";
import { Mark, SupervisorGlyph } from "./marks.tsx";
import { summary } from "./reply-summary.ts";
import { go, paths } from "./route.ts";
import { fullTime } from "./time.tsx";
import { useReadReport } from "./workspace-report.ts";
import { useSupervision } from "./use-supervision.ts";
import { RefChip, Words } from "./words.tsx";
import "./supervisor.css";

type Selected = { state: HostState; review: Review };
type Browse = { reviews: Review[]; current: string | undefined; open: (row: Review) => void };
const trigger = {
  manual: "By request",
  settled: "Agent settled",
  periodic: "Activity check",
  output: "Workspace output",
  legacy: "Earlier record",
};
const status = {
  queued: "Queued",
  running: "In progress",
  reported: "Report",
  finished: "No report",
  failed: "Failed",
  interrupted: "Interrupted",
};
const day = new Intl.DateTimeFormat([], { year: "numeric", month: "short", day: "numeric" });
const minute = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", hour12: false });
const at = (r: Review) => new Date(r.requested);
const subject = (r: Review) =>
  r.agentName ?? (r.agent ? `Agent ${r.agent.slice(0, 8)}` : r.publication ? "Past publication" : "Workspace");
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function NewReview({ state, refresh }: { state: HostState; refresh: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, choose] = useState("");
  const [sending, send] = useState(false);
  const [notice, notify] = useState("");
  const live = useContext(Live);
  const resume = state.supervisorPaused;
  const name = indexOf(state).byId.get(target)?.name;
  const title = resume ? "Resume Supervisor" : "New review";
  async function request() {
    send(true);
    try {
      await reviewWork(resume ? undefined : target || undefined);
      dialog.current?.close();
      refresh();
    } catch (error) {
      notify(String(error));
    } finally {
      send(false);
    }
  }
  return (
    <>
      <button
        className="btn primary"
        disabled={!live}
        onClick={() => {
          choose("");
          notify("");
          dialog.current?.showModal();
        }}
      >
        {title}
      </button>
      <dialog
        ref={dialog}
        aria-label={title}
        onCancel={(e) => {
          if (sending) e.preventDefault();
        }}
      >
        <div className="form">
          <h2>{title}</h2>
          {resume ? (
            <p>Resume automatic reviews and request a workspace review.</p>
          ) : (
            <AgentPicker
              state={state}
              selected={target}
              agents={primaryAgents(state)}
              onSelect={choose}
              label="Review subject"
              placeholder="Workspace"
              clearLabel="Review workspace instead"
            />
          )}
          <p>Supervisor can run commands, wake agents and start billable work.</p>
          {notice && (
            <p role="alert" className="fail-fact">
              {notice}
            </p>
          )}
          <div className="row">
            <button className="btn" disabled={sending} onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={!live || sending || !!(target && !name)}
              onClick={() => void request()}
            >
              {resume ? "Resume and review" : `Review ${name ?? "workspace"}`}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}

// One column per review, not per time interval. The empty slots on a young
// workspace keep one review from filling the entire chart.
const stripSize = 32;
function Activity({ reviews, current, open }: Browse) {
  const [focus, inspect] = useState<string>();
  const rows = reviews
    .filter((r) => !r.publication)
    .slice(0, stripSize)
    .reverse();
  if (!rows.length) return null;
  const peek = rows.find((r) => r.id === focus);
  const peak = Math.max(1, ...rows.map((r) => r.inferences));
  const cost = rows.reduce((sum, r) => sum + r.usd, 0);
  const total = rows.reduce((sum, r) => sum + r.inferences, 0);
  const sent = rows.reduce((sum, r) => sum + r.steering.length, 0);
  return (
    <section className="sv-strip" aria-label="Recent review activity">
      <div className="sv-totals">
        <h2>Last {count(rows.length, "review")}</h2>
        <div>
          <b>{dollars(cost)}</b> · {count(total, "inference")}
        </div>
        <div className="sv-key">{count(sent, "steering message")}</div>
      </div>
      <div className="sv-plot">
        <div className="sv-bars" onPointerLeave={() => inspect(undefined)}>
          {rows.map((r, i) => {
            const title = `${subject(r)} · ${fullTime(r.requested)} · ${status[r.status]} · ${count(r.inferences, "inference")} · ${count(r.steering.length, "steering message")} · ${dollars(r.usd)}`;
            return (
              <button
                key={r.id}
                style={{ gridColumn: stripSize - rows.length + i + 1 }}
                aria-current={current === r.id}
                aria-label={title}
                data-status={r.status}
                onFocus={() => inspect(r.id)}
                onBlur={() => inspect(undefined)}
                onPointerEnter={() => inspect(r.id)}
                onClick={() => open(r)}
              >
                {r.steering.length > 0 && <i />}
                <span style={{ height: `${(36 * r.inferences) / peak}px` }} />
              </button>
            );
          })}
        </div>
        <div className="sv-scale">
          {peek ? (
            <>
              <strong>{subject(peek)}</strong>
              <span>
                {minute.format(at(peek))} · {count(peek.inferences, "inference")} · {dollars(peek.usd)}
              </span>
            </>
          ) : (
            <>
              <span>{day.format(at(rows[0]!))}</span>
              <span>Inferences per review →</span>
              <span>Latest</span>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

const filters = {
  all: "All reviews",
  workspace: "Workspace",
  agents: "Agents",
  steered: "With steering",
  active: "Running or queued",
  gaps: "No report",
  past: "Past publications",
};
function inScope(r: Review, scope: string) {
  switch (scope) {
    case "workspace":
      return !r.agent && !r.publication;
    case "agents":
      return !!r.agent;
    case "steered":
      return r.steering.length > 0;
    case "active":
      return r.status === "queued" || r.status === "running";
    case "gaps":
      return ["failed", "interrupted", "finished"].includes(r.status);
    case "past":
      return !!r.publication;
    default:
      return true;
  }
}
function matches(r: Review, terms: string[]) {
  if (!terms.length) return true;
  const text = [
    subject(r),
    r.requested,
    day.format(at(r)),
    r.task && `task:${r.task} #${r.task}`,
    trigger[r.trigger],
    status[r.status],
    r.body,
    ...r.steering.flatMap((m) => [m.body, ...m.recipients.map((a) => a.name)]),
  ]
    .join(" ")
    .toLowerCase();
  return terms.every((t) => text.includes(t));
}
function HistoryRow({ state, review: r, current, open }: Selected & Pick<Browse, "open" | "current">) {
  return (
    <button className="sv-row" aria-current={current === r.id} data-status={r.status} onClick={() => open(r)}>
      <span className="sv-subject">
        {r.agent ? <Mark id={r.agent} state={state} name={subject(r)} size="xs" /> : <SupervisorGlyph />}
        <b>{subject(r)}</b>
        <time dateTime={r.requested} title={fullTime(r.requested)}>
          {minute.format(at(r))}
        </time>
      </span>
      {r.body && <span className="sv-excerpt">{summary(r.body) || "Open report"}</span>}
      <span className="sv-tag">
        {r.body ? trigger[r.trigger] : status[r.status]}
        {r.task && ` · #${r.task}`}
        {r.steering.length > 0 && <span className="sv-key">{r.steering.length} sent</span>}
      </span>
    </button>
  );
}
function History({
  state,
  reviews,
  hasMore,
  more,
  ...browse
}: Browse & { state: HostState; hasMore: boolean; more: () => void }) {
  const [query, search] = useState("");
  const [scope, filter] = useState("all");
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return reviews.filter((r) => inScope(r, scope) && matches(r, terms));
  }, [query, scope, reviews]);
  useLayoutEffect(() => {
    list.current?.scrollTo(0, 0);
  }, [query, scope]);
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [browse.current]);
  return (
    <section className="sv-history" aria-label="Review history">
      <div className="sv-filters">
        <div>
          <h2>
            History{" "}
            <span className="count">
              {rows.length}
              {hasMore && "+"}
            </span>
          </h2>
          <select aria-label="Filter reviews" value={scope} onChange={(e) => filter(e.target.value)}>
            {Object.entries(filters).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <input
          aria-label="Search reviews"
          type="search"
          placeholder="Agent, #task, date or text…"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && rows[0] && !e.nativeEvent.isComposing) browse.open(rows[0]);
          }}
        />
      </div>
      <div className="sv-list" ref={list}>
        {!rows.length && <p className="empty">No matching reviews{hasMore ? " loaded" : ""}.</p>}
        {rows.map((r, i) => (
          <Fragment key={r.id}>
            {(!i || day.format(at(r)) !== day.format(at(rows[i - 1]!))) && (
              <h3 className="label">{day.format(at(r))}</h3>
            )}
            <HistoryRow state={state} review={r} {...browse} />
          </Fragment>
        ))}
        {hasMore && (
          <button className="btn" onClick={more}>
            Load older reviews
          </button>
        )}
      </div>
    </section>
  );
}

const Prose = memo(function Prose({ text }: { text: string }) {
  // Read-only native views. A report isn't an invitation to answer a worker.
  return <Words text={text} />;
});
function Report({ review: r }: { review: Review }) {
  return (
    <>
      {r.body ? (
        <Prose text={r.body} />
      ) : (
        <p className="sv-note">
          {status[r.status]} ·{" "}
          {r.ended ? "Supervisor did not return a report." : "A report will appear here when Supervisor replies."}
        </p>
      )}
      {!!r.refs?.length && (
        <div className="sv-sources">
          <span className="label">Sources</span>
          {r.refs.map((value) => (
            <RefChip key={value} value={value} />
          ))}
        </div>
      )}
    </>
  );
}
function Steering({ state, review: r, refresh }: Selected & { refresh: () => void }) {
  if (!r.steering.length) return <p className="sv-note">No steering messages recorded for this review.</p>;
  return (
    <>
      <p className="sv-note">
        Delivery shows where a message reached the conversation, not whether the issue was resolved.{" "}
        <button className="link" onClick={refresh}>
          Refresh delivery
        </button>
      </p>
      {r.steering.map((m) => (
        <section className="sv-message" key={m.id}>
          <div className="sv-sources">
            <time title={fullTime(m.at)} dateTime={m.at}>
              {clock(m.at)}
            </time>
            <RefChip value={`message:${m.id}`} />
          </div>
          <Prose text={m.body} />
          <div className="sv-recipients">
            {m.recipients.map((a) => (
              <button key={a.id} onClick={() => go(paths.trajectory(a.id, a.entry))}>
                <Mark state={state} name={a.name} id={a.id} size="xs" />
                <b>{a.name}</b>
                <span>{a.entry ? "Delivered" : "No delivery recorded"} ↗</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
function events(r: Review) {
  return [
    { at: r.requested, label: trigger[r.trigger] },
    ...(r.started ? [{ at: r.started, label: "Started" }] : []),
    ...r.steering.map((m) => ({
      at: m.at,
      label: `Sent message ${m.id} → ${m.recipients.map((a) => a.name).join(", ")}`,
    })),
    ...(r.ended ? [{ at: r.ended, label: r.body ? "Report recorded" : status[r.status] }] : []),
  ];
}
function Sources({ review: r }: { review: Review }) {
  return (
    <div className="sv-sources">
      {r.supervisor && r.entry && (
        <>
          <span>Supervisor entry · {r.entry}</span>
          <Copy label="Copy Supervisor entry reference" value={`entry:${r.supervisor}/${r.entry}`} />
        </>
      )}
      {r.agent && r.reply && (
        <>
          <span>Reviewed reply</span>
          <RefChip value={`entry:${r.agent}/${r.reply}`} />
        </>
      )}
      {r.task && <RefChip value={`task:${r.task}`} />}
    </div>
  );
}
function Record({ review: r }: { review: Review }) {
  const steps = events(r);
  return (
    <div className="sv-record">
      <Sources review={r} />
      {r.publication ? (
        <p className="sv-note">Publication #{r.publication} predates review tracking.</p>
      ) : (
        <>
          <div className="sv-facts">
            <b>{dollars(r.usd)}</b>
            <span>{count(r.inferences, "inference")}</span>
            <span>{count(r.commands, "command")}</span>
            {r.started && r.ended && <span>{elapsed(r.started, Date.parse(r.ended))} elapsed</span>}
          </div>
          <ol>
            {steps.map((step, i) => (
              <li key={i}>
                <time title={fullTime(step.at)} dateTime={step.at}>
                  {clock(step.at)}
                </time>
                <span>{step.label}</span>
              </li>
            ))}
          </ol>
          {r.tools.length > 0 && <Tools review={r} />}
          {r.shell.length > 0 && (
            <section className="sv-commands">
              <h3 className="label">Commands</h3>
              {r.shell.map((c) => (
                <details key={c.id}>
                  <summary>
                    #{c.id} · {c.command.split("\n", 1)[0]}
                  </summary>
                  <pre>{c.command}</pre>
                </details>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
function Tools({ review: r }: { review: Review }) {
  const max = Math.max(...r.tools.map((t) => t.count));
  return (
    <section className="sv-tools">
      <h3 className="label">Tool calls</h3>
      {r.tools.map((t) => (
        <div key={t.name}>
          <span>{t.name}</span>
          <i>
            <span style={{ width: `${(100 * t.count) / max}%` }} />
          </i>
          <b>{t.count}</b>
        </div>
      ))}
    </section>
  );
}
function Reading({ state, review: r, refresh }: Selected & { refresh: () => void }) {
  const [page, show] = useState("Report");
  useReadReport(state, page === "Report" && r.body ? r.id : undefined);
  return (
    <article className="sv-reading" aria-label={`${subject(r)} review`}>
      <header>
        <div className="sv-dateline">
          <time dateTime={r.requested} title={fullTime(r.requested)}>
            {day.format(at(r))} · {minute.format(at(r))}
          </time>
          <span>{trigger[r.trigger]}</span>
          <Copy label="Copy review link" value={new URL(paths.supervisor(r.id), location.origin).href} />
        </div>
        <h2>
          {r.agent && <Mark state={state} name={subject(r)} id={r.agent} size="sm" />}
          {subject(r)}
          {r.agent && (
            <button className="link" onClick={() => go(paths.trajectory(r.agent!, r.reply))}>
              {r.reply ? "Reviewed reply" : "Conversation"} ↗
            </button>
          )}
        </h2>
        <nav aria-label="Review sections">
          {["Report", "Steering", "Record"].map((tab) => (
            <button key={tab} aria-pressed={page === tab} onClick={() => show(tab)}>
              {tab}
              {tab === "Steering" && ` (${r.steering.length})`}
            </button>
          ))}
        </nav>
      </header>
      <div className="sv-document" hidden={page !== "Report"}>
        <Report review={r} />
      </div>
      {page === "Steering" && <Steering state={state} review={r} refresh={refresh} />}
      {page === "Record" && <Record review={r} />}
    </article>
  );
}

function ReviewDesk({
  state,
  data,
  id,
  more,
  refresh,
}: {
  state: HostState;
  data: Supervision;
  id: string | undefined;
  more: () => void;
  refresh: () => void;
}) {
  const { reviews, hasMore } = data;
  const latest = reviews.find((r) => !r.agent && !r.publication && r.body);
  // Don't displace a report mid-read when the host announces another one.
  const [first] = useState(latest?.id);
  const [history, browse] = useState(false);
  const initial = reviews.find((r) => r.id === first) ?? latest ?? reviews[0];
  const selected = id ? reviews.find((r) => r.id === id) : initial;
  const current = selected?.id;
  function open(row: Review) {
    browse(false);
    go(paths.supervisor(row.id));
  }
  const props = { reviews, current, open };
  return (
    <div className="sv-desk" data-history={history}>
      <div className="sv-access">
        <button className="btn sv-toggle" aria-pressed={history} onClick={() => browse(!history)}>
          {history ? "← Reading" : "History"}
        </button>
        {latest && (
          <button className="link" aria-current={latest.id === current} onClick={() => open(latest)}>
            Latest workspace report →
          </button>
        )}
      </div>
      <Activity {...props} />
      <History {...props} state={state} hasMore={hasMore} more={more} />
      {selected ? (
        <Reading key={selected.id} state={state} review={selected} refresh={refresh} />
      ) : (
        <p className="sv-reading sv-note" role="status">
          {id
            ? "This review is not available."
            : "No reviews yet. Request a workspace review or choose an agent to investigate."}
        </p>
      )}
    </div>
  );
}
export function Supervisor({ state, id }: { state: HostState; id?: string | undefined }) {
  const { data, error, more, refresh } = useSupervision(state, true, undefined, id);
  if (!canReadUnderstanding()) return <p className="empty">Supervisor reports are private to the workspace owner.</p>;
  const active = data?.reviews.find((r) => r.status === "running" || r.status === "queued");
  return (
    <section className="supervisor-page">
      <header className="sv-head">
        <SupervisorGlyph />
        <h1>Supervisor</h1>
        {state.supervisorPaused ? (
          <span className="attn-fact">Paused</span>
        ) : (
          active && (
            <button className="link" onClick={() => go(paths.supervisor(active.id))}>
              <i className="dot run" /> {status[active.status]} · {subject(active)}
            </button>
          )
        )}
        <NewReview state={state} refresh={refresh} />
      </header>
      {error && (
        <p className="sv-notice fail-fact" role="alert">
          {state.supervisorRevision === undefined ? "Reports unavailable. Restart the host after updating." : error}{" "}
          <button className="link" onClick={refresh}>
            Retry
          </button>
        </p>
      )}
      {data ? (
        <ReviewDesk state={state} id={id} data={data} more={more} refresh={refresh} />
      ) : (
        !error && (
          <p className="sv-notice" role="status">
            Loading reviews…
          </p>
        )
      )}
    </section>
  );
}
