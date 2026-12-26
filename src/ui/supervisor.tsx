import { memo, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SupervisorReview as Review, SupervisorSummary, SupervisorInbox } from "../browser-contract.ts";
import { AgentPicker } from "./agent-picker.tsx";
import { clock, reviewWork, type HostState } from "./api.ts";
import { Copy } from "./controls.tsx";
import { dollars, elapsed, indexOf, Live, primaryAgents } from "./facts.ts";
import { canReadUnderstanding } from "./identity.ts";
import { Mark, SupervisorGlyph } from "./marks.tsx";
import { shareOrigin, go, paths } from "./route.ts";
import { fullTime, useNow } from "./time.tsx";
import { useReadReport } from "./workspace-report.ts";
import { useReviewInbox, useReviewDetail } from "./use-review-inbox.ts";
import { summary } from "./reply-summary.ts";
import { RefChip, Words } from "./words.tsx";
import { ReviewSettings } from "./supervisor-settings.tsx";
import "./supervisor.css";

type Selected = { state: HostState; review: Review };
type Browse = {
  reviews: SupervisorSummary[];
  current: string | undefined;
  open: (row: SupervisorSummary, section?: Section) => void;
};
const sections = ["Review", "Steering", "Record"] as const;
type Section = (typeof sections)[number];
function reviewPath(id: string, section: Section) {
  return paths.supervisor(id) + (section === "Review" ? "" : `?section=${section.toLowerCase()}`);
}
function currentSection() {
  const section = new URLSearchParams(location.search).get("section");
  return sections.find((s) => s.toLowerCase() === section) ?? "Review";
}
const trigger = {
  manual: "By request",
  settled: "Agent settled",
  periodic: "Activity check",
  output: "Workspace output",
  legacy: "Earlier record",
};
const status = {
  queued: "Queued",
  dismissed: "Dismissed",
  running: "In progress",
  reported: "Report",
  finished: "No report",
  failed: "Failed",
  interrupted: "Interrupted",
};
const day = new Intl.DateTimeFormat([], { year: "numeric", month: "short", day: "numeric" });
const minute = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", hour12: false });
const at = (r: Pick<Review, "requested">) => new Date(r.requested);
const subject = (r: Pick<Review, "agentName" | "agent" | "publication">) =>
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
            <p>
              Resume automatic checks if enabled and request a workspace review. This won’t change your automatic review
              setting.
            </p>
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
  const [metric, plot] = useState<"usd" | "inferences">("inferences");
  const [focus, inspect] = useState<string>();
  const rows = reviews
    .filter((r) => !r.publication)
    .slice(0, stripSize)
    .reverse();
  if (!rows.length) return null;
  const peek = rows.find((r) => r.id === focus);
  const peak = Math.max(Number.EPSILON, ...rows.map((r) => r[metric]));
  const cost = rows.reduce((sum, r) => sum + r.usd, 0);
  const total = rows.reduce((sum, r) => sum + r.inferences, 0);
  const latest = rows.findLast((r) => r.sent > 0);
  const sent = rows.reduce((sum, r) => sum + r.sent, 0);
  return (
    <section className="sv-strip" aria-label="Recent review activity">
      <div className="sv-totals">
        <h2>Last {count(rows.length, "started review")}</h2>
        <div className="sv-metric" role="group" aria-label="Chart metric">
          <button aria-pressed={metric === "inferences"} onClick={() => plot("inferences")}>
            {count(total, "inference")}
          </button>
          <button aria-pressed={metric === "usd"} onClick={() => plot("usd")}>
            {dollars(cost)}
          </button>
        </div>
        <div className="sv-key">
          {count(sent, "steering message")}
          {latest && (
            <button
              className="link"
              aria-label="Open latest review with steering"
              onClick={() => open(latest, "Steering")}
            >
              Latest →
            </button>
          )}
        </div>
      </div>
      <div className="sv-plot">
        <div className="sv-bars" onPointerLeave={() => inspect(undefined)}>
          {rows.map((r, i) => {
            const title = `${subject(r)} · ${fullTime(r.requested)} · ${status[r.status]} · ${count(r.inferences, "inference")} · ${count(r.sent, "steering message")} · ${dollars(r.usd)}`;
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
                {r.sent > 0 && <i />}
                <span style={{ height: `${(30 * r[metric]) / peak}px` }} />
              </button>
            );
          })}
        </div>
        <div className="sv-scale">
          {peek ? (
            <>
              <strong>{subject(peek)}</strong>
              <span>
                {status[peek.status]} · {minute.format(at(peek))} · {count(peek.inferences, "inference")} ·{" "}
                {dollars(peek.usd)}
              </span>
            </>
          ) : (
            <>
              <span>{day.format(at(rows[0]!))}</span>
              <span>{metric === "usd" ? "Cost" : "Inferences"} per review →</span>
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
  agents: "Agent reviews",
  steered: "With steering",
  active: "Running or queued",
  queued: "Queued",
  dismissed: "Dismissed",
  gaps: "No report",
  past: "Past publications",
};
// Stable slots keep the scrollbar and day headings in place while a row is
// unmounted. Reports and failure reasons reserve a second line.
const heading = 24;
const overscan = 300;
function historyLayout(reviews: Browse["reviews"]) {
  let group = { date: "", top: 0, height: 0 };
  const positions = new Map<string, number>();
  const rows = reviews.map((review, i) => {
    const date = day.format(at(review));
    if (date !== group.date) group = { date, top: group.top + group.height, height: heading };
    const top = group.top + group.height;
    const height = review.hasReport || review.reason ? 50 : 32;
    group.height += height;
    positions.set(review.id, i);
    return { review, group, top, height };
  });
  return { rows, positions, height: group.top + group.height };
}
type Layout = ReturnType<typeof historyLayout>;
type Slot = Layout["rows"][number];
function visibleDays({ rows, positions }: Layout, top: number, bottom: number, current?: string, focus?: string) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid]!.top < top - overscan) lo = mid + 1;
    else hi = mid;
  }
  // Keep both tab entry points, the selection and the focused button's tab
  // neighbors mounted, even if a wheel scroll leaves focus far off screen.
  const indices = new Set([0, rows.length - 1]);
  for (let i = lo; i < rows.length && rows[i]!.top < bottom + overscan; i++) indices.add(i);
  if (current) indices.add(positions.get(current) ?? -1);
  const active = focus && positions.get(focus);
  if (typeof active === "number") for (let i = active - 1; i <= active + 1; i++) indices.add(i);
  const slots = [...indices]
    .sort((a, b) => a - b)
    .map((i) => rows[i])
    .filter((slot) => slot !== undefined);
  return Map.groupBy(slots, (slot) => slot.group);
}
function excerpt(r: SupervisorSummary) {
  return r.reason ?? (r.hasReport ? summary(r.excerpt ?? "") || "Open report" : undefined);
}
function HistoryRow({
  state,
  slot,
  current,
  open,
}: { state: HostState; slot: Slot } & Pick<Browse, "open" | "current">) {
  const { review: r, top, height, group } = slot;
  const preview = excerpt(r);
  return (
    <button
      className="sv-row"
      style={{ top: top - group.top, height }}
      data-review={r.id}
      aria-current={current === r.id}
      data-status={r.status}
      onClick={() => open(r)}
    >
      <span className="sv-subject">
        {r.agent ? <Mark id={r.agent} state={state} name={subject(r)} size="xs" /> : <SupervisorGlyph />}
        <b>{subject(r)}</b>
        {r.task && <span className="sv-task">#{r.task}</span>}
      </span>
      <span className="sv-tag" title={trigger[r.trigger]}>
        {r.sent > 0 && <span className="sv-key">{r.sent} sent</span>}
        {(!r.hasReport || !r.sent) && <span>{r.status === "running" ? "Running" : status[r.status]}</span>}
      </span>
      <time dateTime={r.requested} title={fullTime(r.requested)}>
        {minute.format(at(r))}
      </time>
      {preview && <span className="sv-excerpt">{preview}</span>}
    </button>
  );
}
function HistoryList({
  state,
  reviews,
  hasMore,
  more,
  pending,
  query,
  scope,
  ...browse
}: Omit<HistoryProps, "search" | "filter">) {
  const list = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<string>();
  const [view, setView] = useState({ top: 0, bottom: 0 });
  const layout = useMemo(() => historyLayout(reviews), [reviews]);
  const days = visibleDays(layout, view.top, view.bottom, browse.current, focus);
  useLayoutEffect(() => {
    list.current!.scrollTop = 0;
  }, [query, scope]);
  useLayoutEffect(() => {
    const node = list.current!;
    function measure() {
      const top = Math.floor(node.scrollTop / overscan) * overscan;
      const bottom = top + overscan + node.clientHeight;
      setView((old) => (old.top === top && old.bottom === bottom ? old : { top, bottom }));
    }
    // A narrow screen may be showing only the reader when selection changes.
    let hidden = true;
    function resize() {
      if (hidden && node.clientHeight)
        node.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
      hidden = !node.clientHeight;
      measure();
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    node.addEventListener("scroll", measure);
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", measure);
    };
  }, [browse.current]);
  return (
    <div
      className="sv-list"
      ref={list}
      inert={pending}
      aria-busy={pending}
      onFocus={(e) => setFocus(e.target.dataset.review)}
      onBlur={(e) => {
        // Blur precedes focus. Unpinning here during Tab would remove its
        // destination if the user scrolled the focused row out of view.
        if (!e.currentTarget.contains(e.relatedTarget)) setFocus(undefined);
      }}
    >
      {!reviews.length && !pending && <p className="empty">No matching reviews.</p>}
      <div className="sv-window" style={{ height: layout.height }}>
        {Array.from(days, ([group, slots]) => (
          <div key={group.date} className="sv-day" style={{ top: group.top, height: group.height }}>
            <h3 className="label" style={{ height: heading }}>
              {group.date}
            </h3>
            {slots.map((slot) => (
              <HistoryRow key={slot.review.id} state={state} slot={slot} {...browse} />
            ))}
          </div>
        ))}
      </div>
      {hasMore && (
        <button className="btn" onClick={more}>
          Load older reviews
        </button>
      )}
    </div>
  );
}
type HistoryProps = Browse & {
  state: HostState;
  hasMore: boolean;
  more: () => void;
  pending: boolean;
  query: string;
  scope: string;
  search: (s: string) => void;
  filter: (s: string) => void;
};
function History({ search, filter, queued, ...props }: HistoryProps & { queued: number | undefined }) {
  const { reviews, query, scope, hasMore, pending, open } = props;
  return (
    <section className="sv-history" aria-label="Review history">
      <div className="sv-filters">
        <div>
          <h2>
            History <span className="count">{pending ? "Searching…" : `${reviews.length}${hasMore ? "+" : ""}`}</span>
          </h2>
          {queued !== undefined && (
            <button
              className="sv-queue"
              aria-pressed={scope === "queued"}
              onClick={() => {
                search("");
                filter(scope === "queued" ? "all" : "queued");
              }}
            >
              {queued} queued
            </button>
          )}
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
          placeholder="Agent, recipient, #task, text…"
          title="Search by agent, recipient, #task, date, report or steering text"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !pending && reviews[0] && !e.nativeEvent.isComposing) open(reviews[0]);
          }}
        />
      </div>
      <HistoryList {...props} />
    </section>
  );
}

const Prose = memo(function Prose({ text }: { text: string }) {
  // Read-only native views. A report isn't an invitation to answer a worker.
  return <Words text={text} />;
});
type Issue = NonNullable<Review["contextIssues"]>[number];
function repairStatus(issue: Issue, running: boolean) {
  if (issue.failure) return issue.failure;
  if (issue.replacementVersion) return `Supervisor replaced the context with version ${issue.replacementVersion}.`;
  return running ? "Supervisor is repairing its context…" : "Context repair ended without a replacement.";
}
function IssueDetails({ issue, running }: { issue: Issue; running: boolean }) {
  const { overflow } = issue;
  return (
    <div className="sv-issue">
      {overflow && (
        <p>
          The provider counted <strong>{overflow.prompt.toLocaleString()}</strong> prompt tokens, above its{" "}
          {overflow.limit.toLocaleString()} limit.
        </p>
      )}
      <p className="sv-estimate">Host estimate: {issue.estimate.toLocaleString()} tokens</p>
      {issue.repairSteps !== undefined && <p>{repairStatus(issue, running)}</p>}
      <div className="sv-sources">
        <time dateTime={issue.at} title={fullTime(issue.at)}>
          {day.format(new Date(issue.at))} · {clock(issue.at)}
        </time>
        {issue.rejectedReview && (
          <button className="link" onClick={() => go(paths.supervisor(`review-${issue.rejectedReview}`))}>
            Review #{issue.rejectedReview} ↗
          </button>
        )}
        <span>Inference #{issue.inference}</span>
        <span>{issue.model}</span>
        {issue.repairSteps !== undefined && <span>{count(issue.repairSteps, "repair inference")}</span>}
      </div>
      {issue.error && (
        <details>
          <summary>Inference error</summary>
          {issue.error}
        </details>
      )}
    </div>
  );
}
function Deadline({ review: r }: { review: Review }) {
  if (!r.started || !r.ended || !r.limitMinutes) return null;
  return (
    <span className="sv-sources">
      {elapsed(r.started, Date.parse(r.ended))} elapsed · {r.limitMinutes} min limit
    </span>
  );
}
function Failure({ review: r }: { review: Review }) {
  const last = r.contextIssues?.at(-1);
  const overflow = last?.overflow && last.error === r.reason;
  const repairFailure = r.contextIssues?.some((issue) => issue.failure && issue.failure === r.reason);
  return (
    <>
      <strong>
        {status[r.status]}
        {overflow && " · Prompt too long"}
      </strong>
      {!overflow && !repairFailure && <p>{r.reason || "No cause was recorded."}</p>}
      <Deadline review={r} />
    </>
  );
}
function Diagnostics({ review: r }: { review: Review }) {
  const failed = r.status === "failed" || r.status === "interrupted";
  if (!failed && !r.reason && !r.contextIssues?.length) return null;
  return (
    <section className="sv-diagnostics" aria-label="Review diagnostics">
      {failed ? <Failure review={r} /> : r.reason && <p>{r.reason}</p>}
      {r.contextIssues?.map((issue) => (
        <IssueDetails key={issue.inference} issue={issue} running={r.status === "running"} />
      ))}
    </section>
  );
}
function Report({ review: r, dismiss }: { review: Review; dismiss: Dismiss }) {
  if (!r.body)
    return (
      <>
        {(r.status === "queued" || r.status === "running") && <PendingReview review={r} dismiss={dismiss} />}
        {(r.status === "finished" || r.status === "reported") && (
          <p className="sv-note">Supervisor did not return a report.</p>
        )}
        {r.status === "dismissed" && <p className="sv-note">Dismissed</p>}
        <Diagnostics review={r} />
      </>
    );
  return (
    <>
      <Prose text={r.body} />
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
    <section className="sv-steering" aria-label="Steering messages">
      <div className="sv-delivery">
        <h3 className="sv-key">Sent by Supervisor</h3>
        <button className="link" onClick={refresh}>
          Refresh delivery
        </button>
      </div>
      {r.steering.map((m) => (
        <section className="sv-message" key={m.id}>
          <div className="sv-message-head">
            <div className="sv-recipients">
              {m.recipients.map((a) => (
                <button key={a.id} onClick={() => go(paths.trajectory(a.id, a.entry))}>
                  <span>To</span>
                  <Mark state={state} name={a.name} id={a.id} size="xs" />
                  <b>{a.name}</b>
                  <span>{a.entry ? "Delivered · View in chat ↗" : "No delivery recorded · Open chat ↗"}</span>
                </button>
              ))}
            </div>
            <div className="sv-sources">
              <time title={fullTime(m.at)} dateTime={m.at}>
                {clock(m.at)}
              </time>
              <RefChip value={`message:${m.id}`} />
            </div>
          </div>
          <Prose text={m.body} />
        </section>
      ))}
      <p className="sv-note">Delivery confirms a message reached the conversation, not that the issue was resolved.</p>
    </section>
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
          <Diagnostics review={r} />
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
type Dismiss = ReturnType<typeof useReviewInbox>["dismiss"];
function Duration({ from }: { from: string }) {
  return (
    <time dateTime={from} title={fullTime(from)}>
      {elapsed(from, useNow())}
    </time>
  );
}
function PendingReview({ review: r, dismiss }: { review: Review; dismiss: Dismiss }) {
  const live = useContext(Live);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  async function remove() {
    fail("");
    wait(true);
    try {
      await dismiss(r.id);
    } catch (cause) {
      fail(String(cause));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="sv-pending">
      <div className="sv-facts">
        {r.status === "running" ? (
          <>
            <b>Running</b>
            <span>
              <Duration from={r.started ?? r.requested} />
              {r.limitMinutes && ` / ${r.limitMinutes}:00`}
            </span>
            <span>{count(r.inferences, "inference")}</span>
            <span>{dollars(r.usd)}</span>
          </>
        ) : (
          <>
            <b>Queued</b>
            <Duration from={r.requested} />
            <button className="btn" disabled={!live || busy} onClick={() => void remove()}>
              {busy ? "Dismissing…" : "Dismiss review"}
            </button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="fail-fact">
          {error}
        </p>
      )}
      <Sources review={r} />
    </div>
  );
}
function Dateline({ review: r, page }: { review: Review; page: Section }) {
  return (
    <div className="sv-dateline">
      <time dateTime={r.requested} title={fullTime(r.requested)}>
        {day.format(at(r))} · {minute.format(at(r))}
      </time>
      <span>{trigger[r.trigger]}</span>
      {r.id.startsWith("review-") && <span>Review #{r.id.slice(7)}</span>}
      <Copy label="Copy review link" value={new URL(reviewPath(r.id, page), shareOrigin()).href} />
    </div>
  );
}
function Reading({ state, review: r, refresh, dismiss }: Selected & { refresh: () => void; dismiss: Dismiss }) {
  const page = currentSection();
  const reader = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    reader.current!.scrollTop = 0;
  }, [page]);
  useReadReport(state, page === "Review" && r.body ? r.id : undefined, reader);
  return (
    <article ref={reader} className="sv-reading" aria-label={`${subject(r)} review`}>
      <header>
        <Dateline review={r} page={page} />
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
          {sections.map((tab) => (
            <button key={tab} aria-pressed={page === tab} onClick={() => go(reviewPath(r.id, tab))}>
              {tab}
              {tab === "Steering" && ` (${r.steering.length})`}
            </button>
          ))}
        </nav>
      </header>
      <div className="sv-document" hidden={page !== "Review"}>
        <Report review={r} dismiss={dismiss} />
      </div>
      {(page === "Steering" || (page === "Review" && r.steering.length > 0)) && (
        <Steering state={state} review={r} refresh={refresh} />
      )}
      {page === "Record" && <Record review={r} />}
    </article>
  );
}

function ReviewPanel({
  state,
  current,
  inbox,
}: {
  state: HostState;
  current: string | undefined;
  inbox: ReturnType<typeof useReviewInbox>;
}) {
  const { review: selected, error } = useReviewDetail(state, current, inbox.attempt);
  return error ? (
    <p className="sv-reading sv-note" role="alert">
      {error}{" "}
      <button className="link" onClick={inbox.refresh}>
        Retry
      </button>
    </p>
  ) : selected ? (
    <Reading key={selected.id} state={state} review={selected} refresh={inbox.refresh} dismiss={inbox.dismiss} />
  ) : (
    <p className="sv-reading sv-note" role="status">
      {current
        ? selected === null
          ? "This review is not available."
          : "Loading review…"
        : "No reviews yet. Request a workspace review or choose an agent to investigate."}
    </p>
  );
}

function ReviewDesk({
  state,
  data,
  id,
  inbox,
}: {
  state: HostState;
  data: SupervisorInbox;
  id: string | undefined;
  inbox: ReturnType<typeof useReviewInbox>;
}) {
  const { reviews, hasMore, latest } = data;
  // Don't displace a report mid-read when the host announces another one.
  const initial = latest?.id ?? reviews[0]?.id;
  const [first] = useState(initial);
  const [history, browse] = useState(false);
  const current = id ?? first ?? initial;
  function open(row: SupervisorSummary, section: Section = "Review") {
    browse(false);
    go(reviewPath(row.id, section));
  }
  const props = { current, open };
  return (
    <div className="sv-desk" data-history={history}>
      <div className="sv-access">
        <button className="btn sv-toggle" aria-pressed={history} onClick={() => browse(!history)}>
          {history ? "← Reading" : "History"}
        </button>
        {latest && (
          <button
            className="link"
            aria-current={latest.id === current && currentSection() === "Review"}
            onClick={() => open(latest)}
          >
            Latest workspace report →
          </button>
        )}
      </div>
      <Activity {...props} reviews={data.activity} />
      <History
        {...props}
        open={(row) => open(row, inbox.controls.scope === "steered" ? "Steering" : "Review")}
        queued={data.queued}
        {...inbox.controls}
        reviews={reviews}
        state={state}
        hasMore={hasMore}
      />
      <ReviewPanel state={state} current={current} inbox={inbox} />
    </div>
  );
}
function ReviewStatus({ state, active }: { state: HostState; active: SupervisorSummary | undefined }) {
  const settings = state.supervisorSettings;
  const automatic = settings?.enabled && !!(settings.intervalMinutes || settings.outputTokens || settings.settled);
  return (
    <>
      {settings && (
        <span className="sv-auto" data-enabled={automatic}>
          Auto {automatic ? "on" : "off"}
        </span>
      )}
      {state.supervisorPaused ? (
        <span className="attn-fact">Paused</span>
      ) : (
        active && (
          <button className="link" onClick={() => go(paths.supervisor(active.id))}>
            <i className="dot run" /> {status[active.status]} · {subject(active)}{" "}
            {active.started && <Duration from={active.started} />}
          </button>
        )
      )}
    </>
  );
}
export function Supervisor({ state, id }: { state: HostState; id?: string | undefined }) {
  const inbox = useReviewInbox(state);
  const { data, error, refresh } = inbox;
  if (!canReadUnderstanding()) return <p className="empty">Supervisor reports are private to the workspace owner.</p>;
  return (
    <section className="supervisor-page">
      <header className="sv-head">
        <SupervisorGlyph />
        <h1>Supervisor</h1>
        <ReviewStatus state={state} active={data?.active} />
        <div className="sv-actions">
          {state.supervisorSettings && <ReviewSettings settings={state.supervisorSettings} state={state} />}
          <NewReview state={state} refresh={refresh} />
        </div>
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
        <ReviewDesk state={state} id={id} data={data} inbox={inbox} />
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
