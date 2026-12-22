import { useEffect, useState } from "react";
import { agentProfile, type AgentProfile, type TrajectoryInfo } from "../api.ts";
import { contextOf, dollars, tokens } from "../facts.ts";

const percent = (n: number) => `${(n * 100).toFixed(1)}%`;

function Trend({ values, cache = false }: { values: (number | null)[]; cache?: boolean }) {
  const peak = cache ? 1 : Math.max(1, ...values.map((v) => v ?? 0));
  if (values.length < 2 || values.every((v) => v === null)) return null;
  return (
    <div className="profile-trend" aria-label={cache ? "Recent input cache shares" : "Recent context sizes"} role="img">
      {values.map((value, i) => (
        <span
          key={i}
          title={value === null ? "Not recorded" : cache ? percent(value) : `${value.toLocaleString()} tokens`}
        >
          {value !== null && <i style={{ height: `${(100 * value) / peak}%` }} />}
        </span>
      ))}
    </div>
  );
}
function Context({ t, data }: { t: TrajectoryInfo; data: AgentProfile }) {
  const size = contextOf(t.inference?.readings ?? "");
  const ratio = size?.window ? size.used / size.window : null;
  const recent = data.context;
  return (
    <section className="profile-context">
      <h3>
        Context window <span>Latest request</span>
      </h3>
      <div className="profile-value">
        <strong>{ratio === null ? "—" : percent(ratio)}</strong>
        {size && (
          <span title={`${size.used} of ${size.window} tokens`}>
            {tokens(size.used)} / {tokens(size.window)} tokens
          </span>
        )}
      </div>
      <div className="profile-meter">
        <i style={{ width: percent(Math.min(1, ratio ?? 0)) }} />
      </div>
      <Trend values={recent} />
      {recent.length > 1 && (
        <small>
          Last {recent.length} requests · peak {tokens(Math.max(...recent.map((n) => n ?? 0)))}
        </small>
      )}
    </section>
  );
}
function Cache({ data: d }: { data: AgentProfile }) {
  const total = d.input + d.cached + d.written;
  const ratio = total && !d.missingTokens ? d.cached / total : null;
  return (
    <section className="profile-cache">
      <h3>
        Cache hits <span>All input tokens</span>
      </h3>
      <div className="profile-value">
        <strong>{ratio === null ? "—" : percent(ratio)}</strong>
        <span title={`${d.cached} read · ${d.written} written · ${d.input} uncached`}>
          {tokens(d.cached)} / {tokens(total)} tokens
        </span>
      </div>
      <div className="profile-meter">
        <i style={{ width: percent(ratio ?? 0) }} />
      </div>
      <Trend values={d.cache} cache />
      {d.cache.length > 1 && <small>Last {d.cache.length} steps · share per step</small>}
    </section>
  );
}
function Totals({ data: d }: { data: AgentProfile }) {
  const rows = [
    ["Runs", d.runs],
    ["Steps", d.steps],
    ["Uncached", tokens(d.input)],
    ["Cache writes", tokens(d.written)],
    ["Output", tokens(d.output)],
    ["Cost", dollars(d.cost)],
  ] as const;
  return (
    <>
      <dl className="profile-totals">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {!!(d.missingTokens || d.missingCost) && <small>Partial totals · some usage was not recorded.</small>}
    </>
  );
}
function Tools({ data: d }: { data: AgentProfile }) {
  if (!d.results) return null;
  return (
    <section className="profile-tools">
      <h3>
        Tool results{" "}
        <span>
          {d.results} total · {d.errors} {d.errors === 1 ? "error" : "errors"}
        </span>
      </h3>
      {d.tools.map((r) => (
        <div key={r.name} title={`${r.errors} errors`}>
          <code>{r.name}</code>
          <span>
            <i style={{ width: percent(r.uses / d.tools[0]!.uses) }} />
          </span>
          <b>{r.uses}</b>
        </div>
      ))}
    </section>
  );
}
function Usage({ t }: { t: TrajectoryInfo }) {
  const [data, set] = useState<AgentProfile>();
  const [error, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    agentProfile(t.id, ctrl.signal).then(
      (result) => {
        if (!ctrl.signal.aborted) {
          set(result);
          fail(false);
        }
      },
      () => {
        if (!ctrl.signal.aborted) fail(true);
      },
    );
    return () => ctrl.abort();
  }, [t.id, t.last_seq, t.inference?.id, t.state, attempt]);
  return (
    <>
      {error ? (
        <div className="deck-notice" role="status">
          Usage unavailable. Check the connection and host version.
          <button className="deck-action" onClick={() => retry((n) => n + 1)}>
            Retry
          </button>
        </div>
      ) : (
        !data && <p role="status">Loading usage…</p>
      )}
      {data && (
        <>
          <Totals data={data} />
          <div className="profile-pair">
            <Context t={t} data={data} />
            <Cache data={data} />
          </div>
          <Tools data={data} />
        </>
      )}
    </>
  );
}

// Fetch the larger lifetime breakdown only while it is on screen. The roster
// already carries both readings needed for the closed summary.
export function Profile({ t }: { t: TrajectoryInfo }) {
  const [open, show] = useState(true);
  const size = contextOf(t.inference?.readings ?? "");
  const share = size?.window ? size.used / size.window : null;
  return (
    <details open={open} className="nu-usage" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        <span>Usage & tools</span>
        {share !== null && (
          <small className="profile-context">
            Context {percent(share)}
            <span className="profile-meter">
              <i style={{ width: percent(Math.min(1, share)) }} />
            </span>
          </small>
        )}
        <strong>{dollars(t.cost)}</strong>
      </summary>
      {open && <Usage key={t.id} t={t} />}
    </details>
  );
}
