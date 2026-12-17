import { useState } from "react";
import type {
  DecisionAuthor,
  DecisionContribution,
  DecisionInvitation,
  DecisionRevision,
} from "../core/decision-room.ts";
import type { Elicitation, ElicitationAnswer, ElicitationField } from "../core/elicitation.ts";
import type { HostState } from "./api.ts";
import { formatFieldValue, sameAnswer } from "./decision-field-model.ts";
import { DecisionStudio } from "./decision-studio.tsx";
import { ExactAnswer } from "./decision-review.tsx";
import { DecisionVisual } from "./decision-visual.tsx";
import { ArchivedField } from "./decision-fields.tsx";
import { VoiceActions } from "./decision-voice-editor.tsx";
import { Mark, HumanMark } from "./marks.tsx";
import { RefChip } from "./ref-chip.tsx";
import { When } from "./time.tsx";
import { personAddress, session } from "./identity.ts";
import "./decision-voices.css";

type Props = {
  record: Elicitation;
  state?: HostState | undefined;
  draft?: ElicitationAnswer | undefined;
  onPropose?: ((answer: ElicitationAnswer, source: string) => void) | undefined;
};
type ThreadProps = Props & { archive?: boolean };
type EntryProps = ThreadProps & { entry: DecisionContribution };

function Author({ author, state }: { author: DecisionAuthor; state: Props["state"] }) {
  return (
    <span className="voice-name" title={`${author.kind}:${author.id}`}>
      {author.kind === "agent" ? (
        <Mark state={state} name={author.name} id={author.id} size="sm" />
      ) : (
        <HumanMark size="sm" />
      )}
      <bdi>{author.name}</bdi>
      <small>
        {author.kind === "agent" ? "Agent" : author.id === "solo" ? "Human" : `Human · person:${author.id}`}
      </small>
    </span>
  );
}
function Evidence({ refs }: { refs: string[] | undefined }) {
  if (!refs?.length) return null;
  return (
    <div className="refs">
      <span className="label">Evidence</span>
      {refs.map((ref, i) => (
        <RefChip key={i} value={ref} />
      ))}
    </div>
  );
}
function Invitations({ items, state }: { items: DecisionInvitation[]; state: Props["state"] }) {
  const me = session()?.person.id;
  const mine = items.filter((i) => i.to.kind === "person" && i.to.id === me);
  if (!items.length) return null;
  return (
    <details className="voice-invites" open={mine.length > 0}>
      <summary>
        Invitations · {items.length}
        {mine.length > 0 && ` · ${mine.length} for you`}
      </summary>
      {items.map((i) => (
        <div key={i.id}>
          <div className="voice-tools">
            <Author state={state} author={i.author} /> invited <Author state={state} author={i.to} />
            <When at={i.createdAt} />
          </div>
          <p>{i.body}</p>
        </div>
      ))}
    </details>
  );
}

function given(entry: DecisionContribution, field: ElicitationField) {
  if (entry.answer && Object.hasOwn(entry.answer, field.id)) return entry.answer[field.id];
  return undefined;
}
function comparison(fields: ElicitationField[], items: DecisionContribution[]) {
  return fields.flatMap((field) => {
    const values = items.map((entry) => given(entry, field)).filter((v) => v !== undefined);
    return values.length ? [{ field, split: values.some((v) => !sameAnswer(field, values[0], v)) }] : [];
  });
}
function Configuration({ entry, record, onPropose }: EntryProps) {
  const { answer, author } = entry;
  if (!answer) return null;
  const source = author.kind === "person" ? `${author.name} (${personAddress(author.id)})` : author.name;
  const fields = record.spec.fields.filter((field) => Object.hasOwn(answer, field.id));
  return (
    <div className="voice-config">
      <dl>
        {fields.map((field) => (
          <div key={field.id}>
            <dt>{field.label}</dt>
            <dd>{formatFieldValue(field, answer[field.id]!)}</dd>
          </div>
        ))}
      </dl>
      <div className="voice-tools">
        {onPropose && (
          <button
            className="btn small"
            type="button"
            onClick={() => onPropose(answer, `${source} · contribution #${entry.id}`)}
          >
            Review proposal
          </button>
        )}
        <details>
          <summary>Exact values</summary>
          <ExactAnswer answer={answer} />
        </details>
      </div>
    </div>
  );
}
function Position({
  entry,
  focus,
  record,
}: {
  entry: DecisionContribution;
  focus: ElicitationField;
  record: Elicitation;
}) {
  const value = given(entry, focus);
  const decided = record.answer && Object.hasOwn(record.answer, focus.id);
  if (value === undefined) return <small>No value suggested</small>;
  return (
    <span className="voice-position">
      <strong>{formatFieldValue(focus, value)}</strong>
      {decided && (
        <small>
          {sameAnswer(focus, value, record.answer![focus.id]) ? "Matches decision" : "Differs from decision"}
        </small>
      )}
    </span>
  );
}
function Contribution(
  props: EntryProps & { focus: ElicitationField | undefined; parent: DecisionContribution | undefined },
) {
  const { entry, record, state, focus, parent, archive } = props;
  const [expanded, show] = useState(false);
  return (
    <details className="voice-entry" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        <span className="voice-row" data-compare={!!focus || undefined}>
          <Author author={entry.author} state={state} />
          {focus && <Position entry={entry} focus={focus} record={record} />}
          <span className="voice-excerpt">{entry.body}</span>
        </span>
      </summary>
      {expanded && (
        <div className="voice-detail">
          <div className="voice-tools">
            <small>#{entry.id}</small>
            {entry.author.kind === "agent" && <small>Agent · {entry.author.id}</small>}
            <When at={entry.createdAt} />
            {parent && (
              <small>
                Reply to {parent.author.name} · #{parent.id}
              </small>
            )}
          </div>
          {parent && <blockquote>{parent.body}</blockquote>}
          <p>{entry.body}</p>
          <Evidence refs={entry.refs} />
          <Configuration {...props} />
          {entry.visual && <small>Presentation · {entry.visual.title}</small>}
          {!archive && record.status === "pending" && <VoiceActions {...props} />}
        </div>
      )}
    </details>
  );
}
function Perspectives(props: ThreadProps & { items: DecisionContribution[] }) {
  const { record, items } = props;
  const [chosen, setChosen] = useState("");
  const comparisons = comparison(record.spec.fields, items);
  const focus = (comparisons.find((c) => c.field.id === chosen) ?? comparisons.find((c) => c.split) ?? comparisons[0])
    ?.field;
  const byId = new Map(items.map((entry) => [entry.id, entry]));
  if (!items.length) return null;
  return (
    <div className="voice-list">
      {focus && (
        <div className="voice-tools">
          <small>Compare suggestions</small>
          {comparisons.length > 1 ? (
            <select aria-label="Compare suggestions" value={focus.id} onChange={(e) => setChosen(e.target.value)}>
              {comparisons.map(({ field, split }) => (
                <option key={field.id} value={field.id}>
                  {field.label}
                  {split ? " · different views" : ""}
                </option>
              ))}
            </select>
          ) : (
            <b>{focus.label}</b>
          )}
        </div>
      )}
      {items.map((entry) => (
        <Contribution
          key={entry.id}
          {...props}
          entry={entry}
          focus={focus}
          parent={entry.replyTo ? byId.get(entry.replyTo) : undefined}
        />
      ))}
    </div>
  );
}
function Snapshot({ record }: { record: Elicitation }) {
  const { spec } = record;
  const [open, setOpen] = useState(false);
  return (
    <>
      {spec.description && <p>{spec.description}</p>}
      <Evidence refs={spec.refs} />
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Original questions and previews</summary>
        {open && <Preview record={record} />}
      </details>
    </>
  );
}
function Preview({ record }: { record: Elicitation }) {
  const { spec } = record;
  return (
    <div className="voice-snapshot">
      <DecisionVisual visual={spec.visual} />
      <DecisionStudio record={record} draft={{}} />
      {spec.fields.map((field) => (
        <ArchivedField key={field.id} field={field} />
      ))}
    </div>
  );
}
function Past({ record, state, version }: { record: Elicitation; state: Props["state"]; version: DecisionRevision }) {
  const [expanded, show] = useState(false);
  const { revision, spec } = version;
  const items = record.room!.contributions.filter((c) => c.revision === revision);
  const invites = record.room!.invitations.filter((i) => i.revision === revision);
  const prior = { ...record, spec, revision, answer: null };
  return (
    <details
      className="voice-past"
      data-decision-revision={version.revision}
      onToggle={(e) => show(e.currentTarget.open)}
    >
      <summary>
        Revision {revision} · {spec.title}{" "}
        <small>
          · {items.length} {items.length === 1 ? "perspective" : "perspectives"}
        </small>
      </summary>
      {expanded && (
        <div className="voice-snapshot">
          <div className="voice-tools">
            <Author author={version.author} state={state} />
            <When at={version.createdAt} />
            <small>Superseded · read only</small>
          </div>
          {version.reason && <p>{version.reason}</p>}
          <Snapshot record={prior} />
          <Perspectives items={items} record={prior} state={state} archive />
          <Invitations items={invites} state={state} />
        </div>
      )}
    </details>
  );
}
function countAuthors(items: DecisionContribution[]) {
  const agents = new Set<string>(),
    people = new Set<string>();
  for (const { author } of items) (author.kind === "agent" ? agents : people).add(author.id);
  return [
    agents.size && `${agents.size} ${agents.size === 1 ? "agent" : "agents"}`,
    people.size && `${people.size} ${people.size === 1 ? "human" : "humans"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
function EarlierInvite({ record }: { record: Elicitation }) {
  const me = session()?.person.id;
  if (!record.invitedPeople?.some((p) => p.id === me)) return null;
  const previous = record.room?.invitations.findLast((i) => i.to.kind === "person" && i.to.id === me);
  if (!previous || previous.revision === record.revision) return null;
  return (
    <small>You were invited on revision {previous.revision}. See Previous revisions for the original request.</small>
  );
}
function Room(props: Props) {
  const { record, state } = props;
  const { revisions, contributions, invitations } = record.room!;
  const revision = record.revision ?? 1;
  const active = revisions.find((r) => r.revision === revision);
  const past = revisions.filter((r) => r.revision < revision).reverse();
  const items = contributions.filter((c) => c.revision === revision);
  const invites = invitations.filter((i) => i.revision === revision);
  const [hidden, hide] = useState(false);
  return (
    <section className="decision-voices" aria-label="Perspectives" tabIndex={-1}>
      {active?.reason && (
        <div className="voice-revision">
          <small>
            Revision {revision} · {active.author.name}
          </small>
          <p>{active.reason}</p>
        </div>
      )}
      <div className="voice-tools">
        <span className="label">Perspectives</span>
        <small>{countAuthors(items)}</small>
        {items.length > 0 && (
          <button type="button" className="link" aria-expanded={!hidden} onClick={() => hide(!hidden)}>
            {hidden ? "Show advice" : "Hide advice"}
          </button>
        )}
        {record.status === "pending" && <VoiceActions {...props} />}
      </div>
      {!hidden && <Perspectives {...props} items={items} />}
      <Invitations items={invites} state={state} />
      <EarlierInvite record={record} />
      {past.length > 0 && (
        <details className="voice-history">
          <summary>Previous revisions · {past.length}</summary>
          {past.map((version) => (
            <Past record={record} state={state} version={version} key={version.revision} />
          ))}
        </details>
      )}
    </section>
  );
}
export function hasDecisionVoices(record: Elicitation): boolean {
  const room = record.room;
  if (!room || record.consultationId) return false;
  return (
    record.status === "pending" ||
    room.contributions.length > 0 ||
    room.invitations.length > 0 ||
    room.revisions.length > 1
  );
}
export function DecisionVoices(props: Props) {
  const { record } = props;
  if (!hasDecisionVoices(record)) return null;
  return <Room key={`${record.id}:${record.revision ?? 1}`} {...props} />;
}
