// The draft belongs to the decision, not the view. Opening the larger workspace or Needs you
// does not discard choices already entered in the conversation. Only an explicit submit records them.
import { useMemo, useSyncExternalStore } from "react";
import type { Attachment } from "../core/attachments.ts";
import type { AgentDraft } from "./ask-agents.tsx";
import type { ElicitationAnswer, ElicitationSpec } from "../core/elicitation.ts";

export interface DecisionDraft {
  answer: ElicitationAnswer;
  imported?: boolean;
  refs?: string[];
  files?: Attachment[];
  replyTo?: number | undefined;
  suggestion?: AgentDraft & { original: DecisionDraft };
  rationale: string;
  feedback: Record<string, string>;
}
const drafts = new Map<string, DecisionDraft>();
const listeners = new Map<string, Set<() => void>>();

type WriteState = {
  phase: "sending" | "unknown" | "checking" | "closed" | "review";
  message: string;
  restored?: boolean;
};
const writes = new Map<string, WriteState>();
export function decisionLocked(key: string) {
  const write = writes.get(key);
  return !!write && write.phase !== "review";
}
export function setDecisionWrite(key: string, write: WriteState) {
  writes.set(key, write);
  if (write.phase === "closed") drafts.delete(key);
  listeners.get(key)?.forEach((listener) => listener());
}

function progress(write?: WriteState) {
  if (!write || write.phase === "review") return undefined;
  return write.phase === "unknown" ? "Unconfirmed" : write.message;
}

function initial(spec?: ElicitationSpec): DecisionDraft {
  const answer: ElicitationAnswer = {};
  for (const field of spec?.fields ?? []) {
    if (field.default !== undefined) answer[field.id] = field.default;
    else if (field.kind === "multi_choice" && field.required !== false && field.min === 0) answer[field.id] = [];
  }
  return { answer, rationale: "", feedback: {} };
}
function publish(key: string, next?: DecisionDraft) {
  if (next) drafts.set(key, next);
  else drafts.delete(key);
  listeners.get(key)?.forEach((listener) => listener());
}
export function useDecisionDraft(key: string, spec?: ElicitationSpec) {
  const base = useMemo(() => initial(spec), [spec]);
  const subscribe = useMemo(
    () => (listener: () => void) => {
      let set = listeners.get(key);
      if (!set) listeners.set(key, (set = new Set()));
      set.add(listener);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(key);
      };
    },
    [key],
  );
  const draft = useSyncExternalStore(subscribe, () => drafts.get(key) ?? base);
  const write = useSyncExternalStore(subscribe, () => writes.get(key));
  const replace = (next: DecisionDraft) => {
    if (decisionLocked(key)) return;
    writes.delete(key);
    publish(key, next);
  };
  return {
    draft,
    write,
    progress: progress(write),
    initialAnswer: base.answer,
    update: (patch: Partial<DecisionDraft>) => replace({ ...(drafts.get(key) ?? base), ...patch }),
    replace,
    clear: (next?: DecisionDraft) => publish(key, next),
  };
}

export function decisionFeedback(draft: DecisionDraft) {
  const rationale = draft.rationale.trim();
  const fields = Object.fromEntries(
    Object.entries(draft.feedback).flatMap(([id, text]) => (text.trim() ? [[id, text.trim()]] : [])),
  );
  if (!rationale && !Object.keys(fields).length) return undefined;
  return { ...(rationale && { rationale }), ...(Object.keys(fields).length && { fields }) };
}
