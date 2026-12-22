// One read-only brief for the selected result. Do not start simulations, mount
// an answer form or initialize drafts just because someone is browsing history.
import { DecisionMatch } from "./decision-evidence.tsx";
import { useContext } from "react";
import type { DecisionDetail, DecisionHistoryRow, HostState } from "./api.ts";
import { CollapsedReceipt, DecisionStatus, requiresDecision } from "./decision-card.tsx";
import { useDecisionRecord } from "./decision-record.ts";
import { Mark, HumanMark } from "./marks.tsx";
import { RefChip, Workspace } from "./instruments.tsx";
import { fullTime, When } from "./time.tsx";
import { paths, workspaceHref } from "./route.ts";
import { displayElicitationValue } from "./elicitation-value.ts";
import type { Elicitation, ElicitationField } from "../core/elicitation.ts";
import "./decision-preview.css";

type State = HostState | undefined;
const date = new Intl.DateTimeFormat([], {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
function Stamp({ at }: { at: string }) {
  return (
    <time dateTime={at} title={fullTime(at)}>
      {date.format(new Date(at))}
    </time>
  );
}
function Origin({ row, state }: { row: DecisionHistoryRow; state: State }) {
  const { open } = useContext(Workspace);
  const { requester, requesterId, task } = row;
  return (
    <div className="brief-origin">
      {requester && requesterId && (
        <button onClick={() => open(`agent:${requesterId}`)}>
          <Mark state={state} name={requester} id={requesterId} size="sm" />
          <bdi>{requester}</bdi>
        </button>
      )}
      <Stamp at={row.createdAt} />
      {task !== null && (
        <button onClick={() => open(`task:${task}`)}>
          Task {task} · {state?.tasks.find((t) => t.id === task)?.title ?? "Open task"}
        </button>
      )}
    </div>
  );
}
function Prompt({ field }: { field: ElicitationField }) {
  const options = "options" in field ? field.options : [];
  return (
    <div className="brief-prompt">
      <strong>{field.label}</strong>
      {options.length > 0 && (
        <ol>
          {options.slice(0, 4).map((opt, i) => (
            <li key={i}>
              <span>{opt.label}</span>
              {opt.description && <p>{opt.description}</p>}
            </li>
          ))}
        </ol>
      )}
      {options.length > 4 && <p>+ {options.length - 4} more options</p>}
      {field.recommended !== undefined && (
        <p>
          <b>Requester suggests</b> {displayElicitationValue(field, field.recommended)}
        </p>
      )}
    </div>
  );
}
function Prompts({ record }: { record: Elicitation }) {
  const fields = record.spec.fields;
  if (fields.length === 1 && fields[0]!.kind === "text" && fields[0]!.recommended === undefined) return null;
  return (
    <section className="brief-prompts">
      {fields.slice(0, 3).map((field) => (
        <Prompt key={field.id} field={field} />
      ))}
      {fields.length > 3 && <p>+ {fields.length - 3} more questions</p>}
    </section>
  );
}
function Contributions({ record, state }: { record: Elicitation; state: State }) {
  const items = record.room?.contributions.filter((c) => c.revision === (record.revision ?? 1));
  if (!items?.length) return null;
  return (
    <section className="brief-reports">
      <h3>
        Latest input <span>· {items.length} this revision</span>
      </h3>
      {items
        .slice(-2)
        .reverse()
        .map(({ id, author, createdAt, body }) => (
          <div key={id}>
            <div className="brief-signer">
              {author.kind === "agent" ? (
                <Mark state={state} id={author.id} name={author.name} size="xs" />
              ) : (
                <HumanMark size="sm" />
              )}
              <bdi>{author.name}</bdi>
              <When at={createdAt} />
            </div>
            <p>{body}</p>
          </div>
        ))}
    </section>
  );
}
function Outcome({ detail }: { detail: DecisionDetail }) {
  const update = detail.updates?.at(-1);
  if (!update) return null;
  return (
    <section className="brief-reports">
      <h3>
        Latest update <span>· {update.kind}</span>
      </h3>
      <div>
        <div className="brief-signer">
          <bdi>{update.author}</bdi>
          <Stamp at={update.createdAt} />
        </div>
        <p>{update.body}</p>
        {update.successor && <RefChip value={update.successor.replace(/^elicitation:/, "decision:")} />}
      </div>
    </section>
  );
}
function Evidence({ refs }: { refs: string[] }) {
  if (!refs.length) return null;
  return (
    <div className="refs">
      <span>Evidence</span>
      {refs.slice(0, 5).map((ref, i) => (
        <RefChip key={i} value={ref} />
      ))}
      {refs.length > 5 && <span>+ {refs.length - 5} more</span>}
    </div>
  );
}
function source(detail: DecisionDetail) {
  const spec = detail.type === "elicitation" ? detail.record.spec : detail.record.elicitation;
  const text = spec?.description ?? (detail.type === "consultation" ? detail.record.description : "") ?? "";
  return { spec, text };
}
function contextText(detail: DecisionDetail) {
  const { spec, text } = source(detail);
  const prose = text.split(/^\s*(?:`{3,}|~{3,})/m, 1)[0]!.trim();
  return {
    refs: spec?.refs ?? [],
    prose,
    extra: text.trim() !== prose || !!spec?.presentations?.length || !!spec?.visual,
  };
}
function Context({ detail }: { detail: DecisionDetail }) {
  const { refs, prose, extra } = contextText(detail);
  if (!prose && !extra && !refs.length) return null;
  return (
    <section className="brief-context">
      {detail.record.resolvedAt && <h3>Original request</h3>}
      {prose && <p className="brief-prose">{prose}</p>}
      {extra && <span className="brief-extra">Additional content in the full record</span>}
      <Evidence refs={refs} />
    </section>
  );
}
function Reading({ detail, state }: { detail: DecisionDetail; state: State }) {
  const { resolvedBy, resolvedAt } = detail.record;
  return (
    <>
      <CollapsedReceipt detail={detail} />
      {resolvedAt && (
        <div className="brief-resolution">
          {resolvedBy && (
            <>
              <HumanMark size="sm" />
              <bdi title={`person:${resolvedBy.id}`}>{resolvedBy.name}</bdi>
            </>
          )}
          <Stamp at={resolvedAt} />
        </div>
      )}
      <Outcome detail={detail} />
      <Context detail={detail} />
      {detail.type === "elicitation" && detail.record.status === "pending" && <Prompts record={detail.record} />}
      {detail.type === "elicitation" && <Contributions record={detail.record} state={state} />}
    </>
  );
}
function Notes({ row }: { row: DecisionHistoryRow }) {
  return (
    <div className="brief-notes">
      {row.targetPerson && <span>For {row.targetPerson.name}</span>}
      {(row.revision ?? 1) > 1 && <span>Revision {row.revision}</span>}
      {!!row.contributionCount && (
        <span>
          {row.contributionCount} {row.contributionCount === 1 ? "contribution" : "contributions"}
        </span>
      )}
      {!!row.updateCount && (
        <span>
          {row.updateCount} {row.updateCount === 1 ? "update" : "updates"}
        </span>
      )}
    </div>
  );
}
function openLabel(row: DecisionHistoryRow) {
  if (requiresDecision(row)) return "Review & decide";
  return row.status === "pending" ? "Open discussion" : "Full record";
}
// The server searches beyond the current title. Locate a readable excerpt in
// this one loaded record, never in a raw presentation, draft or serialized form.
function* searchable(detail: DecisionDetail): Generator<[string, string | undefined]> {
  yield ["Request", contextText(detail).prose];
  for (const update of detail.updates ?? []) yield [`${update.author} · ${update.kind}`, update.body];
  if (detail.type !== "elicitation") return;
  yield* answerPassages(detail.record);
  yield* discussionPassages(detail.record);
}
function* answerPassages({ spec, answer, feedback }: Elicitation): Generator<[string, string | undefined]> {
  yield ["Rationale", feedback?.rationale];
  for (const field of spec.fields) {
    if (answer && Object.hasOwn(answer, field.id))
      yield ["Recorded answer", displayElicitationValue(field, answer[field.id]!)];
    yield [field.label, feedback?.fields?.[field.id]];
  }
}
function* discussionPassages({ room, revision }: Elicitation): Generator<[string, string | undefined]> {
  for (const c of room?.contributions ?? []) yield [`${c.author.name} · Revision ${c.revision}`, c.body];
  for (const r of room?.revisions ?? []) {
    const label = `Revision ${r.revision}`;
    yield [label, r.reason];
    if (r.revision === revision) continue;
    yield [label, r.spec.title];
    yield [label, r.spec.description?.split(/^\s*(?:`{3,}|~{3,})/m, 1)[0]];
  }
}
function MatchedPassage({ detail, query }: { detail: DecisionDetail; query: string }) {
  if (!query) return null;
  const needle = query.toLowerCase();
  if (source(detail).spec?.title.toLowerCase().includes(needle)) return null;
  for (const [name, text] of searchable(detail)) {
    if (!text?.toLowerCase().includes(needle)) continue;
    return (
      <section className="brief-hit">
        <b>Match in {name}</b>
        <p>
          <DecisionMatch label={text} query={query} />
        </p>
      </section>
    );
  }
  return null;
}
export function DecisionPreview({
  summary,
  query,
  state,
  visit,
}: {
  summary: DecisionHistoryRow;
  query: string;
  state: State;
  visit: () => void;
}) {
  const { row = summary, detail, error, retry } = useDecisionRecord(summary.type, summary.id, state, summary, true);
  return (
    <article className="decision-preview" data-state={row.status} aria-label="Decision preview" tabIndex={0}>
      <header>
        <DecisionStatus row={row} />
        <span>
          {row.type === "elicitation" ? "Decision" : "Consultation"} № {row.id}
        </span>
        <a
          className="btn primary"
          href={workspaceHref(paths.decision(row.type, row.id))}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            visit();
          }}
        >
          {openLabel(row)} <span aria-hidden="true">→</span>
        </a>
      </header>
      <div className="brief-paper">
        <h2 data-prose={row.title.length > 130 || undefined}>{row.title}</h2>
        <Origin state={state} row={row} />
        <Notes row={row} />
        {error && (
          <p className="decision-error" role="alert">
            {error}{" "}
            <button className="btn" onClick={retry}>
              Retry
            </button>
          </p>
        )}
        {detail && <MatchedPassage query={query} detail={detail} />}
        {detail ? <Reading detail={detail} state={state} /> : !error && <span role="status">Loading record…</span>}
      </div>
    </article>
  );
}
