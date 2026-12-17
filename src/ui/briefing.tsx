import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { indexOf } from "./facts.ts";
import { InertProse } from "./inert-prose.tsx";
import { Mark } from "./marks.tsx";
import { summary } from "./reply-summary.ts";
import { When } from "./time.tsx";
import "./briefing.css";

const OPEN = "open-agent-briefing";
type Target = Pick<TrajectoryInfo, "id" | "name">;
export function openBrief({ id, name }: Target) {
  dispatchEvent(new CustomEvent<Target>(OPEN, { detail: { id, name } }));
}

export function BriefPreview({ agent, close }: { agent: TrajectoryInfo; close?: () => void }) {
  const brief = agent.briefing;
  if (!brief) return null;
  const excerpt = summary(brief.text);
  return (
    <button
      className="brief-preview"
      aria-label={`Read ${agent.name}’s brief`}
      aria-haspopup="dialog"
      onClick={() => {
        close?.();
        openBrief(agent);
      }}
    >
      <span className="brief-byline">
        <span>Briefing</span>
        <When at={brief.updatedAt} />
        <strong>Read full brief →</strong>
      </span>
      {excerpt && <span className="brief-excerpt">{excerpt}</span>}
    </button>
  );
}

// The reader outlives a transient hover card or menu. Follow updates by UUID, never a reused name.
export function BriefReader({ state }: { state?: HostState | undefined }) {
  const [target, setTarget] = useState<Target>();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => {
    const open = (event: Event) => setTarget((event as CustomEvent<Target>).detail);
    addEventListener(OPEN, open);
    return () => removeEventListener(OPEN, open);
  }, []);
  useLayoutEffect(() => {
    if (target) dialog.current?.showModal();
  }, [target]);
  if (!target) return null;
  const agent = state && indexOf(state).byId.get(target.id);
  const brief = agent?.briefing;
  return (
    <dialog
      className="brief-reader"
      ref={dialog}
      aria-labelledby={title}
      onClose={() => setTarget(undefined)}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <Mark state={state} name={target.name} id={target.id} size="lg" />
        <div>
          <h2 id={title}>{target.name} · Briefing</h2>
          {brief && (
            <span className="brief-byline">
              Updated <When at={brief.updatedAt} />
            </span>
          )}
        </div>
        <button className="btn" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </header>
      <article tabIndex={0} aria-label="Briefing text">
        {brief ? <InertProse text={brief.text} /> : <p>This briefing is no longer available.</p>}
      </article>
    </dialog>
  );
}
