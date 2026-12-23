import { useEffect, useId, useRef, useState } from "react";
import type { Elicitation, ElicitationAnswer } from "../core/elicitation.ts";
import { connectDecision, readProposal } from "./decision-bridge.ts";
import { ExactAnswer } from "./decision-review.tsx";
import { safeViews, ViewSource } from "./views/safe.tsx";
import "./decision-studio.css";

type StudioProps = {
  record: Elicitation;
  draft: ElicitationAnswer;
  onPropose?: ((answer: ElicitationAnswer, source: string) => void) | undefined;
};
type Presentation = { id: string; author: string; title: string; html: string };

function requesterName(record: Elicitation, revision: number) {
  return record.room?.revisions.find((r) => r.revision === revision)?.author.name ?? record.requester ?? "Requester";
}
function presentations(record: Elicitation): Presentation[] {
  const revision = record.revision ?? 1;
  const requester = requesterName(record, revision);
  const views = (record.spec.presentations ?? []).map((view, index) => ({
    ...view,
    id: `spec-${index}`,
    author: requester,
  }));
  for (const c of record.room?.contributions ?? []) {
    if (c.revision === revision && c.visual) views.push({ ...c.visual, id: `voice-${c.id}`, author: c.author.name });
  }
  return views;
}

function Picker({
  views,
  selected,
  choose,
}: {
  views: Presentation[];
  selected: Presentation;
  choose: (id: string) => void;
}) {
  if (views.length === 1)
    return (
      <div className="studio-single">
        <strong>{selected.title}</strong>
        <span>
          by <bdi>{selected.author}</bdi>
        </span>
      </div>
    );
  if (views.length > 4)
    return (
      <select aria-label="Choose presentation" value={selected.id} onChange={(event) => choose(event.target.value)}>
        {views.map((v, i) => (
          <option key={v.id} value={v.id}>
            {i + 1}. {v.title} · {v.author}
          </option>
        ))}
      </select>
    );
  return (
    <div className="studio-picker" role="group" aria-label="Choose presentation">
      {views.map((v) => (
        <button key={v.id} type="button" aria-pressed={selected.id === v.id} onClick={() => choose(v.id)}>
          <strong>
            <bdi>{v.title}</bdi>
          </strong>
          <span>
            by <bdi>{v.author}</bdi>
          </span>
        </button>
      ))}
    </div>
  );
}

function usePresentation(view: Presentation, record: Elicitation) {
  const frame = useRef<HTMLIFrameElement>(null);
  const channel = useRef<ReturnType<typeof connectDecision> | null>(null);
  const [listening, setListening] = useState<boolean>();
  const [proposal, setProposal] = useState<ElicitationAnswer | null>();
  const [sent, setSent] = useState<string>();
  const [invalid, setInvalid] = useState<ElicitationAnswer>();
  // Mounted for exactly one immutable revision + presentation, not for every detail refresh.
  useEffect(() => {
    const connection = connectDecision(frame.current!, view.html, (data) => {
      if (typeof data === "boolean") return setListening(data);
      try {
        setProposal(readProposal(record.spec, data));
      } catch {
        setProposal(null);
      }
    });
    channel.current = connection;
    return () => connection.close();
  }, []);
  function send(draft: ElicitationAnswer) {
    const snapshot = JSON.stringify(draft);
    try {
      channel.current?.send(readProposal(record.spec, snapshot));
      setSent(snapshot);
    } catch {
      setInvalid(draft);
    }
  }
  return { frame, listening, proposal, sent, send, invalid };
}

function sharingHint(draft: ElicitationAnswer, sent?: string, invalid?: ElicitationAnswer) {
  if (invalid === draft) return "Check the draft values before sending.";
  if (!Object.keys(draft).length) return "Enter answers below to try them here.";
  return sent === JSON.stringify(draft)
    ? "Snapshot sent. Later edits are not shared automatically."
    : sent
      ? "Draft changed. New edits have not been sent."
      : "Send a one-time snapshot of your answers.";
}

function proposalStatus(proposal: ElicitationAnswer | null | undefined) {
  if (proposal === null) return "Invalid proposal. Your draft is unchanged.";
  if (!proposal) return "This view can suggest answers, not submit them.";
  const count = Object.keys(proposal).length;
  return `${count} ${count === 1 ? "field" : "fields"} proposed · Not applied automatically`;
}

function Simulation({ view, record, draft, onPropose }: StudioProps & { view: Presentation }) {
  const [name] = useState(() => `decision-${crypto.getRandomValues(new Uint32Array(4)).join("-")}`);
  const { frame, listening, proposal, sent, send, invalid } = usePresentation(view, record);
  const size = Object.keys(draft).length;
  const destination = useId();
  const afterView = useRef<HTMLDivElement>(null);

  return (
    <>
      {onPropose && listening !== undefined && (
        <div className="studio-exchange">
          <div className="studio-snapshot">
            <div id={destination}>
              To{" "}
              <strong>
                <bdi>{view.title}</bdi>
              </strong>{" "}
              by <bdi>{view.author}</bdi> only · No notes or rationale
            </div>
            <span role="status">
              {listening ? sharingHint(draft, sent, invalid) : "This view is not accepting drafts."}
            </span>
            {size > 0 && (
              <details className="decision-exact">
                <summary>
                  Preview snapshot · {size} {size === 1 ? "answer" : "answers"}
                </summary>
                <div className="studio-preview" tabIndex={0} role="region" aria-label="Exact snapshot values">
                  <ExactAnswer answer={draft} />
                </div>
              </details>
            )}
          </div>
          <button
            type="button"
            className="btn small"
            aria-describedby={destination}
            disabled={!size || !listening}
            onClick={() => send(draft)}
          >
            Send draft to view
          </button>
        </div>
      )}
      {onPropose && (
        <button type="button" className="link studio-skip" onClick={() => afterView.current?.focus()}>
          Skip interactive view
        </button>
      )}
      <div className="studio-canvas">
        <iframe ref={frame} name={name} className="html-frame" title={view.title} sandbox="allow-scripts" />
      </div>
      {onPropose && (
        <div className="studio-exchange" ref={afterView} tabIndex={-1} role="group" aria-label="View suggestions">
          <span role="status">{proposalStatus(proposal)}</span>
          {proposal && (
            <button
              type="button"
              className="btn small"
              aria-haspopup="dialog"
              onClick={() => onPropose(proposal, `${view.author} · ${view.title}`)}
            >
              Compare proposal
            </button>
          )}
        </div>
      )}
    </>
  );
}

function visibilityLabel(hidden: boolean) {
  if (hidden) return "Show";
  return safeViews ? "Hide" : "Hide & reset view";
}

function StudioHint({ archived, multiple }: { archived: boolean; multiple: boolean }) {
  if (safeViews) return null;
  if (archived)
    return <div className="studio-hint">For exploration only. Proposals cannot change the recorded decision.</div>;
  return multiple ? <div className="studio-hint">Switching views resets the simulation, not your draft.</div> : null;
}

function Studio({ views, ...props }: StudioProps & { views: Presentation[] }) {
  const [id, choose] = useState(views[0]!.id);
  const [expanded, expand] = useState(false);
  const [hidden, hide] = useState(!props.onPropose);
  const [generation, reset] = useState(0);
  const body = useId();
  const view = views.find((v) => v.id === id) ?? views[0]!;
  return (
    <section className="decision-studio" aria-label="Interactive presentations" data-expanded={expanded}>
      <div className="studio-header">
        <span className="label">
          {!props.onPropose && "Archived · "}Sandbox · {views.length === 1 ? "1 view" : `${views.length} views`}
        </span>
        <div>
          {!hidden && !safeViews && (
            <>
              <button type="button" className="link" onClick={() => reset((n) => n + 1)}>
                Reset view
              </button>
              <button type="button" className="link" aria-pressed={expanded} onClick={() => expand(!expanded)}>
                {expanded ? "Restore" : "Enlarge"}
              </button>
            </>
          )}
          <button
            type="button"
            className="link"
            aria-expanded={!hidden}
            aria-controls={body}
            onClick={() => hide(!hidden)}
          >
            {visibilityLabel(hidden)}
          </button>
        </div>
      </div>
      <div id={body} hidden={hidden}>
        <Picker views={views} selected={view} choose={choose} />
        <StudioHint archived={!props.onPropose} multiple={views.length > 1} />
        {safeViews ? (
          <ViewSource title={view.title} text={view.html} />
        ) : (
          !hidden && <Simulation key={`${view.id}:${generation}`} {...props} view={view} />
        )}
      </div>
    </section>
  );
}

export function DecisionStudio(props: StudioProps) {
  const views = presentations(props.record);
  return views.length ? (
    <Studio key={`${props.record.id}:${props.record.revision ?? 1}`} {...props} views={views} />
  ) : null;
}
