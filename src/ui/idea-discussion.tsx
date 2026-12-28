import { createContext, useContext, useMemo, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { IdeaNote } from "../core/ideas.ts";
import { RefChip } from "./words.tsx";
import { Workspace } from "./views/host.tsx";
import "./idea-discussion.css";

export type SelectionNote = { text: string; passage?: string; reply?: number };
export const passages = ".ideas-prose > :is(p,blockquote,ul,ol,table)";
const normalize = (s: string) => s.replace(/\s+/g, " ").trim();

// The edition is the observation subject. Keep its body readable in the record,
// including for agents that only see the quote and the passage address.
export function observationBody(selection: SelectionNote | undefined, comment: string) {
  if (!selection) return comment.trim();
  const { text, passage } = selection;
  const quote = text
    .split("\n")
    .map((line) => "> " + line)
    .join("\n");
  const label = passage?.startsWith("s") ? "Section" : "Passage";
  return `${passage ? `${label} ${passage}\n\n` : ""}${quote}\n\n${comment.trim()}`;
}
function quoted(body: string) {
  const match = /^(?:Passage p([1-9]\d*)\n\n)?((?:> [^\n]*\n)+)\n([\s\S]+)$/.exec(body);
  if (!match) return;
  const text = match[2]!.replace(/^> /gm, "").trim();
  if (!text || text.length > 1600) return;
  return {
    text,
    comment: match[3]!,
    index: match[1] ? Number(match[1]) - 1 : null,
  };
}
function locate(elements: HTMLElement[], text: string, index: number | null, cache: Map<HTMLElement, string>) {
  const quote = normalize(text);
  const matches = (el: HTMLElement) => {
    const block = cache.get(el) ?? normalize(el.innerText);
    cache.set(el, block);
    return block.includes(quote);
  };
  if (index !== null) return elements[index] && matches(elements[index]) ? index : -1;
  // Quoted observations without an explicit location are only safe to place
  // if the quotation identifies exactly one block in this edition.
  const first = elements.findIndex(matches);
  return first >= 0 && elements.findLastIndex(matches) === first ? first : -1;
}
type Comment = { note: IdeaNote; text: string; comment: string };
function groupNotes(elements: HTMLElement[], notes: IdeaNote[], sections: HTMLElement[]) {
  const groups = new Map<HTMLElement, Comment[]>();
  const cache = new Map<HTMLElement, string>();
  for (const note of notes) {
    const section = /^Section s([1-9]\d*)\n\n/.exec(note.body);
    const quote = quoted(section ? note.body.slice(section[0].length) : note.body);
    if (!quote) continue;
    const element = section
      ? sections[Number(section[1]) - 1]
      : elements[locate(elements, quote.text, quote.index, cache)];
    if (!element) continue;
    const group = groups.get(element) ?? [];
    group.push({ ...quote, note });
    groups.set(element, group);
  }
  return groups;
}

type Thread = { target: HTMLElement; passage: string; comments: Comment[] };
// The margin and inline replies share one resolution of each quote. Ambiguous
// or changed passages stay as ordinary edition notes, never as broken links.
const DiscussionContext = createContext<[Thread[], (threads: Thread[]) => void] | null>(null);
export function PaperDiscussion({ children }: { children: React.ReactNode }) {
  const threads = useState<Thread[]>([]);
  return <DiscussionContext.Provider value={threads}>{children}</DiscussionContext.Provider>;
}
export function useNoteLocations() {
  const [threads] = useContext(DiscussionContext)!;
  return useMemo(() => {
    const locations = new Map<number, Comment & { target: HTMLElement }>();
    for (const { target, comments } of threads)
      for (const comment of comments) locations.set(comment.note.id, { ...comment, target });
    return locations;
  }, [threads]);
}
export function revealNote({ target, note }: Comment & { target: HTMLElement }) {
  const discussion = target.querySelector("details")!;
  discussion.open = true;
  const response = discussion.querySelector<HTMLElement>(`[data-note="${note.id}"]`)!;
  response.focus({ preventScroll: true });
  const scroll = target.closest(".ideas-scroll")!;
  response.scrollIntoView({ block: response.offsetHeight > scroll.clientHeight / 2 ? "start" : "center" });
}
// Keep Markdown parsed once, including document-wide reference definitions.
// Only annotated blocks need a portal. Reuse its mount on refresh so an open
// discussion doesn't collapse or drop keyboard focus when someone replies.
function useThreads(node: RefObject<HTMLDivElement | null>, notes: IdeaNote[]) {
  const slots = useRef(new Map<HTMLElement, HTMLElement>());
  const [threads, set] = useContext(DiscussionContext)!;
  useLayoutEffect(() => {
    const elements = Array.from(node.current!.querySelectorAll<HTMLElement>(passages));
    const sections = Array.from(node.current!.querySelectorAll<HTMLElement>(".ideas-prose > [data-section-end]"));
    const groups = groupNotes(elements, notes, sections);
    const next: Thread[] = [];
    for (const [element, slot] of slots.current)
      if (!groups.has(element)) {
        slot.remove();
        slots.current.delete(element);
      }
    [...elements, ...sections].forEach((element, index) => {
      const comments = groups.get(element);
      if (!comments) return;
      let target = slots.current.get(element);
      if (!target) {
        target = document.createElement("div");
        target.className = "ideas-thread";
        element.after(target);
        slots.current.set(element, target);
      }
      next.push({
        target,
        passage: element.dataset.sectionEnd ?? `p${index + 1}`,
        comments: comments.reverse(),
      });
    });
    set(next);
  }, [notes, node]);
  useLayoutEffect(
    () => () => {
      for (const slot of slots.current.values()) slot.remove();
      slots.current.clear();
    },
    [],
  );
  return threads;
}

type Reply = (selection: SelectionNote) => void;
function Discussion({ thread, edition, reply }: { thread: Thread; edition: string; reply: Reply }) {
  const { annotate } = useContext(Workspace);
  const { passage, comments } = thread;
  return (
    <details>
      <summary>
        {comments.length === 1 ? "1 note" : `${comments.length} notes`} on this{" "}
        {passage.startsWith("s") ? "section" : "passage"}
      </summary>
      {comments.map(({ note, text, comment }) => (
        <div className="ideas-response" key={note.id} data-note={note.id} tabIndex={-1}>
          <small>
            {note.author ?? "Human"} · {note.created_at.slice(0, 10)}
            {note.refs
              .filter((ref) => ref.startsWith("observation:"))
              .map((ref, i) => (
                <span key={i}>
                  {" "}
                  · Cites <RefChip value={ref} />
                </span>
              ))}
          </small>
          <blockquote>{text}</blockquote>
          <p>{comment}</p>
          <div className="ideas-tools">
            <button className="link" onClick={() => reply({ text, passage, reply: note.id })}>
              Reply
            </button>
            {annotate && (
              <button
                className="link"
                onClick={() => annotate(`“${text}”\n\n${comment}`, [edition, `observation:${note.id}`])}
              >
                Discuss with agent
              </button>
            )}
            <RefChip value={`observation:${note.id}`} />
          </div>
        </div>
      ))}
    </details>
  );
}
export function PassageDiscussions({
  node,
  notes,
  edition,
  reply,
}: {
  node: RefObject<HTMLDivElement | null>;
  notes: IdeaNote[];
  edition: string;
  reply: Reply;
}) {
  return useThreads(node, notes).map((thread) =>
    createPortal(<Discussion thread={thread} edition={edition} reply={reply} />, thread.target, thread.passage),
  );
}
