import { useSyncExternalStore } from "react";
import type { HostState } from "./api.ts";
import { agentStyle, Mark } from "./marks.tsx";
import { go, paths } from "./route.ts";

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

export function AnchorRecipient({
  state,
  name,
  context,
  root,
  anchored,
  away,
}: {
  state: HostState;
  name: string;
  context: string;
  root: string;
  anchored: boolean;
  away: boolean;
}) {
  const agent = state.trajectories.find((t) => t.name === name);
  const label = anchored ? `Unanchor composer from ${name}` : `Anchor composer to ${name}`;
  const hint = anchored
    ? `Follow the open conversation again. Your draft stays with ${name}.`
    : "Keep writing here while browsing other chats. Select a message and press A to attach it.";
  return (
    <>
      <button
        type="button"
        className="addr composer-anchor"
        data-agent={name}
        aria-pressed={anchored}
        aria-label={label}
        title={`${label} · ${hint}`}
        style={agentStyle(state, name)}
        disabled={!agent}
        onClick={() => agent && setAnchor(anchored ? null : { id: agent.id, name, context, root })}
      >
        <Mark state={state} name={name} size="sm" />
        <span>{name}</span>
        <svg
          width="16"
          height="16"
          viewBox="0 0 18 18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="9" cy="3.5" r="2" />
          <path d="M9 5.5v11M5.5 8h7M2 10.5Q3 15 9 16.5q6-1.5 7-6m-14 3v-3l3 1m8 0 3-1v3" />
        </svg>
        {anchored && <span className="anchor-state">Anchored</span>}
      </button>
      {anchored && away && (
        <button
          type="button"
          className="anchor-return"
          aria-label={`Go to ${name}’s conversation`}
          title={`Go to ${name}’s conversation`}
          onClick={() => go(paths.trajectory(name))}
        >
          ↗
        </button>
      )}
    </>
  );
}
