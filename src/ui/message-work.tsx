import { useEffect, useRef, useState } from "react";
import { type MessageWork, messageWork } from "./api.ts";
import { dollars } from "./facts.ts";
import { summary } from "./reply-summary.ts";
import { inspectable } from "./ref-chip.tsx";
import { go, referencePath, paths } from "./route.ts";
import { fullTime, When } from "./time.tsx";
import { RefChip } from "./words.tsx";
import "./message-work.css";

type Visit = MessageWork["visits"][number];
type Run = NonNullable<Visit["run"]>;

function connection(visit: Visit) {
  if (visit.repeated !== undefined) return `Same run as step ${visit.repeated + 1}`;
  if (!visit.run) {
    if (visit.message && !visit.entry) return "No delivery entry";
    return visit.entry ? "Delivered · no matching run" : "No recorded run";
  }
  if (!visit.message) return "First recorded run";
  if (!visit.run.wake) return "Delivered during run · not a wake";
  return visit.run.wakes > 1 ? `One of ${visit.run.wakes} wake messages` : "Wake message";
}

function runLabel(run: Run) {
  if (run.outcome === "suspended" && run.authored) return "replied";
  return run.outcome ?? (run.ended ? "ended" : "running");
}

function RunDetails({ visit, run }: { visit: Visit; run: Run }) {
  const { created } = visit;
  return (
    <details className="work-facts">
      <summary>
        Run details
        {created.length > 0 && ` · ${created.length} ${created.length === 1 ? "task" : "tasks"} created`}
      </summary>
      <div className="fact-line">
        {run.ended && <time dateTime={run.ended}>Ended {fullTime(run.ended)}</time>}
        {run.accounted ? (
          <span>
            {run.commands} {run.commands === 1 ? "command" : "commands"} · {dollars(run.cost)}
            {run.unknown > 0 && " + unknown cost"}
          </span>
        ) : (
          <span>Usage unavailable</span>
        )}
      </div>
      {created.map((task) => (
        <div key={task.receipt} className="fact-line">
          <button className="link" onClick={() => go(paths.trajectory(visit.id, task.receipt))}>
            Task creation receipt ↗
          </button>
          <button className="link" onClick={() => go(paths.task(task.id))}>
            Task {task.id} · {task.title}
          </button>
        </div>
      ))}
    </details>
  );
}

function RunFacts({ run, visit }: { run: Run; visit: Visit }) {
  const preview = run.excerpt && summary(run.excerpt);
  return (
    <>
      <div className="fact-line">
        <span>
          Run {run.id} · {runLabel(run)}
        </span>
        {run.task && (
          <button className="link" onClick={() => go(paths.task(run.task!))}>
            Task {run.task}
          </button>
        )}
      </div>
      {run.result && (
        <button className="work-return" onClick={() => go(`${paths.catchUp}?result=${run.result}`)}>
          <span className="link">{run.authored ? "Read reply" : "Inspect result"} →</span>
          {preview && <span className="work-excerpt">{preview}</span>}
        </button>
      )}
      <RunDetails visit={visit} run={run} />
    </>
  );
}

type Step = { visit: Visit; index: number };
function WorkStep({ visit, index, jump }: Step & { jump: (index: number) => void }) {
  const { via, entry, run, repeated } = visit;
  return (
    <li className="work-step" value={index + 1} tabIndex={-1}>
      <span className="work-step-number">{String(index + 1).padStart(2, "0")}</span>
      <div className="work-arrival">
        <button
          className="link"
          title={entry ? "Open delivery" : "Open transcript"}
          onClick={() => go(paths.trajectory(visit.id, entry ?? undefined))}
        >
          <b>{visit.name}</b>
          {visit.seq !== null && ` #${visit.seq}`}
        </button>
        {repeated !== undefined ? (
          <button className="link" onClick={() => jump(repeated)}>
            {connection(visit)} ↑
          </button>
        ) : (
          <span>{connection(visit)}</span>
        )}
      </div>
      {via && (
        <div className="fact-line">
          <button className="link" onClick={() => go(paths.trajectory(via.agent.id, via.receipt))}>
            {via.agent.name} · {via.operation} receipt ↗
          </button>
          {visit.message && <span>Message #{visit.message}</span>}
        </div>
      )}
      {run && <RunFacts run={run} visit={visit} />}
    </li>
  );
}

// A historical name can now belong to someone else. Resolve stored identities only, and
// never turn a truncated path, remote reference or arbitrary scheme into a destination.
function Endpoint({ value, agent }: { value: string; agent: string | null }) {
  if (inspectable(value) || referencePath(value) || /^message:[1-9]\d{0,14}$/.test(value))
    return <RefChip value={value} />;
  if (!agent) return <>{value}</>;
  const entry = /^entry:[^/]+\/([a-zA-Z0-9_-]+)$/.exec(value)?.[1];
  if (!entry && !/^trajectory:[^@#…]+$/.test(value)) return <>{value}</>;
  return (
    <button className="link" onClick={() => go(paths.trajectory(agent, entry))}>
      {value}
    </button>
  );
}

function WorkSummary({ visits }: { visits: Visit[] }) {
  const runs = visits.flatMap((visit) => (visit.run ? [visit.run] : []));
  if (!runs.length)
    return (
      <p className="fact-line">
        {visits.length ? "No matching runs recorded yet." : "No agent deliveries recorded on this host."}
      </p>
    );
  const agents = new Set(visits.map((visit) => visit.id)).size;
  const commands = runs.reduce((sum, run) => sum + run.commands, 0);
  const known = runs.every((run) => run.accounted && !run.unknown);
  const cost = runs.reduce((sum, run) => sum + run.cost, 0);
  return (
    <div className="work-summary">
      <p>
        <b>
          {agents} {agents === 1 ? "agent" : "agents"} · {runs.length} {runs.length === 1 ? "run" : "runs"}
        </b>
        {known && (
          <>
            {" "}
            · {commands} {commands === 1 ? "command" : "commands"} · {dollars(cost)}
          </>
        )}
      </p>
      <p className="fact-line">Whole runs shown here, including any other requests. Not a bill for this message.</p>
    </div>
  );
}

function WorkLinks({ links }: { links: MessageWork["links"] }) {
  return (
    <details className="work-links">
      <summary>Recorded links ({links.length}) · not verified causes</summary>
      {links.map((link) => (
        <p key={link.id}>
          <span className="fact-line">
            {link.author} · link {link.id}
          </span>
          <Endpoint value={link.from_ref} agent={link.from_agent} /> <b>{link.relation}</b>{" "}
          <Endpoint value={link.to_ref} agent={link.to_agent} />
        </p>
      ))}
    </details>
  );
}

// Keep the snapshot's step numbers even when viewing only runs with a recorded result.
// Repeated visits have no run of their own and point to the original unfiltered index.
function WorkTrail({ visits }: { visits: Visit[] }) {
  const [resultsOnly, setResultsOnly] = useState(false);
  const trail = useRef<HTMLDivElement>(null);
  const steps = visits.map((visit, index) => ({ visit, index }));
  const results = steps.filter(({ visit }) => visit.run?.result);
  const filtered = resultsOnly && results.length > 0;
  const shown = filtered ? results : steps;
  function jump(index: number) {
    const target =
      index < 0
        ? trail.current?.closest(".message-work")?.querySelector<HTMLElement>(".work-snapshot")
        : trail.current?.querySelector<HTMLLIElement>(`li[value="${index + 1}"]`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }
  function filter(value: boolean) {
    setResultsOnly(value);
    const list = trail.current;
    if (list && list.getBoundingClientRect().top < list.parentElement!.getBoundingClientRect().top) {
      list.scrollIntoView({ block: "start" });
    }
  }
  return (
    <div className="work-trail" data-results={filtered} ref={trail}>
      <div className="work-nav">
        <button aria-pressed={!filtered} onClick={() => filter(false)}>
          All steps <span>{steps.length}</span>
        </button>
        <button aria-pressed={filtered} disabled={!results.length} onClick={() => filter(true)}>
          Results <span>{results.length}</span>
        </button>
        {shown.length > 1 && (
          <select value="" aria-label="Jump to step" onChange={(event) => jump(Number(event.target.value))}>
            <option disabled value="">
              Jump to…
            </option>
            <option value={-1}>Original message</option>
            {shown.map(({ visit, index }) => (
              <option key={index} value={index}>
                {index + 1} · {visit.name} · {visit.run ? `Run ${visit.run.id}` : connection(visit)}
              </option>
            ))}
          </select>
        )}
      </div>
      <ol aria-label={filtered ? "Steps with results" : "Delivery steps"}>
        {shown.map(({ visit, index }) => (
          <WorkStep
            key={`${visit.id}:${visit.message}:${visit.via?.receipt}:${visit.run?.id}`}
            visit={visit}
            index={index}
            jump={jump}
          />
        ))}
      </ol>
    </div>
  );
}

function WorkSnapshot({ data }: { data: MessageWork }) {
  const { root, visits, links } = data;
  // src/message-work.ts bounds the SQLite substring in characters, independently of data.limited.
  const excerpt = Array.from(root.body).length >= 360;
  return (
    <>
      <div className="fact-line">
        <b>{root.author ?? "human"}</b>
        <When at={root.at} />
        <span className="work-original">
          {excerpt && "Full message"}
          <RefChip value={`message:${root.id}`} />
        </span>
        {root.task && <RefChip value={`task:${root.task}`} />}
      </div>
      {root.body && (
        <p className="work-ask">
          {excerpt && <span className="work-preview">Excerpt · </span>}
          {root.body}
        </p>
      )}
      {root.answer && (
        <p className="fact-line">
          Answered by <RefChip value={`message:${root.answer}`} />
        </p>
      )}
      {data.limited && (
        <div className="work-limited">
          <p>
            <strong>Partial trail.</strong> Refresh can’t go beyond 24 steps or 256 tool receipts.
          </p>
          <p>Receipts over 64 KiB are skipped. Up to 12 recorded links are shown.</p>
        </div>
      )}
      {links.length > 0 && <WorkLinks links={links} />}
      <WorkSummary visits={visits} />
      {visits.length > 0 && <WorkTrail visits={visits} />}
    </>
  );
}

export function WorkPanel({ id }: { id: number }) {
  const [data, setData] = useState<MessageWork>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError(false);
    messageWork(id, signal)
      .then(
        (value) => {
          if (!signal.aborted) setData(value);
        },
        () => {
          if (!signal.aborted) setError(true);
        },
      )
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, revision]);
  return (
    <div className="panel-b message-work" aria-busy={loading}>
      <div className="fact-line work-snapshot" tabIndex={-1}>
        <span>Snapshot · this host</span>
        <button className="btn small" disabled={loading} onClick={() => setRevision((n) => n + 1)}>
          {loading ? "Reading…" : "Refresh"}
        </button>
      </div>
      {error && <p role="alert">Could not load the trail.{data && " Showing the previous snapshot."}</p>}
      {data && <WorkSnapshot data={data} />}
    </div>
  );
}
