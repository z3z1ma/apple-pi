import { useEffect, useState } from "react";
import { type MessageWork, messageWork } from "./api.ts";
import { dollars } from "./facts.ts";
import { go, paths } from "./route.ts";
import { When } from "./shell.tsx";
import { RefChip } from "./words.tsx";
import "./message-work.css";

type Visit = MessageWork["visits"][number];
type Run = NonNullable<Visit["run"]>;

function connection(visit: Visit) {
  if (visit.repeated !== undefined) return `Same run as step ${visit.repeated + 1}`;
  if (!visit.run) {
    if (visit.message && !visit.entry) return "Not delivered yet";
    return visit.entry ? "Delivered · no matching run" : "No recorded run";
  }
  if (!visit.message) return "First recorded run";
  if (!visit.run.wake) return "Delivered during run";
  return visit.run.wakes > 1 ? `One of ${visit.run.wakes} wake messages` : "Wake message";
}

function runLabel(run: Run) {
  if (run.outcome === "suspended" && run.authored) return "replied";
  return run.outcome ?? (run.ended ? "ended" : "running");
}

function RunFacts({ run }: { run: Run }) {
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
        {run.accounted ? (
          <span>
            {run.commands} {run.commands === 1 ? "command" : "commands"} · {dollars(run.cost)}
            {run.unknown > 0 && " + unknown cost"}
          </span>
        ) : (
          <span>Usage unavailable</span>
        )}
      </div>
      {run.result && (
        <button className="work-return" onClick={() => go(`${paths.catchUp}?result=${run.id}`)}>
          <span className="link">{run.authored ? "Read reply" : "Inspect result"} →</span>
          {run.excerpt && <span>{run.excerpt}</span>}
        </button>
      )}
    </>
  );
}
function WorkStep({ visit, index }: { visit: Visit; index: number }) {
  const { via, entry, run } = visit;
  return (
    <li>
      <div className="fact-line">
        <span>{index + 1}.</span>
        {via && (
          <button
            className="link"
            title="Open the receipt"
            onClick={() => go(paths.trajectory(via.agent.id, via.receipt))}
          >
            {via.agent.name} · {via.operation} receipt →
          </button>
        )}
        <button className="link" onClick={() => go(paths.trajectory(visit.id, entry ?? undefined))}>
          <b>{visit.name}</b>
        </button>
        <span>{connection(visit)}</span>
      </div>
      {run && <RunFacts run={run} />}
      {visit.created.map((task) => (
        <div key={task.receipt} className="fact-line">
          <button className="link" onClick={() => go(paths.trajectory(visit.id, task.receipt))}>
            Created
          </button>
          <button className="link" onClick={() => go(paths.task(task.id))}>
            Task {task.id} · {task.title}
          </button>
        </div>
      ))}
    </li>
  );
}

// A historical name can now belong to someone else. Resolve stored identities only, and
// never turn a truncated path, remote reference or arbitrary scheme into a destination.
function Endpoint({ value, agent }: { value: string; agent: string | null }) {
  if (/^(task|message|observation):[1-9]\d{0,14}$/.test(value)) return <RefChip value={value} />;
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
    <div>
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

function WorkSnapshot({ data }: { data: MessageWork }) {
  const { root, visits, links } = data;
  return (
    <>
      <div className="fact-line">
        <b>{root.author ?? "human"}</b>
        <When at={root.at} />
        <RefChip value={`message:${root.id}`} />
        {root.task && <RefChip value={`task:${root.task}`} />}
      </div>
      {root.body && <p className="work-ask">{root.body}</p>}
      {root.answer && (
        <p className="fact-line">
          Answered by <RefChip value={`message:${root.answer}`} />
        </p>
      )}
      <WorkSummary visits={visits} />
      <ol>
        {visits.map((visit, index) => (
          <WorkStep key={index} visit={visit} index={index} />
        ))}
      </ol>
      {links.length > 0 && (
        <section>
          <h3 className="label">Recorded links · not verified causes</h3>
          {links.map((link) => (
            <p key={link.id}>
              <span className="fact-line">
                {link.author} · link {link.id}
              </span>{" "}
              <Endpoint value={link.from_ref} agent={link.from_agent} /> <b>{link.relation}</b>{" "}
              <Endpoint value={link.to_ref} agent={link.to_agent} />
            </p>
          ))}
        </section>
      )}
      {data.limited && (
        <p className="fact-line">Partial trail: some receipts were too large or a display limit was reached.</p>
      )}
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
    <div className="panel-b message-work">
      <div className="fact-line">
        <span>Snapshot · this host</span>
        <button className="link" disabled={loading} onClick={() => setRevision((n) => n + 1)}>
          {loading ? "Reading…" : "Refresh"}
        </button>
      </div>
      {error && <p role="alert">Could not load the trail.{data && " Showing the previous snapshot."}</p>}
      {data && <WorkSnapshot data={data} />}
    </div>
  );
}
