import type { DirectionBody, DirectionEdition, DirectionRead } from "../core/tool-results.d.ts";
import { parseDirectionRef } from "../core/direction-path.ts";
import { RefChip } from "./words.tsx";
import { ChangedInputs } from "./direction-review.tsx";
import { standing, subject } from "./direction-labels.ts";
import { fullTime } from "./time.tsx";
import { openSplit, paths } from "./route.ts";

const fields = {
  title: "Title",
  priority: "Priority",
  statement: "Statement",
  example: "What this rules out",
  parent: "Parent goal",
  test: "Cheapest test",
  threshold: "Decision threshold",
  metric: "Measure",
  baseline: "Baseline",
  target: "Target",
  milestone: "Milestone",
  method: "Method",
  guardrail: "Guardrail",
  result: "Result",
  guardrailResult: "Guardrail result",
  verdict: "Verdict",
  next: "Next step",
} satisfies Record<Exclude<keyof DirectionBody, "kind" | "reasons">, string>;
type Field = keyof typeof fields;
function previous({ edition: e, history }: DirectionRead) {
  const lane = parseDirectionRef(e.ref)!.lane;
  if (e.base) return history.find((x) => x.ref === e.base);
  return history.find((x) => x.revision < e.revision && parseDirectionRef(x.ref)?.lane === lane);
}
function Prior({ reading }: { reading: DirectionRead }) {
  const old = previous(reading);
  if (!old) return null;
  const { edition: e } = reading;
  const changed = (Object.keys(fields) as Field[]).filter((key) => e[key] !== old[key]);
  const reasons = JSON.stringify(e.reasons) !== JSON.stringify(old.reasons);
  const count = changed.length + Number(reasons);
  return (
    <details className="dir-compare">
      <summary>
        {count === 0 ? "Same content as" : `${count} ${count === 1 ? "change" : "changes"} from`} r{old.revision}
      </summary>
      <button className="link" onClick={() => openSplit(paths.direction(old.ref))}>
        Open r{old.revision} in split
      </button>
      {changed.map((key) => (
        <div key={key}>
          <h3>{fields[key]}</h3>
          <p className="dir-before">
            <span>Before</span> {old[key] ?? "Not set"}
          </p>
          <p>
            <span>Here</span> {e[key] ?? "Removed"}
          </p>
        </div>
      ))}
      {reasons && (
        <div>
          <h3>Previous reasons and evidence</h3>
          <Reasons edition={old} />
        </div>
      )}
    </details>
  );
}
function Details({ e, keys }: { e: DirectionEdition; keys: Field[] }) {
  return (
    <dl className="dir-fields">
      {keys.map(
        (key) =>
          e[key] !== undefined && (
            <div key={key}>
              <dt>{fields[key]}</dt>
              <dd dir="auto">{e[key]}</dd>
            </div>
          ),
      )}
    </dl>
  );
}
function Criteria({ e }: { e: DirectionEdition }) {
  if (e.kind === "principle")
    return (
      <section>
        <h2>What this rules out</h2>
        <p className="prose" dir="auto">
          {e.example}
        </p>
      </section>
    );
  return (
    <section>
      <h2>{e.kind === "goal" ? "How to recognize success" : "Test plan"}</h2>
      {e.parent && (
        <p>
          Parent goal <RefChip value={e.parent} />
        </p>
      )}
      <Details e={e} keys={["test", "threshold", "metric", "baseline", "target", "milestone", "method", "guardrail"]} />
      {e.result && (
        <>
          <h2>Findings</h2>
          <p className="dir-muted">
            {e.plan ? (
              <>
                Matches earlier plan <RefChip value={e.plan} />
              </>
            ) : (
              "No matching plan recorded before this result."
            )}
          </p>
        </>
      )}
      <Details e={e} keys={["result", "guardrailResult", "verdict", "next"]} />
    </section>
  );
}
function Reasons({ edition: e }: { edition: DirectionEdition }) {
  const changed = new Set(e.changes.map((change) => change.input));
  return (
    <ol className="dir-reasons">
      {e.reasons.map((reason, i) => (
        <li key={i}>
          <p className="prose" dir="auto">
            {reason.why}
          </p>
          <p className="prose dir-trigger">
            <strong>Revisit when · </strong>
            <bdi>{reason.revisit}</bdi>
          </p>
          {!!reason.refs?.length && (
            <div className="dir-controls">
              {reason.refs.map((ref, n) =>
                changed.has(ref) ? (
                  <span className="dir-evidence" key={n}>
                    <RefChip value={ref} />
                    <span className="dir-changed">Evidence changed</span>
                  </span>
                ) : (
                  <RefChip key={n} value={ref} />
                ),
              )}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
function RecordOfChange({ e }: { e: DirectionEdition }) {
  const lane = parseDirectionRef(e.ref)!.lane;
  return (
    <>
      {e.change && (
        <div className="dir-decision">
          <h3>{lane === "live" ? "Decision" : "Why this revision"}</h3>
          <p dir="auto">{e.change}</p>
        </div>
      )}
      {e.review && (
        <div className="dir-decision">
          <h3>
            {standing(e)} by <bdi>{e.review.by}</bdi> · {fullTime(e.review.at)}
          </h3>
          <p dir="auto">{e.review.reason}</p>
        </div>
      )}
      {e.proposal && (
        <p className="dir-source">
          From proposal <RefChip value={e.proposal} />
        </p>
      )}
    </>
  );
}
export function Article({ reading, children }: { reading: DirectionRead; children: React.ReactNode }) {
  const { edition: e } = reading;
  return (
    <article className="dir-article">
      <div className="dir-eyebrow">
        {subject(e)}
        {e.priority != null && ` · Priority ${e.priority}`} · {standing(e)} · r{e.revision}
      </div>
      <h1 dir="auto">{e.title}</h1>
      <p className="dir-statement" dir="auto">
        {e.statement}
      </p>
      <div className="dir-scope">
        <bdi>{e.scope === "workspace" ? "Workspace" : e.scope}</bdi> · <bdi>{e.author}</bdi> · {fullTime(e.created_at)}
      </div>
      {children}
      {!!e.changes.length && (
        <section className="dir-drift">
          <h2>Changed inputs</h2>
          <ChangedInputs edition={e} />
        </section>
      )}
      <RecordOfChange e={e} />
      <Prior reading={reading} />
      <Criteria e={e} />
      <section>
        <h2>Reasons to keep or reconsider</h2>
        <Reasons edition={e} />
      </section>
    </article>
  );
}
