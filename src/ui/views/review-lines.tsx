// What every review surface shares: coloring, the human's comments and their send state, and what hangs under a line.
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import type { z } from "zod";
import type { lineNote } from "../../apps/components/review.ts";
import { copyEvidence } from "../evidence-menu.tsx";
import { InertProse } from "../inert-prose.tsx";
import { KEYS, Kbd } from "../keys.tsx";
import { agentStyle, HumanMark, Mark } from "../marks.tsx";
import { refPattern, Words } from "../words.tsx";
import { fileName } from "./file-facts.ts";
import { useLive, useView } from "./host.tsx";

export type Seg = { text: string; cls: string };
export type Note = z.infer<typeof lineNote> & { external?: boolean };

// Coloring by a small tokenizer: comments, strings, numbers and keywords for the common language families, in the
// neutral inks. A language it does not know stays plain.
const words = (list: string) => new Set(list.split(" "));
const C = words(
  "abstract as async await break case catch class const continue default defer delete do else enum export extends false final finally fn for from func function go if impl implements import in instanceof interface let match mod mut new nil null package private protected pub public readonly return self static struct super switch this throw throws trait true try type typeof undefined use var void where while with yield",
);
const HASH = words(
  "and as assert async await break case class def del do done elif else end esac except False fi finally for from function global if import in is lambda local module nil None nonlocal not or pass raise require return self then True try unless until while with yield",
);
const SQL = words(
  "select from where and or not null is in as join left right inner outer on group by order having limit offset insert into values update set delete create table index view drop alter primary key foreign references distinct union all case when then else end exists like between asc desc with",
);
const grammars = {
  c: {
    re: /(\/\/.*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\[\s\S]|[^`\\])*`?)|(\b\d[\w.]*)|([A-Za-z_$][\w$]*)/g,
    keywords: C,
  },
  hash: {
    re: /(#.*)|("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(\b\d[\w.]*)|([A-Za-z_][\w]*)/g,
    keywords: HASH,
  },
  sql: { re: /(--.*|\/\*[\s\S]*?(?:\*\/|$))|('(?:''|[^'])*'?|"[^"]*"?)|(\b\d[\w.]*)|([A-Za-z_][\w]*)/g, keywords: SQL },
  markup: { re: /(<!--[\s\S]*?(?:-->|$))|("[^"\n]*")|(&#?\w+;)|(<\/?[A-Za-z][\w:.-]*)/g, keywords: null },
};
const families: Record<string, keyof typeof grammars> = {};
for (const [family, list] of Object.entries({
  c: "js jsx ts tsx mjs cjs mts cts java c h cc cpp hpp cs go rs swift kt kts scala dart css scss less json jsonc php zig",
  hash: "py rb sh bash zsh fish yaml yml toml r pl pm ex exs nim tf makefile dockerfile",
  sql: "sql",
  markup: "html htm xml svg vue astro",
}))
  for (const ext of list.split(" ")) families[ext] = family as keyof typeof grammars;
const grammarOf = (path: string) => {
  const family = families[fileName(path).toLowerCase().split(".").pop()!];
  return family ? grammars[family] : undefined;
};

export function paint(text: string, path: string): Seg[][] {
  const lines: Seg[][] = [[]];
  const push = (part: string, cls: string) =>
    part.split("\n").forEach((piece, i) => {
      if (i) lines.push([]);
      const line = lines.at(-1)!;
      const last = line.at(-1);
      if (!piece) return;
      if (last && last.cls === cls) last.text += piece;
      else line.push({ text: piece, cls });
    });
  const grammar = grammarOf(path);
  if (!grammar) return text.split("\n").map((line) => (line ? [{ text: line, cls: "" }] : []));
  let last = 0;
  for (const m of text.matchAll(grammar.re)) {
    push(text.slice(last, m.index), "");
    const keyword = !grammar.keywords || grammar.keywords.has(grammar === grammars.sql ? m[0].toLowerCase() : m[0]);
    push(m[0], m[1] ? "tk-c" : m[2] ? "tk-s" : m[3] ? "tk-n" : keyword ? "tk-k" : "");
    last = m.index + m[0].length;
  }
  push(text.slice(last), "");
  return lines;
}

// Hits and intra-line edits are sorted and disjoint. Walk them alongside
// the token boundaries once; an edit can cross several tokens and vice versa.
export function overlay(segs: Seg[], ranges: [number, number][] | undefined, cls: string): Seg[] {
  if (!ranges?.length) return segs;
  const out: Seg[] = [];
  let start = 0;
  let i = 0;
  for (const s of segs) {
    const end = start + s.text.length;
    let at = start;
    while (i < ranges.length && ranges[i]![0] < end) {
      const [from, to] = ranges[i]!;
      if (from > at) out.push({ text: s.text.slice(at - start, from - start), cls: s.cls });
      const until = Math.min(to, end);
      out.push({ text: s.text.slice(Math.max(from, at) - start, until - start), cls: `${s.cls} ${cls}` });
      at = until;
      if (to > end) break;
      i++;
    }
    if (at === start) out.push(s);
    else if (at < end) out.push({ text: s.text.slice(at - start), cls: s.cls });
    start = end;
  }
  return out;
}

export function found(segs: Seg[], text: string, query: string) {
  if (!query) return segs;
  const lower = text.toLowerCase();
  const ranges: [number, number][] = [];
  for (let at = lower.indexOf(query); at >= 0; at = lower.indexOf(query, at + query.length))
    ranges.push([at, at + query.length]);
  return overlay(segs, ranges, "hit");
}

export const Segs = ({ segs }: { segs: Seg[] }) =>
  segs.map((s, i) =>
    s.cls ? (
      <span key={i} className={s.cls}>
        {s.text}
      </span>
    ) : (
      s.text
    ),
  );

export const lineLabel = (from: number, to: number) => (from === to ? `${from}` : `${from}–${to}`);

export function reveal(root: HTMLElement | null, selector: string) {
  requestAnimationFrame(() => root?.querySelector(selector)?.scrollIntoView({ block: "nearest" }));
}

type Keyed = { target: EventTarget | null; key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean };
export const keyOf = (event: Keyed) =>
  (event.target as HTMLElement).closest("textarea, input, [role=menu]") ||
  event.metaKey ||
  event.ctrlKey ||
  event.altKey
    ? ""
    : event.key;

// One tab stop per segmented control.
export function ReviewSwitch({
  label,
  title,
  options,
  index,
  choose,
}: {
  label: string;
  title?: string | undefined;
  options: ReactNode[];
  index: number;
  choose: (index: number) => void;
}) {
  return (
    <span
      className="rv-switch"
      role="radiogroup"
      aria-label={label}
      title={title}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[keyOf(e)];
        if (!by) return;
        e.preventDefault();
        e.stopPropagation();
        const next = (index + by + options.length) % options.length;
        choose(next);
        e.currentTarget.querySelectorAll("button")[next]?.focus();
      }}
    >
      {options.map((option, i) => (
        <button
          key={i}
          type="button"
          role="radio"
          tabIndex={i === index ? 0 : -1}
          aria-checked={i === index}
          onClick={() => choose(i)}
        >
          {option}
        </button>
      ))}
    </span>
  );
}

// The frame's width, and the height of its sticky bar as --rv-bar, so what sticks under the bar stacks below it.
export function useFrame(root: RefObject<HTMLElement | null>, bar: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const frame = root.current;
    if (!frame) return;
    const observer = new ResizeObserver(() => {
      setWidth(frame.clientWidth);
      if (bar.current) frame.style.setProperty("--rv-bar", `${bar.current.offsetHeight}px`);
    });
    observer.observe(frame);
    if (bar.current) observer.observe(bar.current);
    return () => observer.disconnect();
  });
  return width;
}

// The medium width of views.css, in rem: below it a frame is too narrow for two columns of code.
const MEDIUM = 56;
export const isWide = (width: number) =>
  width >= MEDIUM * parseFloat(getComputedStyle(document.documentElement).fontSize);

// ---------- the human's comments ----------

// The human's comments, per task, in the page only: no view state an agent's action can write, nothing recorded.
// A comment is a draft until a message the human sent after writing it carries its exact reference.
export type Comment = {
  id: number;
  source: string;
  scope: string;
  from: number;
  to: number;
  label: string;
  ref: string;
  quote: string[];
  text: string;
  after: number;
};
type Review = { comments: Comment[]; focus: { id: number; at: number } | null; latest: number };
const reviews = new Map<string, { value: Review; listeners: Set<() => void> }>();
let made = 0;

// The human's messages on this view's task, as the host recorded them, with the references each carries.
export type Sent = { id: number; at: string; body: string; refs: string[] };
function useSent(enabled: boolean) {
  const { dir, live, reviewReferences } = useView();
  const task = live.state?.tasks.find((t) => t.dir === dir)?.id;
  const messages = useLive(
    !enabled || reviewReferences || task === undefined ? null : () => live.read.taskMessages(task).catch(() => null),
    `messages:${task}`,
  );
  const mentions = useLive(
    enabled && reviewReferences ? () => live.read.mentions(reviewReferences).catch(() => null) : null,
    `review:${reviewReferences}`,
  );
  return useMemo(() => {
    const recorded = reviewReferences
      ? (mentions?.messages ?? []).filter((m) => m.author === null && m.kind === "message")
      : (messages ?? []).filter((m) => m.sender === null && m.kind === "message");
    return {
      unavailable: (reviewReferences ? mentions : messages) === null,
      sent: recorded.map((m): Sent => ({
        id: m.id,
        at: m.created_at,
        body: m.body,
        refs: [...new Set([...(m.body.match(refPattern) ?? []), ...(m.refs ? (JSON.parse(m.refs) as string[]) : [])])],
      })),
      latest: Math.max(0, ...(reviewReferences ? recorded : (messages ?? [])).map((m) => m.id)),
    };
  }, [mentions, messages, reviewReferences]);
}

export function useReview(dir: string, enabled = true) {
  const scope = useView().reviewScope ?? dir;
  if (!reviews.has(scope))
    reviews.set(scope, { value: { comments: [], focus: null, latest: 0 }, listeners: new Set() });
  const store = reviews.get(scope)!;
  const value = useSyncExternalStore(
    (listener) => (store.listeners.add(listener), () => void store.listeners.delete(listener)),
    () => store.value,
  );
  const { sent, latest, unavailable } = useSent(enabled);
  useEffect(() => {
    if (latest > store.value.latest) store.value = { ...store.value, latest };
  }, [latest]);
  const set = (change: (review: Review) => Review) => {
    store.value = change(store.value);
    store.listeners.forEach((listener) => listener());
  };
  const save = (comment: Omit<Comment, "id" | "after"> & { id?: number }) =>
    set((r) => ({
      ...r,
      comments: comment.id
        ? r.comments.map((c) =>
            c.id === comment.id ? { ...c, text: comment.text, after: Math.max(r.latest, latest, c.after) } : c,
          )
        : [...r.comments, { ...comment, id: ++made, after: Math.max(r.latest, latest) }],
    }));
  const remove = (id: number) => set((r) => ({ ...r, comments: r.comments.filter((c) => c.id !== id) }));
  const drafts = enabled ? value.comments.filter((c) => !sent.some((m) => sentComment(m, c))) : [];
  return { review: value, drafts, sent, set, save, remove, unavailable };
}

// The comment the strip asked to show, once per ask.
export function useFocus(review: Review, source: string, show: (comment: Comment) => void) {
  useEffect(() => {
    const comment = review.comments.find((c) => c.id === review.focus?.id);
    if (comment?.source === source) show(comment);
  }, [review.focus]);
}

// What the human sent about one place: each sent reference that starts with prefix, with the rest of it.
export type Placed = { id: number; ref: string; fragment: string; body: string };
export const sentAt = (sent: Sent[], prefix: string): Placed[] =>
  sent.flatMap((m) =>
    m.refs
      .filter((ref) => ref.startsWith(prefix))
      .map((ref) => ({ id: m.id, ref, fragment: ref.slice(prefix.length), body: m.body })),
  );
export const linesOf = (fragment: string) => {
  const m = /^L(\d+)-L(\d+)$/.exec(fragment);
  return m ? ([Number(m[1]), Number(m[2])] as const) : null;
};

// A numbered paragraph inside a comment is not another review item. Only
// split at a heading followed by a quote or an image-region heading.
function reviewBlocks(body: string) {
  return body.split(/(?:^|\n\n)\d+\. (?=[^\n]+(?:\n> | \d+×\d+ at \d+,\d+\n))/);
}
export function wordsOf(body: string, label: string) {
  const heading = `${label}\n`;
  const block = reviewBlocks(body).find((part) => part.startsWith(heading));
  if (!block) return "";
  return block
    .slice(heading.length)
    .replace(/^(?:> [^\n]*\n)+/, "")
    .trimEnd();
}

// The draft the strip offers: readable places and the human's words; each exact reference travels as a chip.
function commentBlock(c: Comment) {
  return [c.label, ...c.quote.map((line) => `> ${line}`), c.text].join("\n");
}
// A reused chip is not a receipt for a comment. Prefer retaining an edited
// draft when the composer wording differs from what we handed it.
function sentComment(message: Sent, comment: Comment) {
  if (message.id <= comment.after || !message.refs.includes(comment.ref)) return false;
  const block = commentBlock(comment);
  return reviewBlocks(message.body)
    .slice(1)
    .some((part) => part.trimEnd() === block);
}
export function draftOf(comments: Comment[]) {
  const parts = comments.map((c, i) => `${i + 1}. ${commentBlock(c)}`);
  return [`Review: ${comments.length} ${comments.length === 1 ? "comment" : "comments"}`, ...parts].join("\n\n");
}

// ---------- what hangs under a line ----------

export function Editor({
  label,
  initial,
  saveLabel = "Save",
  onSave,
  onCancel,
}: {
  label: string;
  initial: string;
  saveLabel?: string;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const save = () => text.trim() && onSave(text.trim());
  return (
    <div className="rv-editor rv-mine">
      <p className="rv-who">
        <HumanMark size="xs" />
        <b>you</b>
        <span>{label}</span>
      </p>
      <textarea
        autoFocus
        rows={2}
        value={text}
        aria-label={`Your comment on ${label}`}
        placeholder="Your comment"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            save();
          }
          if (e.key === "Escape") onCancel();
        }}
      />
      <p className="rv-editor-do">
        <button type="button" className="btn small primary" disabled={!text.trim()} onClick={save}>
          {saveLabel} <Kbd of={KEYS.view.save} />
        </button>
        <button type="button" className="btn small" onClick={onCancel}>
          Cancel <Kbd of={KEYS.anywhere.close} />
        </button>
      </p>
    </div>
  );
}

function Mine({ comment, onEdit, onRemove }: { comment: Comment; onEdit: () => void; onRemove: () => void }) {
  return (
    <div className="rv-mine" data-comment={comment.id}>
      <p className="rv-who">
        <HumanMark size="xs" />
        <b>you</b>
        <span>draft</span>
        <button className="link" onClick={onEdit}>
          edit
        </button>
        <button className="link" onClick={onRemove}>
          remove
        </button>
      </p>
      <p className="rv-words">{comment.text}</p>
    </div>
  );
}

// A comment the host recorded in a message: solid, and it opens the message; the agents' replies to it hang under it.
function SentNote({ id, words, replies = [] }: { id: number; words: string; replies?: Note[] }) {
  const { open } = useView();
  return (
    <div className="rv-sent" data-sent={id}>
      <p className="rv-who">
        <HumanMark size="xs" />
        <b>you</b>
        <button className="rv-seal" title={`Host record: message ${id}`} onClick={() => open(`message:${id}`)}>
          sent · m{id}
        </button>
      </p>
      {words && <p className="rv-words">{words}</p>}
      {replies.map((note, i) => (
        <AgentNote key={i} note={note} />
      ))}
    </div>
  );
}

export function AgentNote({ note, where }: { note: Note; where?: string }) {
  const { state } = useView().live;
  // Repository discussions are untrusted text, not workspace agents or authored view fences.
  const agent = note.external ? undefined : note.author;
  return (
    <div className="rv-note" style={agent ? agentStyle(state, agent) : undefined}>
      <p className="rv-who">
        {agent && <Mark {...(state ? { state } : {})} name={agent} size="xs" />}
        <b>{note.author ?? (note.external ? "Comment" : "agent")}</b>
        {where && <span>{where}</span>}
      </p>
      {note.external ? (
        <InertProse text={note.text} external className="rv-words" />
      ) : (
        <Words text={note.text} className="rv-words" />
      )}
    </div>
  );
}

// What the human can do with what they picked, printed with its keys.
export function PickActions({
  label,
  onComment,
  onAttach,
}: {
  label: string;
  onComment: () => void;
  onAttach: () => void;
}) {
  return (
    <span className="rv-pick">
      <span className="rv-picked">{label}</span>
      <button className="btn small" onClick={onComment}>
        Comment <Kbd of={KEYS.view.comment} />
      </button>
      <button className="btn small" onClick={onAttach}>
        Attach <Kbd of={KEYS.view.attach} />
      </button>
    </span>
  );
}

// A right-click in a picked range keeps it. Outside it, the clicked line becomes the new pick.
type PickedLines = { anchor: number; head: number };
export const lineInPick = (pick: PickedLines, line: number) =>
  line >= Math.min(pick.anchor, pick.head) && line <= Math.max(pick.anchor, pick.head);
export function contextPick(picked: PickedLines | null, line: number): PickedLines {
  return picked && lineInPick(picked, line) ? picked : { anchor: line, head: line };
}

export function lineMenuActions({
  ref,
  text,
  comment,
  attach,
}: {
  ref: string;
  text: string;
  comment: () => void;
  attach: () => void;
}) {
  return [
    { label: "Comment", run: comment },
    { label: "Attach", run: attach },
    { label: "Copy text", run: () => copyEvidence(text) },
    { label: "Copy reference", run: () => copyEvidence(ref) },
  ];
}

// A count of the human's comments on a place: hatched while drafts, solid once sent.
export function Counts({ drafts, sent }: { drafts: number; sent: number }) {
  return (
    <>
      {drafts > 0 && (
        <span className="rv-count" title={`${drafts} draft ${drafts === 1 ? "comment" : "comments"}, not sent`}>
          {drafts}
        </span>
      )}
      {sent > 0 && (
        <span className="rv-count sent" title={`${sent} sent ${sent === 1 ? "comment" : "comments"}`}>
          {sent}
        </span>
      )}
    </>
  );
}

export type Writing = { id?: number; text: string } | null;

// Notes, sent comments with the replies to them, and drafts that hang under one place, and the editor when the human
// writes there. A reply names the exact reference of the comment it answers.
export function Hanging({
  notes,
  replies = [],
  sent = [],
  comments,
  editing,
  label,
  onSave,
  onCancel,
  onEdit,
  onRemove,
}: {
  notes: Note[];
  replies?: Note[];
  sent?: { id: number; ref: string; words: string }[];
  comments: Comment[];
  editing: Writing | false;
  label: string;
  onSave: (text: string) => void;
  onCancel: () => void;
  onEdit: (comment: Comment) => void;
  onRemove: (id: number) => void;
}) {
  if (!notes.length && !sent.length && !comments.length && !editing) return null;
  return (
    <div className="rv-hang">
      {notes.map((note, i) => (
        <AgentNote key={i} note={note} />
      ))}
      {sent.map((s, i) => (
        <SentNote key={i} id={s.id} words={s.words} replies={replies.filter((note) => note.re === s.ref)} />
      ))}
      {comments.map((c) =>
        editing && editing.id === c.id ? (
          <Editor key={c.id} label={c.label} initial={c.text} onSave={onSave} onCancel={onCancel} />
        ) : (
          <Mine key={c.id} comment={c} onEdit={() => onEdit(c)} onRemove={() => onRemove(c.id)} />
        ),
      )}
      {editing && !editing.id && <Editor label={label} initial="" onSave={onSave} onCancel={onCancel} />}
    </div>
  );
}

export function PathName({ path }: { path: string }) {
  const cut = path.lastIndexOf("/") + 1;
  return (
    <span className="rv-path" title={path}>
      <span className="rv-dir">{path.slice(0, cut)}</span>
      <b>{path.slice(cut)}</b>
    </span>
  );
}
