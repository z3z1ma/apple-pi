import "./captured-diff.css";
import type { PatchSelection } from "../../core/page-api.d.ts";
import { personalKey } from "../identity.ts";
// Two versions compared as a review surface: a patch file, or two files or entries; and the patch's file tree.
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import * as api from "../api.ts";
import type { StoredEntry, TaskFile } from "../api.ts";
import { decodePreference, stringList } from "../preferences.ts";
import {
  isMenuKey,
  menuPoint,
  pointerPoint,
  type EvidenceAction,
  type EvidencePoint,
  selectionContainsPoint,
  selectedLines,
  elementOf,
  useEvidenceMenu,
} from "../evidence-menu.tsx";
import { KEYS } from "../keys.tsx";
import { entryLine } from "../record-facts.ts";
import { keyTitle } from "./common.tsx";
import { fileName } from "./file-facts.ts";
import { useLive, useView, useViewFile, within } from "./host.tsx";
import {
  AgentNote,
  Counts,
  contextPick,
  lineMenuActions,
  lineInPick,
  Hanging,
  isWide,
  keyOf,
  lineLabel,
  linesOf,
  overlay,
  paint,
  PathName,
  PickActions,
  reveal,
  ReviewSwitch,
  sentAt,
  Segs,
  useFocus,
  useFrame,
  useReview,
  wordsOf,
  type Note,
  type Sent,
  type Writing,
} from "./review-lines.tsx";

type Side = "old" | "new";
export type AuthorLineSelection = { side: Side; from: number; to: number; ref: string; quote: string[] };
type AskAuthor = (selection?: AuthorLineSelection) => void;
type Row = {
  kind: " " | "+" | "-";
  text: string;
  old: number | null;
  new: number | null;
  at: number;
  marks?: [number, number][];
};
type Pair = [Row | null, Row | null];
type Hunk = { head: string; section: string; gap: number; rows: Row[]; split?: Pair[] };
// full: the whole new side, when it is known, from which the unchanged lines between hunks are drawn.
export type FilePatch = {
  path: string;
  from: string | null;
  status: "modified" | "added" | "deleted" | "renamed" | "compared";
  binary: boolean;
  incomplete?: boolean;
  unavailable?: boolean;
  facts: string[];
  added: number;
  removed: number;
  hunks: Hunk[];
  full?: string[];
};

const unquote = (path: string) => path.split("\t")[0]!.replace(/^"|"$/g, "");
const tokens = (text: string) => text.match(/\w+|\s+|[^\w\s]/g) ?? [];

// Suffix LCS scores need only one row. To replay the same edit path later,
// remember one bit per unequal pair: add only when strictly better than
// removing (ties remove first). Equal pairs always advance diagonally.
function common(x: string[], y: string[]) {
  const add = new Uint8Array(Math.ceil((x.length * y.length) / 8));
  const scores = new Uint32Array(y.length + 1);
  for (let i = x.length - 1; i >= 0; i--) {
    let diagonal = 0;
    for (let j = y.length - 1; j >= 0; j--) {
      const below = scores[j]!;
      if (x[i] === y[j]) scores[j] = diagonal + 1;
      else if (below < scores[j + 1]!) {
        scores[j] = scores[j + 1]!;
        const bit = i * y.length + j;
        add[Math.floor(bit / 8)]! |= 1 << (bit % 8);
      }
      diagonal = below;
    }
  }
  return { length: scores[0]!, add };
}

// How alike two lines are: the share of their words in one common run, 0 when they share no word.
function similarity(a: string, b: string) {
  const x = a.match(/\w+/g) ?? [];
  const y = b.match(/\w+/g) ?? [];
  return x.length + y.length ? (2 * common(x, y).length) / (x.length + y.length) : 0;
}

// Trim the equal ends before constructing the edit table.
function matchingEnds(x: string[], y: string[]) {
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  return { head, tail };
}

function editStep(x: string[], y: string[], table: ReturnType<typeof common>, i: number, j: number) {
  if (j >= y.length) return "remove";
  if (i >= x.length) return "add";
  if (x[i] === y[j]) return "same";
  const bit = i * y.length + j;
  return table.add[Math.floor(bit / 8)]! & (1 << (bit % 8)) ? "add" : "remove";
}

// The words that differ between a removed line and the added line paired with it, by their longest common run of
// words; a pair with no word in common is a whole-line change and is not marked.
function mark(a: Row, b: Row) {
  const x = tokens(a.text);
  const y = tokens(b.text);
  const { head, tail } = matchingEnds(x, y);
  const xs = x.slice(head, x.length - tail);
  const ys = y.slice(head, y.length - tail);
  const table = common(xs, ys);
  const same = [...x.slice(0, head), ...x.slice(x.length - tail)].some((w) => w.trim());
  const ra: [number, number][] = [];
  const rb: [number, number][] = [];
  const add = (r: [number, number][], from: number, length: number) =>
    r.at(-1)?.[1] === from ? (r.at(-1)![1] += length) : r.push([from, from + length]);
  let pa = x.slice(0, head).join("").length;
  let pb = pa;
  let matched = same;
  for (let i = 0, j = 0; i < xs.length || j < ys.length;) {
    const step = editStep(xs, ys, table, i, j);
    if (step === "same") {
      matched ||= !!xs[i]!.trim();
      pa += xs[i++]!.length;
      pb += ys[j++]!.length;
    } else if (step === "remove") {
      add(ra, pa, xs[i]!.length);
      pa += xs[i++]!.length;
    } else {
      add(rb, pb, ys[j]!.length);
      pb += ys[j++]!.length;
    }
  }
  if (!matched) return;
  a.marks = ra;
  b.marks = rb;
}

function alignmentScores(alike: number[][], removed: number, added: number) {
  const best = Array.from({ length: removed + 1 }, () => Array.from({ length: added + 1 }, () => 0));
  for (let i = removed - 1; i >= 0; i--)
    for (let j = added - 1; j >= 0; j--) {
      const score = alike[i]![j]!;
      best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, score ? score + best[i + 1]![j + 1]! : 0);
    }
  return best;
}

// Pairs a run of removed lines with the run of added lines after it, in order, so that the pairs are as alike as
// they can be; a line alike to none stands alone.
function align(removed: Row[], added: Row[]): Pair[] {
  const alike = removed.map((a) => added.map((b) => similarity(a.text, b.text)));
  const best = alignmentScores(alike, removed.length, added.length);
  const out: Pair[] = [];
  let i = 0;
  let j = 0;
  while (i < removed.length || j < added.length) {
    if (
      i < removed.length &&
      j < added.length &&
      alike[i]![j]! &&
      best[i]![j]! === alike[i]![j]! + best[i + 1]![j + 1]!
    )
      out.push([removed[i++]!, added[j++]!]);
    else if (i < removed.length && (j >= added.length || best[i]![j]! === best[i + 1]![j]!))
      out.push([removed[i++]!, null]);
    else out.push([null, added[j++]!]);
  }
  return out;
}

// Both similarity and word emphasis build quadratic tables. Across a whole patch, bound the sum of
// their input products (including the empty prefix per line). Large replacements align by position;
// only decoration changes, never the rows, side numbers or retained patch offsets.
type MatchBudget = { remaining: number };
const matchBudget = (): MatchBudget => ({ remaining: 200_000 });
const tokenWidth = (rows: Row[]) => rows.reduce((sum, row) => sum + tokens(row.text).length + 1, 0);
function detailed(removed: Row[], added: Row[], budget: MatchBudget) {
  if (!removed.length || !added.length || removed.length * added.length > budget.remaining) return false;
  if (removed.some((r) => r.text.length > 1000) || added.some((r) => r.text.length > 1000)) return false;
  const cells = tokenWidth(removed) * tokenWidth(added);
  if (cells > budget.remaining) return false;
  budget.remaining -= cells;
  return true;
}

function appendChange(out: Pair[], removed: Row[], added: Row[], budget: MatchBudget) {
  if (detailed(removed, added, budget)) {
    const aligned = align(removed, added);
    for (const [a, b] of aligned) if (a && b) mark(a, b);
    out.push(...aligned);
  } else {
    for (let j = 0; j < Math.max(removed.length, added.length); j++) out.push([removed[j] ?? null, added[j] ?? null]);
  }
}

// The rows of a hunk side by side: [old, new], either side empty.
function pairs(rows: Row[], budget: MatchBudget = matchBudget()) {
  const out: Pair[] = [];
  for (let i = 0; i < rows.length;) {
    if (rows[i]!.kind === " ") {
      out.push([rows[i]!, rows[i]!]);
      i++;
      continue;
    }
    const removed: Row[] = [];
    const added: Row[] = [];
    while (rows[i]?.kind === "-") removed.push(rows[i++]!);
    while (rows[i]?.kind === "+") added.push(rows[i++]!);
    appendChange(out, removed, added, budget);
  }
  return out;
}

function marked(files: FilePatch[]) {
  const budget = matchBudget();
  for (const f of files) for (const h of f.hunks) h.split = pairs(h.rows, budget);
  return files;
}

function patchMetadata(file: FilePatch, line: string) {
  if (line.startsWith("new file mode")) file.status = "added";
  else if (line.startsWith("deleted file mode")) file.status = "deleted";
  else if (line.startsWith("rename from ")) {
    file.from = line.slice(12);
    file.status = "renamed";
  } else if (line.startsWith("rename to ")) file.path = line.slice(10);
  else if (line.startsWith("similarity index ")) file.facts.push(`${line.slice(17)} similar`);
  else if (line.startsWith("old mode ")) file.facts.push(`mode ${line.slice(9)}`);
  else if (line.startsWith("new mode ")) file.facts.push(`→ ${line.slice(9)}`);
  else if (line.startsWith("Binary files") || line === "GIT binary patch") file.binary = true;
}

export function parsePatch(text: string, initialPath?: string): FilePatch[] {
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
  const takeAdded = (line: string, at: number) => {
    hunk!.rows.push({ kind: "+", text: line.slice(1), old: null, new: n++, at });
    right--;
    file!.added++;
  };
  const takeRemoved = (line: string, at: number) => {
    hunk!.rows.push({ kind: "-", text: line.slice(1), old: o++, new: null, at });
    left--;
    file!.removed++;
  };
  const activeHunk = () => hunk && file && (left > 0 || right > 0);
  const hasContext = () => left > 0 && right > 0;
  const readRow = (line: string, at: number) => {
    if (!activeHunk()) return false;
    const kind = line[0] ?? " ";
    if (kind === "+" && right > 0) takeAdded(line, at);
    else if (kind === "-" && left > 0) takeRemoved(line, at);
    else if (kind === " " && hasContext()) {
      hunk!.rows.push({ kind, text: line.slice(1), old: o++, new: n++, at });
      left--;
      right--;
    } else {
      if (kind !== "\\") {
        file!.incomplete = true;
        left = right = 0;
      }
      return false;
    }
    return true;
  };
  const startHunk = (line: string, m: RegExpExecArray) => {
    o = Number(m[1]);
    n = Number(m[3]);
    left = m[2] === undefined ? 1 : Number(m[2]);
    right = m[4] === undefined ? 1 : Number(m[4]);
    const first = left ? o : o + 1;
    hunk = { head: line.slice(0, line.indexOf("@@", 2) + 2), section: m[5]!, gap: Math.max(0, first - end), rows: [] };
    end = first + left;
    file!.hunks.push(hunk);
  };
  const oldPath = (line: string) => {
    if (!file || file.hunks.length || minus) start(unquote(line.slice(4)).replace(/^a\//, ""));
    minus = true;
    if (unquote(line.slice(4)) === "/dev/null") file!.status = "added";
  };
  if (initialPath) start(initialPath);
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  lines.forEach((raw, i) => {
    const line = raw.replace(/\r$/, "");
    const at = i + 1;
    if (readRow(line, at)) return;
    if (line.startsWith("\\")) return;
    let m: RegExpExecArray | null;
    if ((m = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/.exec(line))) return start(m[2]!);
    if (line.startsWith("--- ")) return oldPath(line);
    if (!file) return;
    if (line.startsWith("+++ ")) {
      const path = unquote(line.slice(4));
      if (path === "/dev/null") file.status = "deleted";
      else file.path = path.replace(/^b\//, "");
      return;
    }
    if ((m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line))) {
      return startHunk(line, m);
    }
    patchMetadata(file, line);
  });
  if (activeHunk()) file!.incomplete = true;
  return marked(files);
}

// git's default: three unchanged lines around each change.
const CONTEXT = 3;

// Two texts as the rows of one file, by their longest common run of lines; each change removes before it adds.
function compareRows(a: string[], b: string[]) {
  const { head, tail } = matchingEnds(a, b);
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const table = common(x, y);
  const rows: Row[] = [];
  let o = 1;
  let n = 1;
  const same = (text: string) => rows.push({ kind: " ", text, old: o++, new: n++, at: rows.length + 1 });
  const change: { removed: string[]; added: string[] } = { removed: [], added: [] };
  const flush = () => {
    for (const text of change.removed) rows.push({ kind: "-", text, old: o++, new: null, at: rows.length + 1 });
    for (const text of change.added) rows.push({ kind: "+", text, old: null, new: n++, at: rows.length + 1 });
    change.removed = [];
    change.added = [];
  };
  a.slice(0, head).forEach(same);
  for (let i = 0, j = 0; i < x.length || j < y.length;) {
    const step = editStep(x, y, table, i, j);
    if (step === "same") {
      flush();
      same(x[i++]!);
      j++;
    } else if (step === "remove") change.removed.push(x[i++]!);
    else change.added.push(y[j++]!);
  }
  flush();
  a.slice(a.length - tail).forEach(same);
  return rows;
}

export function compareLines(a: string[], b: string[]) {
  const rows = compareRows(a, b);
  const changed = rows.flatMap((r, i) => (r.kind === " " ? [] : [i]));
  const hunks: Hunk[] = [];
  let shownTo = -1;
  for (const i of changed) {
    const from = Math.max(0, i - CONTEXT);
    const last = hunks.at(-1);
    if (last && from <= shownTo + 1) last.rows.push(...rows.slice(shownTo + 1, i + CONTEXT + 1));
    else hunks.push({ head: "", section: "", gap: from - shownTo - 1, rows: rows.slice(from, i + CONTEXT + 1) });
    shownTo = Math.min(rows.length - 1, i + CONTEXT);
  }
  for (const h of hunks) {
    const olds = h.rows.flatMap((r) => (r.old === null ? [] : [r.old]));
    const news = h.rows.flatMap((r) => (r.new === null ? [] : [r.new]));
    h.head = [
      olds.length && `old ${lineLabel(olds[0]!, olds.at(-1)!)}`,
      news.length && `new ${lineLabel(news[0]!, news.at(-1)!)}`,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return {
    hunks,
    added: rows.filter((r) => r.kind === "+").length,
    removed: rows.filter((r) => r.kind === "-").length,
  };
}

const rowsOf = (f: FilePatch) => f.hunks.flatMap((h) => h.rows);
const firstChange = (rows: Row[]) => rows.find((r) => r.kind !== " ") ?? rows[0];
const sideOf = (r: Row): Side => (r.new === null ? "old" : "new");
const STATUS = { modified: "", added: "new file", deleted: "deleted", renamed: "renamed", compared: "compared" };

// What a Diff shows and how a place in it is referenced, for a patch or for two texts.
export type Model = {
  source: string;
  revision: string;
  title: string;
  hint: string;
  files: FilePatch[];
  // The files whose new side the patch names, to read for the lines between its hunks.
  sides: boolean;
  prose: boolean;
  viewed: string | null;
  place: (f: FilePatch, side: Side, from: number, to: number) => { ref: string; quote: string[]; label: string } | null;
  // Where a sent reference sits: its file, side and lines, and the label it was drafted under.
  find: (sent: Sent[]) => { id: number; ref: string; file: string; side: Side; to: number; words: string }[];
};

export function patchModel(abs: string, file: TaskFile, captured?: { path: string; source: string }): Model {
  const files = parsePatch(file.text);
  if (captured && files.length === 1) files[0]!.path = captured.path;
  const prefix = `file:${abs}@${file.revision}#`;
  const label = (f: FilePatch, side: Side, from: number, to: number) =>
    `${f.path}:${lineLabel(from, to)}${side === "old" ? " (old)" : ""}${captured ? ` · ${captured.source} · ${file.revision.slice(7, 15)}` : ""}`;
  return {
    source: abs,
    revision: file.revision,
    title: captured?.path ?? fileName(abs),
    hint: `${abs}\n${file.revision}`,
    files,
    sides: captured === undefined,
    prose: false,
    viewed: `apple-pi-viewed:${abs}@${file.revision}`,
    place: (f, side, from, to) => {
      // Cite the enclosing span of the frozen patch, but quote only the
      // selected side. Deletions are not part of a new-side code question.
      const selected = rowsOf(f).filter((r) => r[side] !== null && r[side]! >= from && r[side]! <= to);
      const at = selected.map((r) => r.at);
      const [a, b] = [Math.min(...at), Math.max(...at)];
      return { ref: `${prefix}L${a}-L${b}`, quote: selected.map((r) => r.text), label: label(f, side, from, to) };
    },
    find: (sent) =>
      sentAt(sent, prefix).flatMap((s) => {
        const span = linesOf(s.fragment);
        const f = span && files.find((f) => rowsOf(f).some((r) => r.at >= span[0] && r.at <= span[1]));
        if (!span || !f) return [];
        const rows = rowsOf(f).filter((r) => r.at >= span[0] && r.at <= span[1]);
        // Context exists on both sides at the same exact patch line. A review can name either (or both).
        const on = (side: Side) => {
          const lines = rows.flatMap((r) => (r[side] === null ? [] : [r[side]!]));
          if (!lines.length) return [];
          return [
            {
              id: s.id,
              ref: s.ref,
              file: f.path,
              side,
              to: lines.at(-1)!,
              words: wordsOf(s.body, label(f, side, lines[0]!, lines.at(-1)!)),
            },
          ];
        };
        const candidates = [...on("old"), ...on("new")];
        const labelled = candidates.filter((c) => c.words);
        if (labelled.length) return labelled;
        const side = rows[0]!.new !== null && rows.at(-1)!.new !== null ? "new" : "old";
        return candidates.filter((c) => c.side === side);
      }),
  };
}

type Text = { name: string; hint: string; prefix: string; lines: string[]; revision: string; prose: boolean };

function entryText({ entry }: StoredEntry) {
  const content = (entry as any).message?.content ?? (entry as any).content;
  return typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.flatMap((b: any) => (b.type === "text" ? [b.text] : [])).join("\n\n")
      : "";
}

// A file in the task directory or an entry of an agent's record, as lines.
function useText(spec: string | undefined): Text | { error: string } | undefined {
  const { dir, live } = useView();
  const entry = /^entry:(.+)\/([^/#]+)$/.exec(spec ?? "");
  const abs = within(dir, spec ?? "");
  const file = useLive(entry || spec === undefined ? null : () => api.taskFile(abs), abs);
  const entries = useLive(
    entry ? () => live.read.entries(entry[1]!).catch((error: Error) => ({ error: error.message })) : null,
    `entries:${entry?.[1]}`,
  );
  return useMemo(() => {
    if (spec === undefined) return;
    if (entry) {
      if (!entries) return;
      if ("error" in entries) return entries;
      const found = entries.find((e) => e.entry.id === entry[2]);
      if (!found) return { error: `${entry[1]} has no entry ${entry[2]}.` };
      return {
        name: `${entry[1]} #${found.seq}`,
        hint: entryLine(found),
        prefix: `${spec}#`,
        lines: entryText(found).replace(/\n$/, "").split("\n"),
        revision: entry[2]!,
        prose: true,
      };
    }
    return fileText(file, spec, abs);
  }, [spec, abs, file, entries]);
}

function fileText(file: TaskFile | undefined, spec: string, abs: string): Text | { error: string } | undefined {
  if (!file) return;
  if (!file.ok) return { error: file.text };
  const name = spec.startsWith("/") ? fileName(spec) : spec;
  return {
    name,
    hint: `${abs}\n${file.revision}`,
    prefix: `file:${abs}@${file.revision}#`,
    lines: file.text.replace(/\n$/, "").split("\n"),
    revision: file.revision,
    prose: /\.(md|markdown|txt)$/i.test(spec),
  };
}

function compareModel(a: Text, b: Text): Model {
  const { hunks, added, removed } = compareLines(a.lines, b.lines);
  const files = marked([
    { path: b.name, from: a.name, status: "compared", binary: false, facts: [], added, removed, hunks, full: b.lines },
  ]);
  const text = { old: a, new: b };
  const label = (side: Side, from: number, to: number) => `${text[side].name}:${lineLabel(from, to)}`;
  return {
    source: `${a.prefix}|${b.prefix}`,
    revision: `${a.revision}|${b.revision}`,
    title: `${fileName(a.name)} → ${fileName(b.name)}`,
    hint: `${a.hint}\n${b.hint}`,
    files,
    sides: false,
    prose: a.prose && b.prose,
    viewed: null,
    place: (_, side, from, to) => ({
      ref: `${text[side].prefix}L${from}-L${to}`,
      quote: text[side].lines.slice(from - 1, to),
      label: label(side, from, to),
    }),
    find: (sent) =>
      (["old", "new"] as const).flatMap((side) =>
        sentAt(sent, text[side].prefix).flatMap((s) => {
          const span = linesOf(s.fragment);
          return span
            ? [
                {
                  id: s.id,
                  ref: s.ref,
                  file: b.name,
                  side,
                  to: span[1],
                  words: wordsOf(s.body, label(side, span[0], span[1])),
                },
              ]
            : [];
        }),
      ),
  };
}

// The unchanged lines before each hunk and after the last, by their old and new numbers, given the whole new side.
function unchanged(f: FilePatch, full: string[]) {
  let delta = 0;
  let end = 0;
  const before = f.hunks.map((h) => {
    const first = h.rows.find((r) => r.old !== null)?.old ?? h.rows[0]!.new! + delta;
    const lines = Array.from({ length: h.gap }, (_, i) => ({ old: first - h.gap + i, new: first - h.gap + i - delta }));
    delta += h.rows.filter((r) => r.kind === "-").length - h.rows.filter((r) => r.kind === "+").length;
    end = first + h.rows.filter((r) => r.old !== null).length - 1 - delta;
    return lines;
  });
  const after = Array.from({ length: Math.max(0, full.length - end) }, (_, i) => ({
    old: end + 1 + i + delta,
    new: end + 1 + i,
  }));
  return { before, after };
}

// ---------- viewed files ----------

// The human's own marks, per revision of a patch, kept in this browser beside the pins: a new revision starts with none.
const viewedListeners = new Set<() => void>();
addEventListener("storage", () => viewedListeners.forEach((listener) => listener()));
function viewedSnapshot(key: string | null) {
  try {
    return (key && localStorage.getItem(personalKey(key))) || "[]";
  } catch {
    return "[]";
  }
}
export function useViewed(key: string | null, localRevision?: string) {
  const [local, setLocal] = useState<{ revision: string; paths: Set<string> }>();
  const raw = useSyncExternalStore(
    (listener) => (viewedListeners.add(listener), () => void viewedListeners.delete(listener)),
    () => viewedSnapshot(key),
  );
  const stored = useMemo(() => new Set(decodePreference(raw, stringList, [])), [raw]);
  const revision = key ?? localRevision;
  const viewed = local && local.revision === revision ? local.paths : stored;
  const toggle = (path: string) => {
    if (!revision) return;
    const paths = new Set(viewed);
    if (!paths.delete(path)) paths.add(path);
    if (key) {
      try {
        localStorage.setItem(personalKey(key), JSON.stringify([...paths]));
        setLocal(undefined);
        viewedListeners.forEach((listener) => listener());
        return;
      } catch {
        /* Unavailable or full browser storage: retain this reading's marks in memory. */
      }
    }
    setLocal({ revision, paths });
  };
  return [viewed, toggle] as const;
}

// ---------- the review surface ----------

type Pick = { file: string; side: Side; anchor: number; head: number };
const spanOf = (p: Pick) => [Math.min(p.anchor, p.head), Math.max(p.anchor, p.head)] as const;
type Annotation = Note & { path?: string | undefined; side?: Side | undefined };

export function Diff(props: {
  path?: string | undefined;
  before?: string | undefined;
  after?: string | undefined;
  file: string | null;
  setFile: (path: string) => void;
  annotations: Annotation[];
  layout: "unified" | "split";
}) {
  const { dir } = useView();
  const abs = props.path ? within(dir, props.path) : "";
  const patch = useLive(props.path ? () => api.taskFile(abs) : null, abs);
  const a = useText(props.path ? undefined : props.before);
  const b = useText(props.path ? undefined : props.after);
  const model = useMemo(
    () =>
      props.path
        ? patch && (patch.ok ? patchModel(abs, patch) : { error: patch.text })
        : a && b && ("error" in a ? a : "error" in b ? b : compareModel(a, b)),
    [abs, patch, a, b],
  );
  if (!model) return null;
  if ("error" in model) return <p className="view-error">{model.error}</p>;
  return <Surface key={model.source} model={model} {...props} />;
}

// Workspace captures are already bounded, revisioned bytes. Never fill hunk gaps from the current worktree:
// HEAD/index/worktree may have changed since capture, and the patch is the exact evidence.
export function CapturedDiff({
  path,
  file,
  text,
  revision,
  source,
  compact = false,
  evidence,
  onAskAuthor,
}: {
  path: string;
  file: string;
  text: string;
  revision: string;
  source: string;
  compact?: boolean;
  evidence: ReactNode;
  onAskAuthor?: AskAuthor | undefined;
}) {
  const model = useMemo(
    () => patchModel(path, { text, revision, ok: true }, { path: file, source }),
    [path, file, text, revision, source],
  );
  return (
    <Surface
      key={revision}
      model={model}
      file={null}
      setFile={() => {}}
      annotations={[]}
      layout="unified"
      captured={{ compact, evidence, onAskAuthor }}
    />
  );
}

// A selected side in a unified context row is meaningful only if that row actually belongs to the pick.
function contextSide(r: Row, current: Pick | null, explicit?: Side): Side {
  if (explicit) return explicit;
  if (current && r[current.side] !== null && lineInPick(current, r[current.side]!)) return current.side;
  return sideOf(r);
}

function lineInFile(node: Node | null, f: FilePatch, side: Side) {
  const row = elementOf(node)?.closest<HTMLElement>(".d-row");
  if (row?.closest(".d-file")?.getAttribute("data-file") !== f.path) return;
  const line = row?.dataset[side];
  return line ? Number(line) : undefined;
}

function contextDiffPick(
  highlight: boolean,
  f: FilePatch,
  r: Row,
  picked: Pick | null,
  explicit?: Side,
): Pick | undefined {
  const current = picked?.file === f.path ? picked : null;
  const side = contextSide(r, current, explicit);
  const line = r[side];
  if (line === null) return;
  const range = highlight
    ? selectedLines((node) => lineInFile(node, f, side))
    : contextPick(current?.side === side ? current : null, line);
  return range && { file: f.path, side, ...range };
}

function selection(model: Model, picked: Pick | null) {
  const { files } = model;
  const pickedFile = picked && files.find((f) => f.path === picked.file);
  const [from, to] = picked ? spanOf(picked) : [0, 0];
  const chosen = pickedFile
    ? rowsOf(pickedFile).filter((r) => r[picked!.side] !== null && r[picked!.side]! >= from && r[picked!.side]! <= to)
    : [];
  const atFrom = Math.min(...chosen.map((r) => r.at));
  const atTo = Math.max(...chosen.map((r) => r.at));
  const place = pickedFile && chosen.length ? model.place(pickedFile, picked!.side, from, to) : null;
  return { pickedFile, from, to, atFrom, atTo, place, chosen };
}

export type PatchExcerpt = PatchSelection & { text: string; highlighted: boolean };
type SuppliedCapture = {
  supplied: ReturnType<typeof useViewed>;
  evidence?: never;
  onAskAuthor?: never;
  select?: ((value: PatchSelection) => void) | undefined;
  copy: (text: string) => void;
  attach?: ((selection: PatchExcerpt) => void) | undefined;
};
type Captured = { compact: boolean } & (
  | { supplied?: undefined; evidence: ReactNode; onAskAuthor?: AskAuthor | undefined }
  | SuppliedCapture
);

function suppliedActions(
  { copy, select, attach }: SuppliedCapture,
  range: PatchSelection,
  text: string,
  words?: string,
) {
  const { file, side, start, end } = range;
  const actions: EvidenceAction[] = [
    { label: "Copy code", run: () => copy(text) },
    { label: "Copy path", run: () => copy(file) },
    {
      label: start === end ? "Copy path with line" : "Copy path with lines",
      run: () => copy(`${file}:${lineLabel(start, end)} (${side})`),
    },
  ];
  if (words) actions.unshift({ label: "Copy selected text", run: () => copy(words) });
  if (attach)
    actions.push({
      label: words ? "Attach selected text to composer…" : "Attach to composer…",
      run: () => attach({ ...range, text: words || text, highlighted: Boolean(words) }),
    });
  if (select) actions.push({ label: "Review selection", run: () => select(range) });
  return actions;
}

const diffWide = (captured: Captured | undefined, width: number) => (captured ? width >= 560 : isWide(width));

function CaptureCoverage({ files, supplied }: { files: FilePatch[]; supplied: boolean }) {
  const rows = files.reduce((sum, f) => sum + rowsOf(f).length, 0);
  const incomplete = files.some((f) => f.incomplete);
  const binary = files.some((f) => f.binary);
  const state = incomplete ? "truncated" : binary ? "binary" : rows ? "complete" : "metadata";
  const count = `${rows} ${rows === 1 ? "row" : "rows"}`;
  const labels = {
    complete: supplied ? count : `Complete patch · ${count}`,
    truncated: supplied ? `Partial patch · ${count}` : `Truncated hunk · ${count}`,
    binary: "Binary patch",
    metadata: "No text hunks",
  };
  return (
    <strong className="d-coverage" data-coverage={state} title="Coverage of the captured patch, not the whole file">
      {labels[state]}
    </strong>
  );
}

// Quantize captured rows (not gaps) into a bounded number of marks.
function PatchOverview({ file, picked, pick }: { file: FilePatch; picked: Pick | null; pick: (row: Row) => void }) {
  const rows = useMemo(() => rowsOf(file), [file]);
  const bins = useMemo(() => {
    const bins = Array.from({ length: Math.min(rows.length, 100) }, () => ({ added: false, removed: false }));
    rows.forEach((row, i) => {
      const bin = bins[Math.floor((i * bins.length) / rows.length)]!;
      if (row.kind === "+") bin.added = true;
      else if (row.kind === "-") bin.removed = true;
    });
    return bins;
  }, [rows]);
  if (!bins.length) return null;
  const at = picked ? rows.findIndex((row) => row[picked.side] === picked.head) : -1;
  return (
    <button
      className="git-patch-map"
      type="button"
      aria-label="Jump within captured patch"
      title="Jump within captured rows · ← / → move one row · Home / End jump to edges"
      aria-keyshortcuts="ArrowLeft ArrowRight Home End"
      onKeyDown={(event) => {
        const positions: Record<string, number> = {
          ArrowLeft: at - 1,
          ArrowRight: at + 1,
          Home: 0,
          End: rows.length - 1,
        };
        const next = positions[keyOf(event)];
        if (next === undefined) return;
        event.preventDefault();
        pick(rows[Math.max(0, Math.min(next, rows.length - 1))]!);
      }}
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const ratio = event.detail ? (event.clientX - rect.left) / rect.width : 0;
        const row = rows[Math.max(0, Math.min(rows.length - 1, Math.floor(ratio * rows.length)))];
        if (row) pick(row);
      }}
    >
      <svg viewBox={`0 0 ${bins.length} 20`} preserveAspectRatio="none" aria-hidden="true">
        {bins.map(({ added, removed }, i) => (
          <g key={i}>
            {added && <rect x={i} y={5} width={1} height={5} fill="var(--ok)" />}
            {removed && <rect x={i} y={10} width={1} height={5} fill="var(--fail)" />}
          </g>
        ))}
        {at >= 0 && (
          <line
            x1={((at + 0.5) * bins.length) / rows.length}
            x2={((at + 0.5) * bins.length) / rows.length}
            y1={0}
            y2={20}
            vectorEffect="non-scaling-stroke"
            stroke="var(--fg)"
          />
        )}
      </svg>
    </button>
  );
}

type HunkLocation = { f: FilePatch; h: Hunk };

function HunkTools({
  hunks,
  current,
  jump,
}: {
  hunks: HunkLocation[];
  current: number;
  jump: (index: number) => void;
}) {
  const total = hunks.length;
  if (!total) return null;
  const count = current < 0 ? `${total} ${total === 1 ? "hunk" : "hunks"}` : `Hunk ${current + 1}/${total}`;
  return (
    <span className="d-hunk-tools" role="group" aria-label="Hunk navigation">
      <label className="d-hunk-jump" title="Jump to hunk">
        <span className="rv-fact" aria-live="polite">
          {count}
        </span>
        <select aria-label="Jump to hunk" value={current} onChange={(event) => jump(Number(event.target.value))}>
          <option value={-1} disabled>
            Jump to hunk
          </option>
          {hunks.map(({ h }, index) => (
            <option key={index} value={index}>
              {index + 1} · {h.head} {h.section}
            </option>
          ))}
        </select>
      </label>
      {total > 1 && (
        <>
          <button
            className="rv-toggle"
            aria-label="Previous hunk"
            aria-keyshortcuts="k"
            title="Previous hunk (K)"
            aria-disabled={current === 0}
            onClick={() => jump(current < 0 ? total - 1 : current - 1)}
          >
            ↑
          </button>
          <button
            className="rv-toggle"
            aria-label="Next hunk"
            aria-keyshortcuts="j"
            title="Next hunk (J)"
            aria-disabled={current === total - 1}
            onClick={() => jump(current + 1)}
          >
            ↓
          </button>
        </>
      )}
    </span>
  );
}

function pickForSide(picked: Pick | null, f: FilePatch, side: Side) {
  return picked?.file === f.path && picked.side === side ? picked : null;
}

// A patch reference is contiguous bytes. Do not label lines hidden between hunks as selected.
function sameHunk(file: FilePatch, side: Side, anchor: number, head: number) {
  return file.hunks.some((h) => h.rows.some((r) => r[side] === anchor) && h.rows.some((r) => r[side] === head));
}

function nextCapturedLine(file: FilePatch, picked: Pick, step: number, extend: boolean): Pick | undefined {
  const rows = rowsOf(file);
  const index = rows.findIndex((r) => r[picked.side] === picked.head);
  if (index < 0) return;
  if (extend) {
    const head = picked.head + step;
    if (sameHunk(file, picked.side, picked.anchor, head)) return { ...picked, head };
    return;
  }
  const row = rows[index + step];
  if (!row) return;
  const side = row[picked.side] === null ? sideOf(row) : picked.side;
  return { file: file.path, side, anchor: row[side]!, head: row[side]! };
}

const surfaceClass = (split: boolean, wrap: boolean, prose: boolean) =>
  ["rv-diff", split && "d-split", (wrap || split) && "wrap", prose && "prose"].filter(Boolean).join(" ");

function DiffContent({ captured, children }: { captured: boolean; children: ReactNode }) {
  return captured ? (
    <div className="d-scroll d-captured-scroll">
      <div className="d-content">{children}</div>
    </div>
  ) : (
    children
  );
}

function shownFiles(files: FilePatch[], file: string | null) {
  const filtered = files.filter((f) => f.path === file);
  return filtered.length ? filtered : files;
}

function onlyFile(files: FilePatch[]) {
  return files.length === 1 ? files[0] : undefined;
}

// A direct comparison already names both sources in the toolbar. Keep the full
// path row when basenames alone would drop directory information.
function toolbarPair(files: FilePatch[]) {
  const file = onlyFile(files);
  return file?.status === "compared" && !file.path.includes("/") && !file.from?.includes("/") ? file : undefined;
}

// Supplied changes have app-owned annotations and viewed marks only. Never resolve
// sides or look up workspace messages for paths provided by an app.
function useSurfaceData(model: Model, captured?: Captured) {
  const { dir } = useView();
  const ownMarks = useViewed(model.viewed);
  const review = useReview(dir, !captured?.supplied);
  const sides = useLive(
    !captured && model.sides ? () => Promise.all(model.files.map((f) => api.taskFile(within(dir, f.path)))) : null,
    model.sides ? `sides ${model.source} ${model.revision}` : "",
  );
  return { marks: captured?.supplied ?? ownMarks, review, sides };
}

export function Surface({
  model,
  file,
  setFile,
  annotations,
  layout,
  picker,
  line: targetLine,
  side: targetSide,
  captured,
}: {
  model: Model;
  file: string | null;
  setFile: (path: string) => void;
  annotations: Annotation[];
  layout: "unified" | "split";
  picker?: ReactNode;
  line?: number | null | undefined;
  side?: Side | undefined;
  captured?: Captured;
}) {
  const { attach } = useView();
  const { files, source } = model;
  const [split, setSplit] = useState(layout === "split");
  const [wrap, setWrap] = useState(model.prose);
  const [picked, setPicked] = useState<Pick | null>(null);
  const [writing, setWriting] = useState<Writing>(null);
  const menu = useEvidenceMenu();
  const {
    marks: [viewed, toggleViewed],
    review: { review, drafts, sent, save, remove },
    sides,
  } = useSurfaceData(model, captured);
  const [closed, setClosed] = useState<Set<string>>(() => new Set(viewed));
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const root = useRef<HTMLElement>(null);
  const bar = useRef<HTMLElement>(null);
  const width = useFrame(root, bar);
  const wide = diffWide(captured, width);
  const single = captured && onlyFile(files);
  const contiguous = Boolean(captured) || Boolean(picker);
  const sideBySide = split && wide;
  const { select: reviewable, attach: attachable } = captured?.supplied ? captured : {};
  useLayoutEffect(() => menu.close(), [model.revision, file, !!reviewable, !!attachable, targetLine, targetSide]);
  useEffect(() => {
    setPicked(null);
    setWriting(null);
    setClosed(new Set(viewed));
  }, [model.revision]);
  useEffect(() => {
    if (file && picked && picked.file !== file) {
      setPicked(null);
      setWriting(null);
    }
    if (!targetLine || !file) return;
    const line = targetLine;
    const side = targetSide ?? "new";
    const match = files.find((f) => f.path === file);
    if (!match || !rowsOf(match).some((r) => r[side] === line)) return;
    setClosed((s) => new Set([...s].filter((p) => p !== file)));
    setWriting(null);
    setPicked({ file, side, anchor: line, head: line });
    // Leave room for the thread immediately below the requested line.
    const frame = requestAnimationFrame(() =>
      root.current?.querySelector("[data-head]")?.scrollIntoView({ block: "center", inline: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [model.revision, file, targetLine, targetSide]);
  useFocus(review, source, (c) => {
    if (captured?.supplied) return;
    if (captured && !c.ref.startsWith(`file:${source}@${model.revision}#`)) return;
    const [target, side] = c.scope.split("\n");
    if (target === undefined) return;
    if (file && file !== target) setFile(target);
    setClosed((s) => new Set([...s].filter((p) => p !== target)));
    setPicked({ file: target, side: side as Side, anchor: c.from, head: c.to });
    requestAnimationFrame(() =>
      root.current?.querySelector(`[data-comment="${c.id}"]`)?.scrollIntoView({ block: "center" }),
    );
  });

  const shown = shownFiles(files, file);
  const { pickedFile, from, to, atFrom, atTo, place } = selection(model, picked);
  const totals = files.reduce<[number, number]>((t, f) => [t[0] + f.added, t[1] + f.removed], [0, 0]);
  const mine = drafts.filter(
    (c) => c.source === source && (!captured || c.ref.startsWith(`file:${source}@${model.revision}#`)),
  );
  const recorded = model.find(sent);

  const go = (next: Pick) => {
    if (contiguous && document.activeElement?.matches(".d-ln")) root.current?.focus({ preventScroll: true });
    setPicked(next);
    setWriting(null);
    setClosed((s) => new Set([...s].filter((p) => p !== next.file)));
    reveal(root.current, "[data-head]");
  };
  const pickRow = (f: FilePatch, r: Row | undefined) => {
    if (!r) return;
    const side = sideOf(r);
    go({ file: f.path, side, anchor: r[side]!, head: r[side]! });
  };
  const click = (f: FilePatch, side: Side, line: number, extend: boolean) => {
    const current = pickForSide(picked, f, side);
    if (extend && current && (!contiguous || sameHunk(f, side, current.anchor, line)))
      setPicked({ ...current, head: line });
    else
      setPicked(
        current?.anchor === line && current.head === line ? null : { file: f.path, side, anchor: line, head: line },
      );
    setWriting(null);
  };
  const move = (step: number, extend: boolean) => {
    if (!picked || !pickedFile) return shown[0] && pickRow(shown[0], firstChange(rowsOf(shown[0])));
    if (contiguous) {
      const next = nextCapturedLine(pickedFile, picked, step, extend);
      if (next) go(next);
      return;
    }
    const lines = rowsOf(pickedFile)
      .map((r) => r[picked.side])
      .filter((x): x is number => x !== null);
    const next = lines[lines.indexOf(picked.head) + step];
    if (next !== undefined) go({ ...picked, anchor: extend ? picked.anchor : next, head: next });
  };
  const hunks = shown.flatMap((f) => f.hunks.filter((h) => h.rows.length).map((h) => ({ f, h })));
  const currentHunk = picked
    ? hunks.findIndex(({ f, h }) => f.path === picked.file && h.rows.some((r) => r[picked.side] === picked.head))
    : -1;
  const jump = (index: number) => {
    const next = hunks[index];
    if (next) pickRow(next.f, firstChange(next.h.rows));
  };
  const hunkStep = (step: number) => jump(currentHunk < 0 && step < 0 ? hunks.length - 1 : currentHunk + step);
  const fileStep = (step: number) => {
    const at = files.findIndex((f) => f.path === (picked?.file ?? shown[0]?.path));
    const next = files[at < 0 ? 0 : at + step];
    if (!next) return;
    if (file) setFile(next.path);
    const rows = rowsOf(next);
    if (rows.length) pickRow(next, firstChange(rows));
    else reveal(root.current, `[data-file="${CSS.escape(next.path)}"]`);
  };
  const comment = () => {
    if (place) setWriting({ text: "" });
    // Move directly past the line gutters, but never submit a selection by shortcut.
    else if (captured?.supplied) root.current?.querySelector<HTMLButtonElement>(".rv-pick button")?.focus();
  };
  const attachPick = () => place && attach(place.ref);
  const focusMenuSource = (source: HTMLElement, words?: string) => {
    if (!words) (source.matches("button") ? source : root.current)?.focus({ preventScroll: true });
  };
  const openLineMenu = (next: Pick, source: HTMLElement, point: EvidencePoint, words?: string) => {
    const { pickedFile, from, to, place, chosen } = selection(model, next);
    if (!pickedFile) return false;
    const { side } = next;
    const text = chosen.map((r) => r.text).join("\n");
    if (captured?.supplied) {
      const range = { file: next.file, side, start: from, end: to };
      const label = `${side} ${lineLabel(from, to)} · ${next.file}`;
      const actions = suppliedActions(captured, range, text, words);
      setPicked(next);
      focusMenuSource(source, words);
      menu.open(source, point, label, actions, Boolean(words));
      return true;
    }
    if (!place) return false;
    const askSelection = { side, from, to, ref: place.ref, quote: place.quote };
    const actions = lineMenuActions({
      ref: place.ref,
      text,
      comment: () => {
        setPicked(next);
        setWriting({ text: "" });
      },
      attach: () => attach(place.ref),
    });
    if (captured?.onAskAuthor)
      actions.unshift({
        label: "Ask",
        run: () => captured.onAskAuthor?.(askSelection),
      });
    setPicked(next);
    setWriting(null);
    menu.open(source, point, place.label, actions);
    return true;
  };
  const contextLine = (event: ReactMouseEvent<HTMLElement>, f: FilePatch, r: Row, explicit?: Side, gutter = false) => {
    if (event.defaultPrevented) return;
    const point = pointerPoint(event);
    const highlight = !gutter && selectionContainsPoint(point);
    const next = contextDiffPick(highlight, f, r, picked, explicit);
    if (!next || (contiguous && !sameHunk(f, next.side, next.anchor, next.head))) return;
    const words = highlight ? getSelection()?.toString() : undefined;
    if (openLineMenu(next, event.currentTarget, point, words)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const lineMenuKey = (event: ReactKeyboardEvent<HTMLElement>, f: FilePatch, r: Row, side: Side) => {
    if (!isMenuKey(event)) return;
    const next = {
      file: f.path,
      side,
      ...contextPick(pickForSide(picked, f, side), r[side]!),
    };
    if (openLineMenu(next, event.currentTarget, menuPoint(event.currentTarget))) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const act = (event: {
    key: string;
    shiftKey: boolean;
    target: EventTarget | null;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    preventDefault: () => void;
  }) => {
    // The canvas listener runs before React handles arrow navigation inside controls.
    const target = event.target as HTMLElement;
    if (
      target.closest("select,[role=menu]") ||
      (event.key.startsWith("Arrow") && target.closest("[role=radiogroup], [role=listbox]"))
    )
      return;
    if (captured?.supplied && event.key === "Escape") {
      if (!picked) return;
      root.current?.focus({ preventScroll: true });
    }
    const run = {
      j: () => hunkStep(1),
      k: () => hunkStep(-1),
      n: () => fileStep(1),
      p: () => fileStep(-1),
      ArrowDown: () => move(1, event.shiftKey),
      ArrowUp: () => move(-1, event.shiftKey),
      c: comment,
      a: attachPick,
      s: () => wide && setSplit(!split),
      w: () => setWrap(!wrap),
      Escape: () => (writing ? setWriting(null) : setPicked(null)),
    }[keyOf(event)];
    if (!run) return;
    event.preventDefault();
    run();
  };
  // The keys work wherever focus is in the view, such as on its file tree, unless another surface there has its own.
  const latest = useRef(act);
  latest.current = act;
  useEffect(() => {
    const scope = root.current?.closest(".canvas");
    if (!scope) return;
    const listen = (event: KeyboardEvent) => {
      const owner = (event.target as HTMLElement).closest("[data-keys]");
      if (owner && owner !== root.current) return;
      if (!owner && (captured?.supplied || picker || scope.querySelector(".rv-diff") !== root.current)) return;
      latest.current(event);
    };
    scope.addEventListener("keydown", listen as EventListener);
    return () => scope.removeEventListener("keydown", listen as EventListener);
  }, []);
  const onOwnKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (isMenuKey(event) && picked && event.target === event.currentTarget) {
      const source = root.current?.querySelector<HTMLElement>("[data-head]") ?? event.currentTarget;
      if (openLineMenu(picked, source, menuPoint(source))) event.preventDefault();
      return;
    }
    if (root.current?.closest(".canvas")) return;
    act(event);
  };

  const saveAt = (text: string) => {
    if (!picked || !place) return;
    if (writing?.id) save({ ...mine.find((c) => c.id === writing.id)!, text });
    else
      save({
        source,
        scope: `${picked.file}\n${picked.side}`,
        from,
        to,
        label: place.label,
        ref: place.ref,
        quote: place.quote,
        text,
      });
    setWriting(null);
    root.current?.focus({ preventScroll: true });
  };
  // A patched file's new side, when it is readable at its path and agrees with every line the patch shows of it.
  const fullOf = (f: FilePatch) => {
    if (f.full) return f.full;
    const read = sides?.[files.indexOf(f)];
    if (!read?.ok || f.binary || f.status === "deleted") return null;
    const lines = read.text.replace(/\n$/, "").split("\n");
    return rowsOf(f).every((r) => r.new === null || lines[r.new - 1] === r.text) ? lines : null;
  };
  const replies = annotations.filter((a) => a.re);
  const editingAt = (f: FilePatch, side: Side, line: number, comments: typeof mine) => {
    const here = picked?.file === f.path && picked.side === side && to === line;
    return writing && (writing.id ? comments.some((c) => c.id === writing.id) && writing : here && writing);
  };
  const hang = (f: FilePatch, side: Side, line: number | null, placed: Set<Note>) => {
    if (line === null) return null;
    const notes = annotations.filter(
      (a) => (!a.path || a.path === f.path) && (a.side ?? "new") === side && a.line === line,
    );
    notes.forEach((note) => placed.add(note));
    const comments = mine.filter((c) => c.scope === `${f.path}\n${side}` && c.to === line);
    const editing = editingAt(f, side, line, comments);
    return (
      <Hanging
        notes={notes}
        replies={replies}
        sent={recorded.filter((s) => s.file === f.path && s.side === side && s.to === line)}
        comments={comments}
        editing={editing ?? false}
        label={place?.label ?? ""}
        onSave={saveAt}
        onCancel={() => (setWriting(null), root.current?.focus({ preventScroll: true }))}
        onEdit={(c) => (
          setPicked({ file: f.path, side, anchor: c.from, head: c.to }),
          setWriting({ id: c.id, text: c.text })
        )}
        onRemove={remove}
      />
    );
  };
  const inPick = (f: FilePatch, r: Row) =>
    contiguous && picked ? onSide(f, r, picked.side) : picked?.file === f.path && r.at >= atFrom && r.at <= atTo;
  const onSide = (f: FilePatch, r: Row | null, side: Side) =>
    !!r && picked?.file === f.path && picked.side === side && r[side] !== null && r[side]! >= from && r[side]! <= to;
  const isHead = (f: FilePatch, r: Row | null, side: Side) =>
    !!r && picked?.file === f.path && picked.side === side && r[side] === picked.head;
  const lang = (f: FilePatch, r: Row) => overlay(paint(r.text, f.path)[0] ?? [], r.marks, "chg");
  const ln = (f: FilePatch, r: Row | null, side: Side) =>
    r && r[side] !== null ? (
      <button
        className="d-ln"
        aria-label={`${side} line ${r[side]}`}
        aria-pressed={onSide(f, r, side)}
        title={`Select ${side} line ${r[side]} · Shift-click to extend${contiguous ? " within this hunk" : ""}`}
        data-head={isHead(f, r, side) || undefined}
        onClick={(e) => click(f, side, r[side]!, e.shiftKey)}
        onContextMenu={(e) => contextLine(e, f, r, side, true)}
        onKeyDown={(e) => lineMenuKey(e, f, r, side)}
      >
        {r[side]}
      </button>
    ) : (
      <span className="d-ln" />
    );
  const sign = (r: Row | null) => <span className="d-sign">{r?.kind === "+" ? "+" : r?.kind === "-" ? "−" : ""}</span>;
  const code = (f: FilePatch, r: Row | null) => <code className="d-code">{r && <Segs segs={lang(f, r)} />}</code>;

  const plain = (f: FilePatch, full: string[], line: { old: number; new: number }) => {
    const r: Row = { kind: " ", text: full[line.new - 1]!, old: line.old, new: line.new, at: 0 };
    const cell = (n: number) => <span className="d-ln">{n}</span>;
    return sideBySide ? (
      <div key={line.new} className="d-pair">
        <div className="d-row" data-kind=" ">
          {cell(line.old)}
          {sign(r)}
          {code(f, r)}
        </div>
        <div className="d-row" data-kind=" ">
          {cell(line.new)}
          {sign(r)}
          {code(f, r)}
        </div>
      </div>
    ) : (
      <div key={line.new} className="d-line">
        <div className="d-row" data-kind=" ">
          {cell(line.old)}
          {cell(line.new)}
          {sign(r)}
          {code(f, r)}
        </div>
      </div>
    );
  };
  // The unchanged lines a patch leaves out: a count, which opens them when the file's new side is readable.
  const gap = (
    f: FilePatch,
    full: string[] | null,
    key: string,
    lines: { old: number; new: number }[],
    count: number,
  ) => {
    if (!count) return null;
    const words = `${count} unchanged ${count === 1 ? "line" : "lines"}`;
    if (!full) return <span className="d-fold">{words}</span>;
    if (opened.has(`${f.path}\n${key}`)) return lines.map((line) => plain(f, full, line));
    return (
      <button
        className="d-fold"
        aria-label={`Show ${words}`}
        onClick={() => setOpened((now) => new Set(now).add(`${f.path}\n${key}`))}
      >
        {words}
      </button>
    );
  };

  const rowMenu = (f: FilePatch, r: Row | null, side?: Side) =>
    r
      ? {
          "data-old": !side || side === "old" ? (r.old ?? undefined) : undefined,
          "data-new": !side || side === "new" ? (r.new ?? undefined) : undefined,
          onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
            if (event.button === 2) event.preventDefault();
          },
          onContextMenu: (event: ReactMouseEvent<HTMLElement>) => contextLine(event, f, r, side),
        }
      : {};

  const body = (f: FilePatch) => {
    const placed = new Set<Note>();
    const full = fullOf(f);
    const around = full ? unchanged(f, full) : null;
    const shownGap = (hi: number) =>
      full && opened.has(`${f.path}\n${hi}`) ? gap(f, full, String(hi), around!.before[hi]!, f.hunks[hi]!.gap) : null;
    const rows = f.hunks.map((h, hi) => (
      <div key={hi} className="d-hunk">
        {shownGap(hi)}
        <p className="d-hunk-head" data-current={(captured && hunks[currentHunk]?.h === h) || undefined}>
          {!shownGap(hi) && gap(f, full, String(hi), around?.before[hi] ?? [], h.gap)}
          <span className="d-range">{h.head}</span>
          {h.section && <span className="d-section">{h.section}</span>}
        </p>
        {sideBySide
          ? h.split!.map(([a, b], i) => (
              <div key={i} className="d-pair">
                <div
                  className="d-row"
                  data-kind={a?.kind ?? "none"}
                  aria-selected={onSide(f, a, "old")}
                  {...rowMenu(f, a, "old")}
                >
                  {ln(f, a, "old")}
                  {sign(a)}
                  {code(f, a)}
                </div>
                <div
                  className="d-row"
                  data-kind={b?.kind ?? "none"}
                  aria-selected={onSide(f, b, "new")}
                  {...rowMenu(f, b, "new")}
                >
                  {ln(f, b, "new")}
                  {sign(b)}
                  {code(f, b)}
                </div>
                <div className="d-at-old">{hang(f, "old", a?.old ?? null, placed)}</div>
                <div className="d-at-new">{hang(f, "new", b?.new ?? null, placed)}</div>
              </div>
            ))
          : h.rows.map((r) => (
              <div key={r.at} className="d-line">
                <div className="d-row" data-kind={r.kind} aria-selected={inPick(f, r)} {...rowMenu(f, r)}>
                  {ln(f, r, "old")}
                  {ln(f, r, "new")}
                  {sign(r)}
                  {code(f, r)}
                </div>
                {hang(f, "old", r.old, placed)}
                {hang(f, "new", r.new, placed)}
              </div>
            ))}
      </div>
    ));
    const unplaced = annotations.filter(
      (a) => a.line !== undefined && (!a.path || a.path === f.path) && !placed.has(a),
    );
    const tail = around && around.after.length > 0 && (
      <div className="d-hunk">
        {opened.has(`${f.path}\nend`) ? (
          gap(f, full, "end", around.after, around.after.length)
        ) : (
          <p className="d-hunk-head">{gap(f, full, "end", around.after, around.after.length)}</p>
        )}
      </div>
    );
    return (
      <>
        {rows}
        {tail}
        {unplaced.map((note, i) => (
          <AgentNote key={i} note={note} where={`${note.side === "old" ? "old " : ""}line ${note.line}`} />
        ))}
      </>
    );
  };

  const pair = toolbarPair(files);
  const fold = (f: FilePatch, open: boolean) => (
    <button
      className="d-toggle"
      aria-expanded={open}
      aria-label={`${open ? "Fold" : "Open"} ${f.path}`}
      onClick={() =>
        setClosed((s) => (s.has(f.path) ? new Set([...s].filter((p) => p !== f.path)) : new Set([...s, f.path])))
      }
    />
  );
  const fileHeader = (f: FilePatch, open: boolean, isViewed: boolean) => (
    <header className="d-file-head">
      {fold(f, open)}
      {f.status === "compared" && (
        <>
          <PathName path={f.from!} />
          <span className="d-status">→</span>
        </>
      )}
      <PathName path={f.path} />
      {f.status !== "modified" && f.status !== "compared" && (
        <span className="d-status">{f.status === "renamed" ? `renamed from ${f.from}` : STATUS[f.status]}</span>
      )}
      {f.binary && <span className="d-status">binary</span>}
      {f.facts.length > 0 && <span className="d-status">{f.facts.join(" ")}</span>}
      <span className="d-counts">
        <Counts
          drafts={mine.filter((c) => c.scope.startsWith(`${f.path}\n`)).length}
          sent={recorded.filter((s) => s.file === f.path).length}
        />
        <span className="d-add">+{f.added}</span> <span className="d-del">−{f.removed}</span>
      </span>
      {model.viewed && (
        <label className="d-viewed">
          <input
            type="checkbox"
            checked={isViewed}
            onChange={() => {
              toggleViewed(f.path);
              setClosed((s) => (isViewed ? new Set([...s].filter((p) => p !== f.path)) : new Set([...s, f.path])));
            }}
          />
          viewed
        </label>
      )}
    </header>
  );
  const fileBody = (f: FilePatch) => (
    <div className="d-body">
      {f.unavailable ? (
        <p className="rv-empty">Patch unavailable.</p>
      ) : f.binary ? (
        <p className="rv-empty">{captured ? "Binary change · No text lines to select." : "Binary"}</p>
      ) : !f.hunks.length ? (
        f.status !== "compared" && (
          <p className="rv-empty">{f.status === "renamed" ? "Contents unchanged." : "No line changes."}</p>
        )
      ) : captured ? (
        body(f)
      ) : (
        <div className="d-scroll">{body(f)}</div>
      )}
    </div>
  );
  const layoutTools = () => (
    <span className="rv-tools">
      {wide && (
        <ReviewSwitch
          label="Layout"
          title={keyTitle(KEYS.view.split)}
          options={["Unified", "Split"]}
          index={split ? 1 : 0}
          choose={(i) => setSplit(i === 1)}
        />
      )}
      <button
        className="rv-toggle"
        role="switch"
        aria-checked={wrap || sideBySide}
        disabled={sideBySide}
        title={sideBySide ? "Lines wrap in split layout" : keyTitle(KEYS.view.wrap)}
        onClick={() => setWrap(!wrap)}
      >
        Wrap
      </button>
    </span>
  );
  const captionStats = () => (
    <span className="rv-fact">
      {picker && file ? "Total " : ""}
      {!picker && !single && model.viewed ? `${files.length} ${files.length === 1 ? "file" : "files"} ` : ""}
      <span className="d-add">+{totals[0]}</span> <span className="d-del">−{totals[1]}</span>
      {!single && model.viewed && viewed.size > 0 && ` · ${files.filter((f) => viewed.has(f.path)).length} viewed`}
    </span>
  );
  const captionIdentity = () =>
    single ? (
      <>
        {(model.viewed || captured?.supplied) && !single.unavailable && (
          <label className="d-viewed">
            <input type="checkbox" checked={viewed.has(single.path)} onChange={() => toggleViewed(single.path)} />{" "}
            viewed
          </label>
        )}
        <Counts drafts={mine.length} sent={recorded.length} />
      </>
    ) : (
      <span className="rv-src" title={model.hint}>
        {model.title}
      </span>
    );
  const pickedActions = () =>
    picked && picked.file === file && captured?.supplied ? (
      <span className="rv-pick">
        <span className="rv-picked">
          {picked.side} {lineLabel(from, to)}
        </span>
        {captured.select && (
          <button
            className="btn small"
            type="button"
            aria-keyshortcuts="c"
            title="Focus review action (C)"
            onClick={() => captured.select?.({ file: picked.file, side: picked.side, start: from, end: to })}
          >
            Review selection
          </button>
        )}
        <button
          className="btn small"
          type="button"
          aria-label="Selection actions"
          title="Selection actions"
          aria-haspopup="menu"
          onClick={(e) => openLineMenu(picked, e.currentTarget, menuPoint(e.currentTarget))}
        >
          ⋯
        </button>
      </span>
    ) : place ? (
      <PickActions
        label={captured ? `${picked!.side} ${lineLabel(from, to)}` : place.label}
        onComment={comment}
        onAttach={attachPick}
      />
    ) : null;
  const patchActions = () => (
    <>
      {captured?.onAskAuthor && (
        <button
          type="button"
          className="btn small"
          onClick={() =>
            captured.onAskAuthor?.(
              picked && place ? { side: picked.side, from, to, ref: place.ref, quote: place.quote } : undefined,
            )
          }
        >
          Ask
        </button>
      )}
      {captured && !captured.supplied && !place && (
        <button
          type="button"
          className="btn small"
          onClick={() => attach(`file:${source}@${model.revision}`)}
          title="Attach patch"
        >
          ＋ Attach
        </button>
      )}
    </>
  );

  const caption = () => (
    <figcaption ref={bar} className="rv-bar">
      {pair && fold(pair, !closed.has(pair.path))}
      {captionIdentity()}
      {picker}
      {pair && <Counts drafts={mine.length} sent={recorded.length} />}
      {!single?.binary && captionStats()}
      {single && <PatchOverview file={single} picked={picked} pick={(row) => pickRow(single, row)} />}
      {captured && <HunkTools hunks={hunks} current={currentHunk} jump={jump} />}
      {layoutTools()}

      {patchActions()}
      {!captured?.supplied && pickedActions()}
    </figcaption>
  );
  const emptyState = () => (
    <>
      {!files.length && <p className="rv-empty">No changes.</p>}
      {model.files.length === 1 && !model.files[0]!.hunks.length && model.files[0]!.status === "compared" && (
        <p className="rv-empty">No difference.</p>
      )}
    </>
  );

  const content = (
    <>
      {emptyState()}
      {shown.map((f) => {
        const open = !closed.has(f.path);
        const isViewed = viewed.has(f.path);
        return (
          <section key={f.path} className="d-file" data-file={f.path} data-viewed={isViewed || undefined}>
            {!single && !pair && fileHeader(f, open, isViewed)}
            {(single || open) && fileBody(f)}
          </section>
        );
      })}
      {replies
        .filter((note) => !recorded.some((s) => s.ref === note.re))
        .map((note, i) => (
          <AgentNote key={i} note={note} where="reply" />
        ))}
    </>
  );
  const footer = () =>
    captured && (
      <footer className="git-patch-footer">
        <CaptureCoverage files={files} supplied={Boolean(captured.supplied)} />
        {captured.supplied && single?.from && <bdi>Renamed from {single.from}</bdi>}
        {hunks.length > 0 && <span>J/K hunks · Shift-click to extend</span>}
        {captured.supplied && pickedActions()}
        {captured.evidence}
      </footer>
    );
  return (
    <figure
      ref={root}
      className={surfaceClass(sideBySide, wrap, model.prose)}
      data-captured={captured ? true : undefined}
      data-fill={captured?.compact || undefined}
      tabIndex={0}
      data-keys
      onKeyDown={onOwnKey}
      aria-label={`Changes in ${model.title}`}
    >
      {caption()}
      <DiffContent captured={Boolean(captured)}>{content}</DiffContent>
      {footer()}
      {menu.menu}
    </figure>
  );
}

// ---------- a file list ----------

type Listed = {
  path: string;
  added?: number | undefined;
  removed?: number | undefined;
  status?: string | undefined;
  drafts?: number;
  sent?: number;
  viewed?: boolean;
};

export function Files({
  items,
  selected,
  onSelect,
}: {
  items: Listed[];
  selected: string | null;
  onSelect: (path: string | null) => void;
}) {
  const folders = Map.groupBy(items, (item) => item.path.slice(0, item.path.lastIndexOf("/") + 1));
  const order = [null, ...[...folders.values()].flat().map((i) => i.path)];
  const step = (event: ReactKeyboardEvent) => {
    const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const next = order[order.indexOf(selected) + delta];
    if (next !== undefined) onSelect(next);
  };
  const sum = (key: "added" | "removed") => items.reduce((t, i) => t + (i[key] ?? 0), 0);
  const counts = (added?: number, removed?: number) => (
    <span className="d-counts">
      {added !== undefined && <span className="d-add">+{added}</span>}{" "}
      {removed !== undefined && <span className="d-del">−{removed}</span>}
    </span>
  );
  return (
    <div className="rv-files" role="listbox" aria-label="Changed files" tabIndex={0} onKeyDown={step}>
      <div role="option" aria-selected={selected === null} className="rv-file all" onClick={() => onSelect(null)}>
        <span className="rv-name">All files</span>
        <span className="rv-fact">{items.length}</span>
        {counts(sum("added"), sum("removed"))}
      </div>
      {[...folders].map(([folder, list]) => (
        <div key={folder} className="rv-folder">
          {folder && <p className="rv-dir">{folder}</p>}
          {list.map((item) => (
            <div
              key={item.path}
              role="option"
              aria-selected={selected === item.path}
              data-viewed={item.viewed || undefined}
              className="rv-file"
              title={item.path}
              onClick={() => onSelect(item.path)}
            >
              <span className="rv-name">{fileName(item.path)}</span>
              {item.status && <span className="d-status">{item.status}</span>}
              {item.viewed && <span className="rv-fact">viewed</span>}
              <span className="d-counts">
                <Counts drafts={item.drafts ?? 0} sent={item.sent ?? 0} />
                {counts(item.added, item.removed)}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function PatchFiles({
  patch,
  selected,
  onSelect,
}: {
  patch: string;
  selected: string | null;
  onSelect: (path: string | null) => void;
}) {
  const { dir } = useView();
  const file = useViewFile(patch);
  const model = useMemo(() => (file?.ok ? patchModel(patch, file) : null), [file?.text, file?.revision]);
  const [viewed] = useViewed(model?.viewed ?? null);
  const { drafts, sent } = useReview(dir);
  if (!file) return null;
  if (!file.ok || !model) return <p className="view-error">{file.text}</p>;
  const recorded = model.find(sent);
  return (
    <Files
      items={model.files.map((f) => ({
        path: f.path,
        added: f.added,
        removed: f.removed,
        status: f.binary ? "binary" : STATUS[f.status] || undefined,
        drafts: drafts.filter((c) => c.source === patch && c.scope.startsWith(`${f.path}\n`)).length,
        sent: recorded.filter((s) => s.file === f.path).length,
        viewed: viewed.has(f.path),
      }))}
      selected={selected}
      onSelect={onSelect}
    />
  );
}
