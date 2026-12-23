import { useEffect, useEffectEvent, useRef, useState } from "react";
import { turn, type Turn } from "./api.ts";
import { dollars, elapsed, tokens, useNow } from "./facts.ts";
import type { Need } from "./attention.ts";
import type { Agent } from "./nucleus/model.ts";
import { go, paths } from "./route.ts";
import { fullTime, When } from "./time.tsx";
import { RefChip } from "./words.tsx";
import type { SentTurn } from "./reading-composer.ts";
import { TurnInput } from "./turn-input.tsx";
import "./turn-page.css";

// State changes, not the display clock, trigger reads. No timer while the tab is closed.
function useTurn({ t }: Agent) {
  const [data, set] = useState<Turn | null>();
  const [error, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    turn(t.id, signal).then(
      (result) => {
        if (signal.aborted) return;
        set(result);
        fail(false);
      },
      () => {
        if (!signal.aborted) fail(true);
      },
    );
    return () => controller.abort();
  }, [t.id, t.last_seq, t.state, t.pending, t.last_completion?.runId, attempt]);
  return {
    data,
    error,
    retry: () => {
      fail(false);
      retry((n) => n + 1);
    },
  };
}
function Meters({ data: d }: { data: Turn }) {
  const now = useNow();
  const end = d.endedAt ? Date.parse(d.endedAt) : now;
  return (
    <dl className="turn-meters">
      <div title={fullTime(d.startedAt)}>
        <dt>Elapsed</dt>
        <dd>{elapsed(d.startedAt, end)}</dd>
      </div>
      <div>
        <dt>Steps</dt>
        <dd>{d.steps}</dd>
      </div>
      <div>
        <dt>Tool calls</dt>
        <dd>{d.tools}</dd>
      </div>
      <div title={`${d.input} input · ${d.cacheRead} cache read · ${d.cacheWrite} cache write`}>
        <dt>Input</dt>
        <dd>{tokens(d.input)}</dd>
      </div>
      <div title={`${d.output} output tokens`}>
        <dt>Output</dt>
        <dd>{tokens(d.output)}</dd>
      </div>
      <div>
        <dt>Cost</dt>
        <dd>{dollars(d.cost)}</dd>
      </div>
    </dl>
  );
}
function Score({ data: d }: { data: Turn }) {
  const [seq, select] = useState<number>();
  const rows = d.timeline;
  const peak = Math.max(0, ...rows.map((r) => r.output));
  const row = rows.find((r) => r.seq === seq) ?? rows.at(-1);
  if (!row) return <p>Waiting for the first step…</p>;
  const index = rows.indexOf(row);
  const label = `Step ${d.steps - rows.length + index + 1} · ${row.tools.join(", ") || "No tool calls"} · ${row.output} tokens · ${dollars(row.cost)}`;
  return (
    <section className="turn-output">
      <header>
        <h3>Output per step</h3>
        <span>
          {rows.length < d.steps ? `Last ${rows.length} steps · ` : ""}Peak {tokens(peak)} tokens
        </span>
      </header>
      <div
        className="turn-track"
        onPointerLeave={() => select(undefined)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          select(rows[Math.floor(((e.clientX - box.left) / box.width) * rows.length)]?.seq);
        }}
      >
        {rows.map((r) => (
          <div key={r.seq} data-selected={r === row}>
            <i style={{ height: `${(r.output / (peak || 1)) * 100}%` }} />
          </div>
        ))}
        <input
          type="range"
          aria-label="Inspect step"
          min={0}
          max={rows.length - 1}
          value={index}
          aria-valuetext={label}
          onChange={(e) => select(rows[Number(e.target.value)]?.seq)}
          onBlur={() => select(undefined)}
        />
      </div>
      <div className="turn-score-caption">
        <span title={label}>{label}</span>
        <When at={row.at} />
      </div>
    </section>
  );
}
function Actions({ data: d, agent }: { data: Turn; agent: Agent }) {
  return (
    <section>
      <header>
        <h3>Recent tools</h3>
      </header>
      {!d.actions.length && <p>No results yet.</p>}
      {d.actions
        .slice()
        .reverse()
        .map((a) => (
          <button
            className="turn-row"
            key={a.seq}
            title={`Open ${a.name} result in conversation`}
            onClick={() => go(paths.trajectory(agent.id, a.entry))}
          >
            <span className="turn-result" data-error={a.error}>
              {a.error ? "Error" : "✓"}
            </span>
            <code>{a.name}</code>
            {a.hint && (
              <span className="turn-hint" title={a.hint}>
                {a.hint}
              </span>
            )}
            <When at={a.at} />
          </button>
        ))}
    </section>
  );
}
function Traffic({ data: d }: { data: Turn }) {
  const peak = Math.max(1, ...d.peers.map((p) => p.received + p.sent));
  return (
    <section>
      <header>
        <h3 title="Local deliveries by recipient, excluding pending arrivals">Traffic</h3>
        <span className="turn-in">{d.received} in</span>
        <span className="turn-out">{d.sent} out</span>
      </header>
      {!d.peers.length && <p>No exchanges this turn.</p>}
      {d.peers.map((p) => (
        <div className="turn-row" key={p.name}>
          <strong title={p.name}>{p.name}</strong>
          <div className="turn-bars" aria-hidden="true">
            <i className="turn-in" style={{ width: `${(100 * p.received) / peak}%` }} />
            <i className="turn-out" style={{ width: `${(100 * p.sent) / peak}%` }} />
          </div>
          <span className="turn-in" aria-label={`${p.received} received`}>
            {p.received}
          </span>
          <span className="turn-out" aria-label={`${p.sent} sent`}>
            {p.sent}
          </span>
        </div>
      ))}
    </section>
  );
}
function Inbox({ data: d }: { data: Turn }) {
  const incoming = d.messages.filter((m) => m.direction === "in").reverse();
  return (
    <section>
      <header>
        <h3>Inbox</h3>
        <span>{d.pending} pending</span>
      </header>
      {!incoming.length && <p>No recent incoming messages.</p>}
      {incoming.map((m) => (
        <div className="turn-row" key={m.id}>
          <strong title={m.peer}>{m.peer}</strong>
          {m.pending && <span className="turn-in">Queued</span>}
          {m.request && <span>Ask</span>}
          <RefChip value={`message:${m.id}`} />
          <When at={m.at} />
        </div>
      ))}
    </section>
  );
}
function status(agent: Agent, data?: Turn | null) {
  if (agent.t.state === "running" || !data) return agent.activity;
  if (data.settled) return { replied: "Replied", waiting: "Waiting", yielded: "Yielded" }[data.settled];
  if (!data.outcome || data.outcome === "suspended") return agent.activity;
  return data.outcome[0]!.toUpperCase() + data.outcome.slice(1);
}
function Heading({ agent, data }: { agent: Agent; data: Turn | null | undefined }) {
  const active = agent.t.state === "running";
  return (
    <>
      <div className="nu-byline">
        <span className="nu-subject">
          {agent.name} / {active ? "Current turn" : "Last turn"}
        </span>
        {data && <span>Latest run · #{data.runId}</span>}
      </div>
      <div className="turn-heading">
        <h2>{agent.task?.title || agent.name}</h2>
        <span>
          <i className="nu-dot" data-status={agent.status} />
          {status(agent, data)}
        </span>
      </div>
    </>
  );
}
export function TurnPage({
  agent,
  need,
  read,
  follow,
}: {
  follow: SentTurn | undefined;
  agent: Agent;
  need?: Need | undefined;
  read: () => void;
}) {
  const { data, error, retry } = useTurn(agent);
  // Only follow a new result while this tab is mounted. The reply can arrive
  // before settlement, or a short run can fit between two roster updates.
  const { state, last_text_id: entry } = agent.t;
  const previous = useRef(follow ? follow.before : entry);
  const latest = useEffectEvent(read);
  useEffect(() => {
    if (state === "running") return;
    const changed = entry !== previous.current;
    previous.current = entry;
    if (changed && entry) latest();
  }, [state, entry]);

  return (
    <article className="nu-article">
      <div className="nu-pages turn-page" tabIndex={0}>
        <Heading agent={agent} data={data} />
        {error ? (
          <div className="deck-notice" role="status">
            <span>Turn unavailable. Check the connection and host version.</span>
            <button className="deck-action" onClick={retry}>
              <svg
                width="15"
                height="15"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d="M2 2v5h5M2 7a6 6 0 1 1 1 4" />
              </svg>{" "}
              Retry
            </button>
          </div>
        ) : data ? (
          <>
            <TurnInput key={data.runId} data={data} preview />
            <Meters data={data} />
            <Score data={data} key={data.runId} />
            <div className="turn-columns">
              <Actions data={data} agent={agent} />
              <Traffic data={data} />
              <Inbox data={data} />
            </div>
          </>
        ) : (
          <p role="status">{data === null ? "No turns yet." : "Loading turn…"}</p>
        )}
      </div>
      <footer>
        {need && (
          <button className="nu-needs" onClick={need.act}>
            Needs you
          </button>
        )}
        {agent.t.last_text && <button onClick={read}>Read latest reply</button>}
        <button className="deck-open" aria-label="Open conversation" onClick={() => go(paths.trajectory(agent.id))}>
          Open conversation ↗
        </button>
      </footer>
    </article>
  );
}
