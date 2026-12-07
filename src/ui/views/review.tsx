import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from "react";
import { useBoundProp } from "@json-render/react";
import type { z } from "zod";
import type { lineNote, review as schemas } from "../../instruments/components/review.ts";
import type { StoredEntry } from "../api.ts";
import { agentStyle, Mark } from "../marks.tsx";
import { Output, type LineSelection } from "../trajectory.tsx";
import { RefChip, Words } from "../words.tsx";
import { fileName, short, TaskImage } from "./evidence.tsx";
import { useLive, useView, useViewFile, within } from "./host.tsx";
import type { Renderers } from "./registry.tsx";

type Seg = { text: string; cls: string };
type Note = z.infer<typeof lineNote>;
type Side = "old" | "new";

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
  c: { re: /(\/\/.*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\[\s\S]|[^`\\])*`?)|(\b\d[\w.]*)|([A-Za-z_$][\w$]*)/g, keywords: C },
  hash: { re: /(#.*)|("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(\b\d[\w.]*)|([A-Za-z_][\w]*)/g, keywords: HASH },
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
const grammarOf = (path: string) => grammars[families[fileName(path).toLowerCase().split(".").pop()!]];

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

function overlay(segs: Seg[], from: number, to: number, cls: string): Seg[] {
  if (from >= to) return segs;
  const out: Seg[] = [];
  let at = 0;
  for (const s of segs) {
    const end = at + s.text.length;
    const a = Math.max(from, at);
    const b = Math.min(to, end);
    if (a >= b) out.push(s);
    else {
      if (a > at) out.push({ text: s.text.slice(0, a - at), cls: s.cls });
      out.push({ text: s.text.slice(a - at, b - at), cls: `${s.cls} ${cls}` });
      if (b < end) out.push({ text: s.text.slice(b - at), cls: s.cls });
    }
    at = end;
  }
  return out;
}

function found(segs: Seg[], text: string, query: string) {
  if (!query) return segs;
  const lower = text.toLowerCase();
  for (let at = lower.indexOf(query); at >= 0; at = lower.indexOf(query, at + query.length)) segs = overlay(segs, at, at + query.length, "hit");
  return segs;
}

const Segs = ({ segs }: { segs: Seg[] }) => segs.map((s, i) => (s.cls ? <span key={i} className={s.cls}>{s.text}</span> : s.text));

// The human's comments, per task, in the page only: no view state an agent's action can write, nothing recorded.
// They stay until the human removes them; the strip offers them to the composer as one draft.
export type Comment = { id: number; source: string; scope: string; from: number; to: number; label: string; ref: string; quote: string[]; text: string };
type Review = { comments: Comment[]; focus: { id: number; at: number } | null; drafted: boolean };
const reviews = new Map<string, { value: Review; listeners: Set<() => void> }>();
let made = 0;

function useReview(dir: string) {
  if (!reviews.has(dir)) reviews.set(dir, { value: { comments: [], focus: null, drafted: false }, listeners: new Set() });
  const store = reviews.get(dir)!;
  const value = useSyncExternalStore(
    (listener) => (store.listeners.add(listener), () => void store.listeners.delete(listener)),
    () => store.value,
  );
  const set = (change: (review: Review) => Review) => {
    store.value = change(store.value);
    store.listeners.forEach((listener) => listener());
  };
  const save = (comment: Omit<Comment, "id"> & { id?: number }) =>
    set((r) => ({
      ...r,
      drafted: false,
      comments: comment.id ? r.comments.map((c) => (c.id === comment.id ? { ...c, text: comment.text } : c)) : [...r.comments, { ...comment, id: ++made }],
    }));
  const remove = (id: number) => set((r) => ({ ...r, drafted: false, comments: r.comments.filter((c) => c.id !== id) }));
  return { review: value, set, save, remove };
}

// The comment the strip asked to show, once per ask.
function useFocus(dir: string, source: string, show: (comment: Comment) => void) {
  const { review } = useReview(dir);
  useEffect(() => {
    const comment = review.comments.find((c) => c.id === review.focus?.id);
    if (comment?.source === source) show(comment);
  }, [review.focus]);
}

function reveal(root: HTMLElement | null, selector: string) {
  requestAnimationFrame(() => root?.querySelector(selector)?.scrollIntoView({ block: "nearest" }));
}

const lineLabel = (from: number, to: number) => (from === to ? `${from}` : `${from}–${to}`);

function Editor({ label, initial, onSave, onCancel }: { label: string; initial: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  const save = () => text.trim() && onSave(text.trim());
  return (
    <div className="rv-editor rv-mine">
      <p className="rv-who">
        <span className="you-mark" />
        <b>you</b>
        <span>on {label} · a draft until you send it</span>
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
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            save();
          }
          if (e.key === "Escape") onCancel();
        }}
      />
      <p className="rv-editor-do">
        <button className="btn small primary" disabled={!text.trim()} onClick={save}>
          Save comment
        </button>
        <button className="btn small" onClick={onCancel}>
          Cancel
        </button>
        <span className="rv-keys">
          <span className="kbd">↵</span> save <span className="kbd">⇧↵</span> new line <span className="kbd">esc</span> cancel
        </span>
      </p>
    </div>
  );
}

function Mine({ comment, onEdit, onRemove }: { comment: Comment; onEdit: () => void; onRemove: () => void }) {
  return (
    <div className="rv-mine" data-comment={comment.id}>
      <p className="rv-who">
        <span className="you-mark" />
        <b>you</b>
        <span>draft · not sent</span>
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

function AgentNote({ note, where }: { note: Note; where?: string }) {
  const { state } = useView().live;
  return (
    <div className="rv-note" style={note.author ? agentStyle(state, note.author) : undefined}>
      <p className="rv-who">
        {note.author ? <Mark state={state} name={note.author} size="xs" /> : <span className="rv-agent" />}
        <b>{note.author ?? "agent"}</b>
        <span>{where ? `note on ${where}` : "note"}</span>
      </p>
      <Words text={note.text} className="rv-words" />
    </div>
  );
}

// What the human can do with the lines they picked, printed with its keys.
function PickActions({ label, onComment, onAttach }: { label: string; onComment: () => void; onAttach: () => void }) {
  return (
    <span className="rv-pick">
      <span className="rv-picked">{label}</span>
      <button className="btn small" onClick={onComment}>
        Comment <span className="kbd">c</span>
      </button>
      <button className="btn small" onClick={onAttach} title="Attach these lines to your message as an exact reference">
        Attach <span className="kbd">a</span>
      </button>
    </span>
  );
}

type Writing = { id?: number; text: string } | null;

// Comments and notes that hang under one line, and the editor when the human writes there.
function Hanging({
  notes,
  comments,
  editing,
  label,
  onSave,
  onCancel,
  onEdit,
  onRemove,
}: {
  notes: Note[];
  comments: Comment[];
  editing: Writing | false;
  label: string;
  onSave: (text: string) => void;
  onCancel: () => void;
  onEdit: (comment: Comment) => void;
  onRemove: (id: number) => void;
}) {
  if (!notes.length && !comments.length && !editing) return null;
  return (
    <div className="rv-hang">
      {notes.map((note, i) => (
        <AgentNote key={i} note={note} />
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

const keyOf = (event: KeyboardEvent) => ((event.target as HTMLElement).closest("textarea, input") || event.metaKey || event.ctrlKey || event.altKey ? "" : event.key);

// ---------- patches ----------

type Row = { kind: " " | "+" | "-"; text: string; old: number | null; new: number | null; at: number; marks?: [number, number][] };
type Hunk = { at: number; head: string; section: string; gap: number; rows: Row[] };
export type FilePatch = { path: string; from: string | null; status: "modified" | "added" | "deleted" | "renamed"; binary: boolean; facts: string[]; added: number; removed: number; hunks: Hunk[] };

const unquote = (path: string) => path.split("\t")[0].replace(/^"|"$/g, "");

// The words that differ between a removed line and the added line paired with it, by their longest common run of
// words; a pair with no word in common is a whole-line change and is not marked.
function mark(a: Row, b: Row) {
  const x = a.text.match(/\w+|\s+|[^\w\s]/g) ?? [];
  const y = b.text.match(/\w+|\s+|[^\w\s]/g) ?? [];
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  const xs = x.slice(head, x.length - tail);
  const ys = y.slice(head, y.length - tail);
  const common = Array.from({ length: xs.length + 1 }, () => new Array<number>(ys.length + 1).fill(0));
  for (let i = xs.length - 1; i >= 0; i--) for (let j = ys.length - 1; j >= 0; j--) common[i][j] = xs[i] === ys[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const same = [...x.slice(0, head), ...x.slice(x.length - tail)].some((w) => w.trim());
  const ra: [number, number][] = [];
  const rb: [number, number][] = [];
  const add = (r: [number, number][], from: number, length: number) => (r.at(-1)?.[1] === from ? (r.at(-1)![1] += length) : r.push([from, from + length]));
  let pa = x.slice(0, head).join("").length;
  let pb = pa;
  let matched = same;
  for (let i = 0, j = 0; i < xs.length || j < ys.length; ) {
    if (i < xs.length && j < ys.length && xs[i] === ys[j]) {
      matched ||= !!xs[i].trim();
      pa += xs[i++].length;
      pb += ys[j++].length;
    } else if (j >= ys.length || (i < xs.length && common[i + 1][j] >= common[i][j + 1])) {
      add(ra, pa, xs[i].length);
      pa += xs[i++].length;
    } else {
      add(rb, pb, ys[j].length);
      pb += ys[j++].length;
    }
  }
  if (!matched) return;
  a.marks = ra;
  b.marks = rb;
}

// Pairs each run of removed lines with the run of added lines after it: [old, new], either side empty.
function pairs(rows: Row[]) {
  const out: [Row | null, Row | null][] = [];
  for (let i = 0; i < rows.length; ) {
    if (rows[i].kind === " ") {
      out.push([rows[i], rows[i]]);
      i++;
      continue;
    }
    const removed: Row[] = [];
    const added: Row[] = [];
    while (rows[i]?.kind === "-") removed.push(rows[i++]);
    while (rows[i]?.kind === "+") added.push(rows[i++]);
    for (let k = 0; k < Math.max(removed.length, added.length); k++) out.push([removed[k] ?? null, added[k] ?? null]);
  }
  return out;
}

export function parsePatch(text: string): FilePatch[] {
  const files: FilePatch[] = [];
  let file: FilePatch | undefined;
  let hunk: Hunk | undefined;
  let minus = false;
  let left = 0;
  let right = 0;
  let o = 0;
  let n = 0;
  let end = 1;
  const start = (path: string) => {
    file = { path, from: null, status: "modified", binary: false, facts: [], added: 0, removed: 0, hunks: [] };
    files.push(file);
    hunk = undefined;
    minus = false;
    end = 1;
  };
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  lines.forEach((raw, i) => {
    const line = raw.replace(/\r$/, "");
    const at = i + 1;
    if (hunk && file && (left > 0 || right > 0)) {
      const kind = line[0] ?? " ";
      if (kind === "+" && right > 0) return void (hunk.rows.push({ kind, text: line.slice(1), old: null, new: n++, at }), right--, file.added++);
      if (kind === "-" && left > 0) return void (hunk.rows.push({ kind, text: line.slice(1), old: o++, new: null, at }), left--, file.removed++);
      if (kind === " " && left > 0 && right > 0) return void (hunk.rows.push({ kind, text: line.slice(1), old: o++, new: n++, at }), left--, right--);
      if (kind !== "\\") left = right = 0;
    }
    if (line.startsWith("\\")) return;
    let m: RegExpExecArray | null;
    if ((m = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/.exec(line))) return start(m[2]);
    if (line.startsWith("--- ")) {
      if (!file || file.hunks.length || minus) start(unquote(line.slice(4)).replace(/^a\//, ""));
      minus = true;
      if (unquote(line.slice(4)) === "/dev/null") file!.status = "added";
      return;
    }
    if (!file) return;
    if (line.startsWith("+++ ")) {
      const path = unquote(line.slice(4));
      if (path === "/dev/null") file.status = "deleted";
      else file.path = path.replace(/^b\//, "");
      return;
    }
    if ((m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line))) {
      o = Number(m[1]);
      n = Number(m[3]);
      left = m[2] === undefined ? 1 : Number(m[2]);
      right = m[4] === undefined ? 1 : Number(m[4]);
      const first = left ? o : o + 1;
      hunk = { at, head: line.slice(0, line.indexOf("@@", 2) + 2), section: m[5], gap: Math.max(0, first - end), rows: [] };
      end = first + left;
      file.hunks.push(hunk);
      return;
    }
    if (line.startsWith("new file mode")) file.status = "added";
    else if (line.startsWith("deleted file mode")) file.status = "deleted";
    else if (line.startsWith("rename from ")) (file.from = line.slice(12)), (file.status = "renamed");
    else if (line.startsWith("rename to ")) file.path = line.slice(10);
    else if (line.startsWith("similarity index ")) file.facts.push(`${line.slice(17)} similar`);
    else if (line.startsWith("old mode ")) file.facts.push(`mode ${line.slice(9)}`);
    else if (line.startsWith("new mode ")) file.facts.push(`→ ${line.slice(9)}`);
    else if (line.startsWith("Binary files") || line === "GIT binary patch") file.binary = true;
  });
  for (const f of files)
    for (const h of f.hunks)
      for (const [a, b] of pairs(h.rows)) if (a && b && a !== b) mark(a, b);
  return files;
}

type Pick = { file: string; side: Side; anchor: number; head: number };
const spanOf = (p: Pick) => [Math.min(p.anchor, p.head), Math.max(p.anchor, p.head)] as const;
const rowsOf = (f: FilePatch) => f.hunks.flatMap((h) => h.rows);
const firstChange = (rows: Row[]) => rows.find((r) => r.kind !== " ") ?? rows[0];
const sideOf = (r: Row): Side => (r.new === null ? "old" : "new");
const STATUS = { modified: "", added: "new file", deleted: "deleted", renamed: "renamed" };

function PathName({ path }: { path: string }) {
  const cut = path.lastIndexOf("/") + 1;
  return (
    <span className="rv-path" title={path}>
      <span className="rv-dir">{path.slice(0, cut)}</span>
      <b>{path.slice(cut)}</b>
    </span>
  );
}

function Diff({ path, file, setFile, annotations, layout }: { path: string; file: string | null; setFile: (path: string) => void; annotations: (Note & { path: string; side?: Side })[]; layout: "unified" | "split" }) {
  const { dir, attach } = useView();
  const abs = within(dir, path);
  const patch = useViewFile(abs);
  const files = useMemo(() => (patch?.ok ? parsePatch(patch.text) : []), [patch?.text]);
  const source = useMemo(() => (patch?.ok ? patch.text.split("\n") : []), [patch?.text]);
  const [split, setSplit] = useState(layout === "split");
  const [wrap, setWrap] = useState(false);
  const [picked, setPicked] = useState<Pick | null>(null);
  const [writing, setWriting] = useState<Writing>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const { review, save, remove } = useReview(dir);
  const root = useRef<HTMLElement>(null);
  useEffect(() => setPicked(null), [patch?.revision]);
  useFocus(dir, abs, (c) => {
    const [target, side] = c.scope.split("\n");
    if (file && file !== target) setFile(target);
    setClosed((s) => new Set([...s].filter((p) => p !== target)));
    setPicked({ file: target, side: side as Side, anchor: c.from, head: c.to });
    requestAnimationFrame(() => root.current?.querySelector(`[data-comment="${c.id}"]`)?.scrollIntoView({ block: "center" }));
  });
  if (!patch) return null;
  if (!patch.ok) return <p className="view-error">{patch.text}</p>;

  const shown = files.some((f) => f.path === file) ? files.filter((f) => f.path === file) : files;
  const pickedFile = picked && files.find((f) => f.path === picked.file);
  const [from, to] = picked ? spanOf(picked) : [0, 0];
  const chosen = pickedFile ? rowsOf(pickedFile).filter((r) => r[picked!.side] !== null && r[picked!.side]! >= from && r[picked!.side]! <= to) : [];
  const atFrom = Math.min(...chosen.map((r) => r.at));
  const atTo = Math.max(...chosen.map((r) => r.at));
  const label = picked ? `${picked.file}:${lineLabel(from, to)}${picked.side === "old" ? " (old)" : ""}` : "";
  const ref = `file:${abs}@${patch.revision}#L${atFrom}-L${atTo}`;
  const totals = files.reduce((t, f) => [t[0] + f.added, t[1] + f.removed], [0, 0]);

  const go = (next: Pick) => {
    setPicked(next);
    setWriting(null);
    setClosed((s) => new Set([...s].filter((p) => p !== next.file)));
    reveal(root.current, "[data-head]");
  };
  const pickRow = (f: FilePatch, r: Row, side: Side = sideOf(r)) => go({ file: f.path, side, anchor: r[side]!, head: r[side]! });
  const click = (f: FilePatch, side: Side, line: number, extend: boolean) => {
    if (extend && picked?.file === f.path && picked.side === side) setPicked({ ...picked, head: line });
    else setPicked(picked?.file === f.path && picked.side === side && picked.anchor === line && picked.head === line ? null : { file: f.path, side, anchor: line, head: line });
    setWriting(null);
  };
  const move = (step: number, extend: boolean) => {
    if (!picked || !pickedFile) return shown[0] && pickRow(shown[0], firstChange(rowsOf(shown[0])));
    const lines = rowsOf(pickedFile).map((r) => r[picked.side]).filter((x): x is number => x !== null);
    const next = lines[lines.indexOf(picked.head) + step];
    if (next !== undefined) go({ ...picked, anchor: extend ? picked.anchor : next, head: next });
  };
  const hunks = shown.flatMap((f) => f.hunks.map((h) => ({ f, h })));
  const hunkStep = (step: number) => {
    const at = picked ? hunks.findIndex(({ f, h }) => f.path === picked.file && h.rows.some((r) => r[picked.side] === picked.head)) : -1;
    const next = hunks[at < 0 ? (step > 0 ? 0 : hunks.length - 1) : at + step];
    if (next) pickRow(next.f, firstChange(next.h.rows));
  };
  const fileStep = (step: number) => {
    const at = files.findIndex((f) => f.path === (picked?.file ?? shown[0]?.path));
    const next = files[at < 0 ? 0 : at + step];
    if (!next) return;
    if (file) setFile(next.path);
    const rows = rowsOf(next);
    if (rows.length) pickRow(next, firstChange(rows));
    else reveal(root.current, `[data-file="${CSS.escape(next.path)}"]`);
  };
  const comment = () => picked && chosen.length && setWriting({ text: "" });
  const attachPick = () => picked && chosen.length && attach(ref);
  const onKey = (event: KeyboardEvent) => {
    const act = {
      j: () => hunkStep(1),
      k: () => hunkStep(-1),
      n: () => fileStep(1),
      p: () => fileStep(-1),
      ArrowDown: () => move(1, event.shiftKey),
      ArrowUp: () => move(-1, event.shiftKey),
      c: comment,
      a: attachPick,
      s: () => setSplit(!split),
      w: () => setWrap(!wrap),
      Escape: () => (writing ? setWriting(null) : setPicked(null)),
    }[keyOf(event)];
    if (!act) return;
    event.preventDefault();
    act();
  };

  const saveAt = (text: string) => {
    if (!picked) return;
    if (writing?.id) save({ ...review.comments.find((c) => c.id === writing.id)!, text });
    else save({ source: abs, scope: `${picked.file}\n${picked.side}`, from, to, label, ref, quote: source.slice(atFrom - 1, atTo), text });
    setWriting(null);
    root.current?.focus();
  };
  const hang = (f: FilePatch, side: Side, line: number | null, placed: Set<Note>) => {
    if (line === null) return null;
    const notes = annotations.filter((a) => a.path === f.path && (a.side ?? "new") === side && a.line === line);
    notes.forEach((note) => placed.add(note));
    const comments = review.comments.filter((c) => c.source === abs && c.scope === `${f.path}\n${side}` && c.to === line);
    const here = picked?.file === f.path && picked.side === side && to === line;
    const editing = writing && (writing.id ? comments.some((c) => c.id === writing.id) && writing : here && writing);
    return (
      <Hanging
        notes={notes}
        comments={comments}
        editing={editing ?? false}
        label={label}
        onSave={saveAt}
        onCancel={() => (setWriting(null), root.current?.focus())}
        onEdit={(c) => (setPicked({ file: f.path, side, anchor: c.from, head: c.to }), setWriting({ id: c.id, text: c.text }))}
        onRemove={remove}
      />
    );
  };
  const inPick = (f: FilePatch, r: Row) => picked?.file === f.path && r.at >= atFrom && r.at <= atTo;
  const onSide = (f: FilePatch, r: Row | null, side: Side) => !!r && picked?.file === f.path && picked.side === side && r[side] !== null && r[side]! >= from && r[side]! <= to;
  const isHead = (f: FilePatch, r: Row | null, side: Side) => !!r && picked?.file === f.path && picked.side === side && r[side] === picked.head;
  const lang = (f: FilePatch, text: string, r: Row) => {
    const segs = paint(text, f.path)[0] ?? [];
    return (r.marks ?? []).reduce((all, [from, to]) => overlay(all, from, to, "chg"), segs);
  };
  const ln = (f: FilePatch, r: Row | null, side: Side) =>
    r && r[side] !== null ? (
      <button className="d-ln" aria-label={`${side} line ${r[side]}`} data-head={isHead(f, r, side) || undefined} onClick={(e) => click(f, side, r[side]!, e.shiftKey)}>
        {r[side]}
      </button>
    ) : (
      <span className="d-ln" />
    );
  const sign = (r: Row | null) => <span className="d-sign">{r?.kind === "+" ? "+" : r?.kind === "-" ? "−" : ""}</span>;

  const body = (f: FilePatch) => {
    const placed = new Set<Note>();
    const rows = f.hunks.map((h, hi) => (
      <div key={hi} className="d-hunk">
        <p className="d-hunk-head">
          {h.gap > 0 && <span className="d-fold">{h.gap} unchanged {h.gap === 1 ? "line" : "lines"}</span>}
          <span className="d-range">{h.head}</span>
          {h.section && <span className="d-section">{h.section}</span>}
        </p>
        {split
          ? pairs(h.rows).map(([a, b], i) => (
              <div key={i} className="d-pair">
                <div className="d-row" data-kind={a?.kind ?? "none"} aria-selected={onSide(f, a, "old")}>
                  {ln(f, a, "old")}
                  {sign(a)}
                  <code className="d-code">{a && <Segs segs={lang(f, a.text, a)} />}</code>
                </div>
                <div className="d-row" data-kind={b?.kind ?? "none"} aria-selected={onSide(f, b, "new")}>
                  {ln(f, b, "new")}
                  {sign(b)}
                  <code className="d-code">{b && <Segs segs={lang(f, b.text, b)} />}</code>
                </div>
                <div className="d-at-old">{hang(f, "old", a?.old ?? null, placed)}</div>
                <div className="d-at-new">{hang(f, "new", b?.new ?? null, placed)}</div>
              </div>
            ))
          : h.rows.map((r) => (
              <div key={r.at} className="d-line">
                <div className="d-row" data-kind={r.kind} aria-selected={inPick(f, r)}>
                  {ln(f, r, "old")}
                  {ln(f, r, "new")}
                  {sign(r)}
                  <code className="d-code">
                    <Segs segs={lang(f, r.text, r)} />
                  </code>
                </div>
                {hang(f, "old", r.kind === "-" ? r.old : null, placed)}
                {hang(f, "new", r.new, placed)}
              </div>
            ))}
      </div>
    ));
    const unplaced = annotations.filter((a) => a.path === f.path && !placed.has(a));
    return (
      <>
        {rows}
        {unplaced.map((note, i) => (
          <AgentNote key={i} note={note} where={`${note.side === "old" ? "old " : ""}line ${note.line}, not in this patch`} />
        ))}
      </>
    );
  };

  return (
    <figure ref={root} className={`rv-diff${split ? " d-split" : ""}${wrap || split ? " wrap" : ""}`} tabIndex={0} onKeyDown={onKey} aria-label={`Changes in ${fileName(path)}`}>
      <figcaption className="rv-bar">
        <span className="rv-src" title={`${abs}\n${patch.revision}`}>
          {fileName(path)} @ {short(patch.revision)}
        </span>
        <span className="rv-fact">
          {files.length} {files.length === 1 ? "file" : "files"} <span className="d-add">+{totals[0]}</span> <span className="d-del">−{totals[1]}</span>
        </span>
        {picked && chosen.length ? (
          <PickActions label={label} onComment={comment} onAttach={attachPick} />
        ) : (
          <span className="rv-keys">
            pick a line number, ⇧ extends · <span className="kbd">j</span>
            <span className="kbd">k</span> hunk <span className="kbd">n</span>
            <span className="kbd">p</span> file <span className="kbd">↑</span>
            <span className="kbd">↓</span> line
          </span>
        )}
        <span className="rv-tools">
          <span className="rv-switch" role="radiogroup" aria-label="Layout">
            <button role="radio" aria-checked={!split} onClick={() => setSplit(false)}>
              Unified
            </button>
            <button role="radio" aria-checked={split} onClick={() => setSplit(true)}>
              Split
            </button>
          </span>
          <button className="rv-toggle" role="switch" aria-checked={wrap || split} disabled={split} onClick={() => setWrap(!wrap)}>
            wrap
          </button>
        </span>
      </figcaption>
      {!files.length && <p className="rv-empty">This patch changes nothing.</p>}
      {shown.map((f) => {
        const open = !closed.has(f.path);
        const mine = review.comments.filter((c) => c.source === abs && c.scope.startsWith(`${f.path}\n`)).length;
        return (
          <section key={f.path} className="d-file" data-file={f.path}>
            <header className="d-file-head">
              <button
                className="d-toggle"
                aria-expanded={open}
                aria-label={`${open ? "Fold" : "Open"} ${f.path}`}
                onClick={() => setClosed((s) => (s.has(f.path) ? new Set([...s].filter((p) => p !== f.path)) : new Set([...s, f.path])))}
              />
              <PathName path={f.path} />
              {f.status !== "modified" && <span className="d-status">{f.status === "renamed" ? `renamed from ${f.from}` : STATUS[f.status]}</span>}
              {f.binary && <span className="d-status">binary</span>}
              {f.facts.length > 0 && <span className="d-status">{f.facts.join(" ")}</span>}
              <span className="d-counts">
                <span className="d-add">+{f.added}</span> <span className="d-del">−{f.removed}</span>
              </span>
              {mine > 0 && <span className="rv-count">{mine}</span>}
            </header>
            {open && (
              <div className="d-body">
                {f.binary ? (
                  <p className="rv-empty">Binary file; the patch does not show its contents.</p>
                ) : !f.hunks.length ? (
                  <p className="rv-empty">{f.status === "renamed" ? "Renamed; the contents are unchanged." : "No line changes."}</p>
                ) : (
                  <div className="d-scroll">{body(f)}</div>
                )}
              </div>
            )}
          </section>
        );
      })}
    </figure>
  );
}

// ---------- a file ----------

export function Code({ path, annotations = [] }: { path: string; annotations?: Note[] }) {
  const { dir, attach } = useView();
  const abs = within(dir, path);
  const file = useViewFile(abs);
  const painted = useMemo(() => (file?.ok ? paint(file.text.replace(/\n$/, ""), path) : []), [file?.text]);
  const text = useMemo(() => (file?.ok ? file.text.replace(/\n$/, "").split("\n") : []), [file?.text]);
  const [picked, setPicked] = useState<{ anchor: number; head: number } | null>(null);
  const [writing, setWriting] = useState<Writing>(null);
  const [wrap, setWrap] = useState(false);
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(-1);
  const { review, save, remove } = useReview(dir);
  const root = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => setPicked(null), [file?.revision]);
  useFocus(dir, abs, (c) => {
    setPicked({ anchor: c.from, head: c.to });
    requestAnimationFrame(() => root.current?.querySelector(`[data-comment="${c.id}"]`)?.scrollIntoView({ block: "center" }));
  });
  if (!file) return null;
  if (!file.ok) return <p className="view-error">{file.text}</p>;
  const [from, to] = picked ? [Math.min(picked.anchor, picked.head), Math.max(picked.anchor, picked.head)] : [0, 0];
  const label = `${path}:${lineLabel(from, to)}`;
  const ref = `file:${abs}@${file.revision}#L${from}-L${to}`;
  const needle = query.startsWith(":") ? "" : query.toLowerCase();
  const hits = needle ? text.flatMap((line, i) => (line.toLowerCase().includes(needle) ? [i + 1] : [])) : [];
  const go = (line: number, extend = false) => {
    const next = Math.min(text.length, Math.max(1, line));
    setPicked(extend && picked ? { ...picked, head: next } : { anchor: next, head: next });
    setWriting(null);
    reveal(root.current, "[data-head]");
  };
  const comment = () => picked && setWriting({ text: "" });
  const onKey = (event: KeyboardEvent) => {
    const act = {
      ArrowDown: () => go(picked ? picked.head + 1 : 1, event.shiftKey),
      ArrowUp: () => go(picked ? picked.head - 1 : 1, event.shiftKey),
      c: comment,
      a: () => picked && attach(ref),
      w: () => setWrap(!wrap),
      "/": () => search.current?.focus(),
      Escape: () => (writing ? setWriting(null) : setPicked(null)),
    }[keyOf(event)];
    if (!act) return;
    event.preventDefault();
    act();
  };
  const onSearch = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") return root.current?.focus();
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (query.startsWith(":")) return go(Number(query.slice(1)) || 1), root.current?.focus();
    if (!hits.length) return;
    const next = (Math.max(hit, 0) + (hit < 0 ? 0 : event.shiftKey ? hits.length - 1 : 1)) % hits.length;
    setHit(next);
    go(hits[next]);
  };
  const saveAt = (words: string) => {
    if (writing?.id) save({ ...review.comments.find((c) => c.id === writing.id)!, text: words });
    else save({ source: abs, scope: "", from, to, label, ref, quote: text.slice(from - 1, to), text: words });
    setWriting(null);
    root.current?.focus();
  };
  return (
    <figure ref={root} className={`rv-code${wrap ? " wrap" : ""}`} tabIndex={0} onKeyDown={onKey} aria-label={`${path}, ${text.length} lines`}>
      <figcaption className="rv-bar">
        <PathName path={path} />
        <span className="rv-fact" title={file.revision}>
          @ {short(file.revision)} · {text.length} lines
        </span>
        {picked ? (
          <PickActions label={label} onComment={comment} onAttach={() => attach(ref)} />
        ) : (
          <span className="rv-keys">
            pick a line number, ⇧ extends · <span className="kbd">↑</span>
            <span className="kbd">↓</span> line <span className="kbd">/</span> find
          </span>
        )}
        <span className="rv-tools">
          <label className="rv-find">
            <input
              ref={search}
              value={query}
              placeholder="find, or :line"
              aria-label={`Find in ${path}, or :line to go to a line`}
              onChange={(e) => (setQuery(e.target.value), setHit(-1))}
              onKeyDown={onSearch}
            />
            {needle && <span className="rv-fact">{!hits.length ? "none" : hit < 0 ? `${hits.length} found` : `${hit + 1} of ${hits.length}`}</span>}
          </label>
          <button className="rv-toggle" role="switch" aria-checked={wrap} onClick={() => setWrap(!wrap)}>
            wrap
          </button>
        </span>
      </figcaption>
      <div className="d-scroll">
        {painted.map((segs, i) => {
          const n = i + 1;
          const comments = review.comments.filter((c) => c.source === abs && c.to === n);
          const editing = writing && (writing.id ? comments.some((c) => c.id === writing.id) && writing : to === n && writing);
          return (
            <div key={n} className="d-line">
              <div className="d-row" aria-selected={n >= from && n <= to}>
                <button className="d-ln" aria-label={`line ${n}`} data-head={picked?.head === n || undefined} onClick={(e) => (e.shiftKey && picked ? go(n, true) : picked?.anchor === n && picked.head === n ? setPicked(null) : go(n))}>
                  {n}
                </button>
                <code className="d-code">
                  <Segs segs={found(segs, text[i], needle)} />
                </code>
              </div>
              <Hanging
                notes={annotations.filter((a) => a.line === n)}
                comments={comments}
                editing={editing ?? false}
                label={label}
                onSave={saveAt}
                onCancel={() => (setWriting(null), root.current?.focus())}
                onEdit={(c) => (setPicked({ anchor: c.from, head: c.to }), setWriting({ id: c.id, text: c.text }))}
                onRemove={remove}
              />
            </div>
          );
        })}
      </div>
    </figure>
  );
}

// ---------- the review strip ----------

function draftOf(comments: Comment[]) {
  const parts = comments.map((c, i) => [`${i + 1}. ${c.label} ${c.ref}`, ...c.quote.map((line) => `> ${line}`), c.text].join("\n"));
  return [`Review: ${comments.length} ${comments.length === 1 ? "comment" : "comments"}`, ...parts].join("\n\n");
}

function ReviewStrip() {
  const { dir, draft } = useView();
  const { review, set, remove } = useReview(dir);
  const count = review.comments.length;
  return (
    <section className="rv-strip" aria-label="Your review">
      <header className="rv-strip-head">
        <span className="label">Your review</span>
        <span className="rv-fact">{count ? `${count} ${count === 1 ? "comment" : "comments"} · drafts, not sent` : "no comments"}</span>
      </header>
      {count ? (
        <ol className="rv-list">
          {review.comments.map((c) => (
            <li key={c.id}>
              <button className="rv-jump" onClick={() => set((r) => ({ ...r, focus: { id: c.id, at: Date.now() } }))} title={c.ref}>
                <span className="rv-at">{c.label}</span>
                <span className="rv-text">{c.text}</span>
              </button>
              <button className="rv-remove" aria-label={`Remove your comment on ${c.label}`} onClick={() => remove(c.id)}>
                ×
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="rv-says">
          Pick lines in a diff, file or output and press <span className="kbd">c</span> to comment.
        </p>
      )}
      <button
        className="btn primary"
        disabled={!count}
        onClick={() => {
          draft(draftOf(review.comments));
          set((r) => ({ ...r, drafted: true }));
        }}
      >
        Draft review
      </button>
      <p className="rv-says">{review.drafted ? "In the composer as one message. Only your Send records it." : "Draft review puts every comment in the composer as one message, with its exact lines. Only your Send records it."}</p>
    </section>
  );
}

// ---------- a file list ----------

type Listed = { path: string; added?: number; removed?: number; status?: string };

function Files({ items, source, selected, onSelect }: { items: Listed[]; source: string; selected: string | null; onSelect: (path: string | null) => void }) {
  const { dir } = useView();
  const { review } = useReview(dir);
  const folders = new Map<string, Listed[]>();
  for (const item of items) {
    const folder = item.path.slice(0, item.path.lastIndexOf("/") + 1);
    folders.set(folder, [...(folders.get(folder) ?? []), item]);
  }
  const order = [null, ...[...folders.values()].flat().map((i) => i.path)];
  const step = (event: KeyboardEvent) => {
    const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = order[order.indexOf(selected) + delta];
    if (next !== undefined) onSelect(next);
  };
  const sum = (key: "added" | "removed") => items.reduce((t, i) => t + (i[key] ?? 0), 0);
  const counts = (added?: number, removed?: number) => (
    <span className="d-counts">
      {added !== undefined && <span className="d-add">+{added}</span>} {removed !== undefined && <span className="d-del">−{removed}</span>}
    </span>
  );
  return (
    <div className="rv-files" role="listbox" aria-label="Changed files" tabIndex={0} onKeyDown={step}>
      <div role="option" aria-selected={selected === null} className="rv-file all" onClick={() => onSelect(null)}>
        <span>All files</span>
        <span className="rv-fact">{items.length}</span>
        {counts(sum("added"), sum("removed"))}
      </div>
      {[...folders].map(([folder, list]) => (
        <div key={folder} className="rv-folder">
          {folder && <p className="rv-dir">{folder}</p>}
          {list.map((item) => {
            const mine = review.comments.filter((c) => c.source === source && c.scope.startsWith(`${item.path}\n`)).length;
            return (
              <div key={item.path} role="option" aria-selected={selected === item.path} className="rv-file" title={item.path} onClick={() => onSelect(item.path)}>
                <span className="rv-name">{fileName(item.path)}</span>
                {item.status && <span className="d-status">{item.status}</span>}
                {mine > 0 && <span className="rv-count">{mine}</span>}
                {counts(item.added, item.removed)}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function PatchFiles({ patch, selected, onSelect }: { patch: string; selected: string | null; onSelect: (path: string | null) => void }) {
  const file = useViewFile(patch);
  const files = useMemo(() => (file?.ok ? parsePatch(file.text) : []), [file?.text]);
  if (!file) return null;
  if (!file.ok) return <p className="view-error">{file.text}</p>;
  return <Files items={files.map((f) => ({ path: f.path, added: f.added, removed: f.removed, status: f.binary ? "binary" : STATUS[f.status] || undefined }))} source={patch} selected={selected} onSelect={onSelect} />;
}

// ---------- a command's output ----------

type Found = { error: string } | StoredEntry[];

function CommandOutput({ agent, command }: { agent: string; command: number }) {
  const { dir, attach, open, live } = useView();
  const entries = useLive<Found>(() => live.read.entries(agent).catch((error: Error) => ({ error: error.message })), `entries:${agent}`);
  const [selection, select] = useState<LineSelection | null>(null);
  const [writing, setWriting] = useState<Writing>(null);
  const { review, save, remove } = useReview(dir);
  const root = useRef<HTMLElement>(null);
  const source = `command:${agent}/${command}`;
  useFocus(dir, source, (c) => root.current?.scrollIntoView({ block: "nearest" }));
  if (!entries) return null;
  if ("error" in entries) return <p className="view-error">{entries.error}</p>;
  const result = entries.find((e) => (e.entry as any).message?.role === "toolResult" && (e.entry as any).message.details?.command === command);
  if (!result) return <p className="view-error">{agent} has no recorded command {command}.</p>;
  const message = (result.entry as any).message;
  const details = message.details as { stdout: string; stderr: string; exitCode: number | null; state: string };
  const call = entries.flatMap((e) => ((e.entry as any).message?.content ?? []) as any[]).find((b) => b?.type === "toolCall" && b.id === message.toolCallId);
  const entry = result.entry.id;
  const ref = selection && `entry:${agent}/${entry}#${selection.stream}:L${selection.from}-L${selection.to}`;
  const label = selection ? `${agent} command ${command} · ${selection.stream} ${lineLabel(selection.from, selection.to)}` : "";
  const end = { ok: details.exitCode === 0, label: details.exitCode === null ? details.state : `exit ${details.exitCode}` };
  const comments = review.comments.filter((c) => c.source === source);
  const onKey = (event: KeyboardEvent) => {
    const act = { c: () => selection && setWriting({ text: "" }), a: () => ref && attach(ref) }[keyOf(event)];
    if (!act) return;
    event.preventDefault();
    act();
  };
  const saveAt = (text: string) => {
    if (writing?.id) save({ ...comments.find((c) => c.id === writing.id)!, text });
    else if (selection && ref) {
      const lines = (selection.stream === "stderr" ? details.stderr : details.stdout).replace(/\n$/, "").split("\n");
      save({ source, scope: selection.stream, from: selection.from, to: selection.to, label, ref, quote: lines.slice(selection.from - 1, selection.to), text });
    }
    setWriting(null);
    root.current?.focus();
  };
  const selecting = { selection, select };
  return (
    <figure ref={root} className="rv-output" tabIndex={-1} onKeyDown={onKey}>
      <figcaption className="tool-line">
        <span className="dot" />
        <span className="verb">Ran</span>
        <code className="cmd">{call?.arguments?.command ?? `command ${command}`}</code>
        <span className={`exit${end.ok ? "" : " bad"}`}>{end.label}</span>
        <span>command {command}</span>
        <button className="link" onClick={() => open(`entry:${agent}/${entry}`)}>
          {agent}'s record
        </button>
      </figcaption>
      <div className="outputs">
        {details.stdout && <Output value={details.stdout} kind="stdout" entry={entry} selecting={selecting} end={details.stderr ? undefined : end} />}
        {details.stderr && <Output value={details.stderr} kind="stderr" entry={entry} selecting={selecting} end={end} />}
        {!details.stdout && !details.stderr && <p className="rv-empty">No output.</p>}
      </div>
      {selection ? <PickActions label={label} onComment={() => setWriting({ text: "" })} onAttach={() => attach(ref!)} /> : <p className="rv-hint">select lines to comment on or attach them</p>}
      <Hanging
        notes={[]}
        comments={comments}
        editing={writing ?? false}
        label={label}
        onSave={saveAt}
        onCancel={() => setWriting(null)}
        onEdit={(c) => setWriting({ id: c.id, text: c.text })}
        onRemove={remove}
      />
    </figure>
  );
}

// ---------- tests ----------

type Suite = z.infer<typeof schemas.TestResults.props>["suites"][number];

const duration = (ms: number) => (ms < 10 ? `${ms.toFixed(2)}ms` : ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

function SuiteView({ suite }: { suite: Suite }) {
  const [open, setOpen] = useState(false);
  const failed = suite.cases.filter((c) => c.status === "fail");
  const rest = suite.cases.filter((c) => c.status !== "fail");
  const row = (c: Suite["cases"][number], i: number) => (
    <div key={i} className="rv-case" data-status={c.status}>
      <p className="rv-case-line">
        <span className="rv-status">{c.status}</span>
        <span className="rv-case-name">{c.name}</span>
        {c.ms !== undefined && <span className="rv-fact">{duration(c.ms)}</span>}
        {c.ref && <RefChip value={c.ref} />}
      </p>
      {c.failure && <Output value={c.failure} head />}
    </div>
  );
  return (
    <div className="rv-suite">
      <p className="rv-suite-head">
        <b>{suite.name}</b>
        <span className="rv-fact">
          {suite.cases.length} {suite.cases.length === 1 ? "case" : "cases"}
          {failed.length > 0 && <span className="rv-failed"> · {failed.length} failed</span>}
        </span>
      </p>
      {failed.map(row)}
      {rest.length > 0 &&
        (open ? (
          rest.map(row)
        ) : (
          <button className="rv-more" onClick={() => setOpen(true)}>
            {[["pass", "passed"], ["skip", "skipped"]].map(([s, w]) => rest.filter((c) => c.status === s).length && `${rest.filter((c) => c.status === s).length} ${w}`).filter(Boolean).join(" · ")} · show
          </button>
        ))}
    </div>
  );
}

function Tests({ suites }: { suites: Suite[] }) {
  const cases = suites.flatMap((s) => s.cases);
  const count = (status: string) => cases.filter((c) => c.status === status).length;
  const total = cases.reduce((t, c) => t + (c.ms ?? 0), 0);
  return (
    <section className="rv-tests" aria-label="Test results">
      <p className="rv-tests-sum">
        <span>
          <b>{count("pass")}</b> passed
        </span>
        <span className={count("fail") ? "rv-failed" : ""}>
          <b>{count("fail")}</b> failed
        </span>
        {count("skip") > 0 && (
          <span>
            <b>{count("skip")}</b> skipped
          </span>
        )}
        {total > 0 && <span>{duration(total)}</span>}
        <span className="rv-fact">as the agent reports</span>
      </p>
      {suites.map((s, i) => (
        <SuiteView key={i} suite={s} />
      ))}
    </section>
  );
}

// ---------- images ----------

function Compare({ before, after, layout }: { before: string; after: string; layout: "side" | "slider" }) {
  const { dir } = useView();
  const [mode, setMode] = useState(layout);
  const [at, setAt] = useState(50);
  const frame = (path: string, word: string) => (
    <figure className="rv-shot">
      <div className="image-frame">
        <TaskImage path={within(dir, path)} />
      </div>
      <figcaption>
        <span className="label">{word}</span> {path}
      </figcaption>
    </figure>
  );
  return (
    <figure className="rv-compare">
      <figcaption className="rv-bar">
        <span className="rv-src">
          {fileName(before)} → {fileName(after)}
        </span>
        <span className="rv-tools">
          <span className="rv-switch" role="radiogroup" aria-label="Compare">
            <button role="radio" aria-checked={mode === "side"} onClick={() => setMode("side")}>
              Side by side
            </button>
            <button role="radio" aria-checked={mode === "slider"} onClick={() => setMode("slider")}>
              Slider
            </button>
          </span>
        </span>
      </figcaption>
      {mode === "side" ? (
        <div className="rv-compare-side">
          {frame(before, "before")}
          {frame(after, "after")}
        </div>
      ) : (
        <div className="rv-shot">
          <div className="image-frame rv-slide" style={{ "--at": `${at}%` } as CSSProperties}>
            <TaskImage path={within(dir, before)} className="rv-under" />
            <TaskImage path={within(dir, after)} className="rv-over" />
            <input type="range" min={0} max={100} value={at} aria-label="Before and after: drag or use arrow keys" onChange={(e) => setAt(Number(e.target.value))} />
          </div>
          <figcaption>
            <span className="label">before</span> {before} <span className="rv-fact">left of the line ·</span> <span className="label">after</span> {after}
          </figcaption>
        </div>
      )}
    </figure>
  );
}

export const review: Renderers<typeof schemas> = {
  Diff: ({ props, bindings }) => {
    const [file, setFile] = useBoundProp<string | null>(props.file ?? null, bindings?.file);
    return <Diff path={props.path} file={file ?? null} setFile={setFile} annotations={props.annotations ?? []} layout={props.layout ?? "unified"} />;
  },
  FileTree: ({ props, bindings }) => {
    const { dir } = useView();
    const [selected, setSelected] = useBoundProp<string | null>(props.selected ?? null, bindings?.selected);
    const select = (path: string | null) => setSelected(path);
    if (props.patch) return <PatchFiles patch={within(dir, props.patch)} selected={selected ?? null} onSelect={select} />;
    return <Files items={props.files ?? []} source="" selected={selected ?? null} onSelect={select} />;
  },
  Review: () => <ReviewStrip />,
  Output: ({ props }) => <CommandOutput agent={props.agent} command={props.command} />,
  TestResults: ({ props }) => <Tests suites={props.suites} />,
  ImageCompare: ({ props }) => <Compare before={props.before} after={props.after} layout={props.layout ?? "side"} />,
};

