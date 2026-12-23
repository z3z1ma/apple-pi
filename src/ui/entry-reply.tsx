import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { splitRefs } from "../references.ts";
import { showRefusal } from "./api.ts";
import type { Message } from "./drafts.ts";
import { assistantOf, callsOf, wordsOf, type Item } from "./record-facts.ts";
import { summary } from "./reply-summary.ts";
import { WorkspaceChip } from "./ref-chip.tsx";
import "./entry-reply.css";

type Source = Omit<NonNullable<Message["reply"]>, "attached">;
type Respond = (source: Source) => boolean;

// Each document has its own composer, even when the underlying draft is shared.
// Publish only its eligible agent ID; edits must not rerender the transcript.
let destination: { id: string; respond: Respond } | null = null;
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}
function publish(next: typeof destination) {
  const changed = next?.id !== destination?.id;
  destination = next;
  if (changed) for (const notify of listeners) notify();
}
export function useReplyDestination(id: string | undefined, respond: Respond) {
  useLayoutEffect(() => {
    publish(id ? { id, respond } : null);
  });
  useLayoutEffect(() => () => publish(null), []);
}

// Reply owns only references it introduced. A separate Attach or Quote keeps
// its own evidence even if the human later switches the reply to another entry.
export function replyTo(message: Message, source: Source): Message {
  const previous = message.reply;
  if (previous?.ref === source.ref && message.refs.includes(source.ref)) return message;
  const refs = message.refs.slice();
  const attached = refs.includes(source.ref);
  const replace = previous && !previous.attached ? refs.indexOf(previous.ref) : -1;
  if (replace >= 0) refs.splice(replace, 1, ...(attached ? [] : [source.ref]));
  else if (!attached) refs.push(source.ref);
  return { ...message, refs, reply: { ...source, attached } };
}
export function includeRefs(message: Message, additions: string[]): Message {
  const { reply, refs } = message;
  return {
    ...message,
    refs: [...new Set([...refs, ...additions])],
    ...(reply && additions.includes(reply.ref) && { reply: { ...reply, attached: true } }),
  };
}

function excerpt(text: string) {
  const words = summary(splitRefs(text).words);
  const chars = Array.from(words);
  return chars.length > 80 ? chars.slice(0, 79).join("") + "…" : words;
}

type Action = { item: Item; owner: string; id: string; close?: () => void };
export function ReplyAction({ item, owner, id, close }: Action) {
  const available = useSyncExternalStore(subscribe, () => destination?.id === id);
  if (!available) return null;
  const assistant = assistantOf(item);
  if (assistant?.stopReason !== "stop" || assistant.errorMessage || callsOf(assistant).length) return null;
  const { entry, seq } = item.entries[0];
  const text = wordsOf(assistant);
  if (!text) return null;
  function reply() {
    close?.();
    const source = { ref: `entry:${owner}/${entry.id}`, seq, preview: excerpt(text) };
    if (destination?.id !== id || !destination.respond(source))
      showRefusal("The draft or its destination changed. Check the composer and try Reply again.");
  }
  return (
    <button
      type="button"
      role={close ? "menuitem" : undefined}
      className="entry-reply"
      title={`Reply to ${owner} with a reference to #${seq}`}
      onClick={reply}
    >
      <span>
        <span aria-hidden="true">↩ </span>Reply
      </span>
    </button>
  );
}

type Chip = { reply: NonNullable<Message["reply"]>; direct: boolean; cancel: () => void };
export function ReplyChip({ reply, direct, cancel }: Chip) {
  const chip = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const row = chip.current!.parentElement!;
    const box = chip.current!.getBoundingClientRect();
    const viewport = row.getBoundingClientRect();
    if (box.top < viewport.top) row.scrollTop += box.top - viewport.top;
    else if (box.bottom > viewport.bottom) row.scrollTop += box.bottom - viewport.bottom;
  }, [reply.ref]);
  const owner = reply.ref.slice("entry:".length, reply.ref.indexOf("/"));
  const label = !direct
    ? `Remove ${reply.ref}`
    : reply.attached
      ? "Cancel reply · Keep attached reference"
      : "Cancel reply and remove reference";
  return (
    <span className="picked replying-to" ref={chip}>
      <WorkspaceChip value={reply.ref}>
        <strong>
          {direct ? "Replying to" : `Attached · ${owner}`} #{reply.seq}
        </strong>{" "}
        <bdi>{reply.preview}</bdi>
      </WorkspaceChip>
      <button type="button" className="remove" aria-label={label} title={label} onClick={cancel}>
        ×
      </button>
    </span>
  );
}
