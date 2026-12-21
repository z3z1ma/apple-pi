import { createContext } from "react";

// A view embedded in a question can only edit the visible answer draft.
// It never submits a second, independent choice to the host.
export const ReplyDraft = createContext<((text: string) => void) | null>(null);

type Note = { path: string; label: string };
// The revision the host loaded, the option the human last clicked in it, the note each choice's binding reads, the
// option the host recorded on this revision, whether the task is finished, and the human's latest message citing it.
export type Recorded = { option: string; seal: string; title: string };
export type Sent = { key: string; at: string };
export const Loaded = createContext<{
  revision: string;
  clicked: { current: string | null };
  notes: Record<string, Note>;
  recorded: Recorded | null;
  finished: boolean;
  sent: Sent | null;
}>({
  revision: "",
  clicked: { current: null },
  notes: {},
  recorded: null,
  finished: false,
  sent: null,
});
// The Choice element the host is drawing as its own decision; none while the agent's view is drawn.
export const DecisionKey = createContext<string | null>(null);
