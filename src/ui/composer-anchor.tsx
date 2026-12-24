import { useLayoutEffect, useSyncExternalStore } from "react";
import { showRefusal, type HostState, type TrajectoryInfo } from "./api.ts";
import { indexOf } from "./facts.ts";
import { readDraft } from "./drafts.ts";
import { revealReadingComposer } from "./reading-composer.ts";
import { revealCodebaseComposer } from "./codebase-compose-events.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { go, paths, revealMain } from "./route.ts";
import "./composer-anchor.css";

// A navigation mode, not another copy of the draft. Each workspace document
// (including each split and peer) has its own, and a reload resumes following.
export type ComposerAnchor = { id: string; name: string; context: string; root: string };
let current: ComposerAnchor | null = null;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function setAnchor(next: ComposerAnchor | null) {
  current = next;
  for (const notify of listeners) notify();
}
export function releaseComposer() {
  if (current) setAnchor(null);
}
export const composerAnchor = () => current;
export function useComposerAnchor() {
  return useSyncExternalStore(subscribe, composerAnchor);
}

// Publish just the reference positions. Only margins whose own position
// changed need to rerender; typing doesn't fan out to the transcript.
let positions = new Map<string, number>();
function publish(refs: string[]) {
  positions = new Map(refs.map((ref, index) => [ref, index + 1]));
  for (const notify of listeners) notify();
}
export function useAttachmentPositions(refs: string[]) {
  useLayoutEffect(() => {
    publish(refs);
  }, [refs]);
  useLayoutEffect(() => () => publish([]), []);
}
export function AttachmentPosition({ reference }: { reference: string }) {
  const position = useSyncExternalStore(subscribe, () => positions.get(reference));
  return position ? (
    <span
      className="entry-attached"
      title={`Attached to this draft · reference ${position} in send order`}
      aria-label={`Attached to this draft · reference ${position} in send order`}
    >
      <span className="entry-attached-position">✓ {position}</span>
      <span className="entry-attached-label">✓ Attached · {position}</span>
    </span>
  ) : null;
}

function anchorHint(anchored: boolean, name: string) {
  return anchored
    ? `Follow the open conversation again. Your draft stays with ${name}.`
    : `Keep writing to ${name} while you browse other chats. Attach a message from its More menu or select it and press A.`;
}

function hasOwnRecipients(draft: ReturnType<typeof readDraft>, field: HTMLTextAreaElement, context: string) {
  return draft.fresh || draft.portable || draft.placed?.to || field.form?.dataset.addressedDraft === context;
}

// A rail action changes the writing destination, not the reading position.
// Never reinterpret an existing new-agent or explicitly addressed draft.
function selectAgent(t: TrajectoryInfo) {
  const field = document.querySelector<HTMLTextAreaElement>("form.composer textarea");
  if (!field || field.disabled) return showRefusal("The composer is unavailable.");
  const context = `agent:${t.name}`;
  const draft = readDraft(context);
  if (current?.id === t.id) releaseComposer();
  else if (hasOwnRecipients(draft, field, context))
    return showRefusal(`${t.name}’s draft has its own recipients. Park or finish it before anchoring.`);
  else setAnchor({ id: t.id, name: t.name, root: t.cwd, context });
  revealMain();
  revealReadingComposer(field);
  revealCodebaseComposer();
  document.getElementById("drawer")?.hidePopover();
}
export function AnchorMenuAction({ agent, close }: { agent: TrajectoryInfo; close: () => void }) {
  const anchor = useComposerAnchor();
  if (!document.querySelector("form.composer")) return null;
  const label = anchor?.id === agent.id ? `Unanchor composer from ${agent.name}` : `Anchor composer to ${agent.name}`;
  return (
    <button
      type="button"
      role="menuitem"
      title={anchorHint(anchor?.id === agent.id, agent.name)}
      onClick={() => {
        close();
        selectAgent(agent);
      }}
    >
      <span>{label}</span>
    </button>
  );
}

function identityDetail(agent: TrajectoryInfo | undefined, show: boolean) {
  if (!show || !agent) return null;
  const detail = agent.purpose || agent.cwd;
  return <small title={detail}>{detail}</small>;
}

export function AnchorRecipient({
  state,
  name,
  context,
  root,
  anchored,
  showDetail,
  away,
}: {
  state: HostState;
  name: string;
  context: string;
  root: string;
  anchored: boolean;
  showDetail: boolean;
  away: boolean;
}) {
  const agent = indexOf(state).byName.get(name);
  const label = anchored ? `Unanchor composer from ${name}` : `Anchor composer to ${name}`;
  const hint = anchorHint(anchored, name);
  return (
    <>
      <button
        type="button"
        className="addr composer-anchor"
        data-agent={name}
        aria-pressed={anchored}
        aria-label={label}
        aria-description={hint}
        title={`${label} · ${hint}`}
        style={agentStyle(state, name)}
        disabled={!agent}
        onClick={() => agent && setAnchor(anchored ? null : { id: agent.id, name, context, root })}
      >
        <Mark state={state} name={name} size="sm" />
        <span className="anchor-name">
          <bdi>{name}</bdi>
          {identityDetail(agent, showDetail)}
        </span>
        {anchored && <span className="anchor-state">Anchored</span>}
      </button>
      {anchored && !away && (
        <span className="anchor-guide">
          Browse other chats ·{" "}
          <span className="anchor-key">
            <kbd className="kbd">A</kbd> attaches a selected message
          </span>
          <span className="anchor-touch">More → Attach</span>
        </span>
      )}
      {anchored && away && (
        <button
          type="button"
          className="anchor-return"
          aria-label={`Go to ${name}’s conversation`}
          title={`Go to ${name}’s conversation`}
          onClick={() => go(paths.trajectory(name))}
        >
          Open chat ↗
        </button>
      )}
    </>
  );
}
