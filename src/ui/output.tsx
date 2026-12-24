import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { bytes } from "./api.ts";
import { Copy } from "./controls.tsx";
import "./record.css";

// Lines picked inside one entry's output: the entry that holds the output, which stream, and a 1-based range.
export type LineSelection = { entry: string; stream: string; from: number; to: number };
export type Selecting = { selection: LineSelection | null; select: (selection: LineSelection | null) => void };

export const lineOf = (node: Node | null) =>
  (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(".ln");

// How a run of output ended, printed as a mark at the end of its rail; a run still going is marked as running.
export type End = { ok: boolean; label: string; running?: boolean };

type OutputProps = {
  value: string;
  kind?: "stdout" | "stderr" | "";
  entry?: string | undefined;
  selecting?: Selecting | undefined;
  end?: End | undefined;
  head?: boolean;
  tail?: ReactNode;
  start?: number;
  label?: string | undefined;
};

function fittingRows(element: HTMLElement, head: boolean, height: number) {
  const rows = [...element.children] as HTMLElement[];
  let used = 0;
  let count = 0;
  for (const row of head ? rows : rows.reverse()) {
    used += row.offsetHeight;
    if (used > height) break;
    count++;
  }
  return count;
}

function useOutputLayout(value: string, head: boolean) {
  const [open, setOpen] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [long, setLong] = useState(false);
  // Measure only the edge we will show. Grow the sample for tall panes instead
  // of mounting and immediately discarding thousands of numbered lines.
  const [probe, setProbe] = useState(64);
  const [fits, setFits] = useState<number | null>(null);
  const measuring = fits === null && !open;
  const frame = useRef<HTMLPreElement>(null);
  const lines = useMemo(() => value.replace(/\n$/, "").split("\n"), [value]);
  useLayoutEffect(() => setFits(null), [value, open, wrap, head]);
  useLayoutEffect(() => {
    if (!measuring) return;
    const element = frame.current!;
    const height = element.clientHeight;
    if (element.scrollHeight <= height + 1) {
      // A closed <details> has no layout; keep its full searchable contents.
      if (height && probe < lines.length) return setProbe(probe * 2);
      return setFits(lines.length);
    }
    const count = fittingRows(element, head, height);
    if (count === probe && probe < lines.length) return setProbe(probe * 2);
    setFits(Math.max(1, count - 1));
  }, [measuring, probe]);
  const hidden = open ? 0 : Math.max(0, lines.length - (fits ?? probe));
  const first = head ? 0 : hidden;
  const shown = lines.slice(first, first + lines.length - hidden);
  useLayoutEffect(() => {
    if (measuring) return;
    const pre = frame.current!;
    setLong(
      wrap
        ? pre.scrollHeight > shown.length * parseFloat(getComputedStyle(pre).lineHeight) + 1
        : pre.scrollWidth > pre.clientWidth,
    );
  }, [measuring, wrap, shown.length, value]);

  return { open, setOpen, wrap, setWrap, long, frame, lines, shown, first, hidden: measuring ? 0 : hidden, measuring };
}

function cursorFor(picked: LineSelection | null, step: number, first: number, count: number) {
  if (picked) return step > 0 ? picked.to : picked.from;
  return step > 0 ? first - 1 : first + count;
}

function useLinePicking(
  layout: ReturnType<typeof useOutputLayout>,
  { entry, selecting, kind = "", start = 1 }: OutputProps,
) {
  const { frame, measuring, first, shown, lines, setOpen } = layout;
  const picked =
    selecting?.selection && selecting.selection.entry === entry && selecting.selection.stream === kind
      ? selecting.selection
      : null;
  const visible = (line: number) => line - start >= first && line - start < first + shown.length;
  // A picked line is always drawn: picking one in the folded part opens the output.
  useLayoutEffect(() => {
    if (picked && !measuring && (!visible(picked.from) || !visible(picked.to))) setOpen(true);
  }, [picked, measuring]);
  function pick(from: number, to: number) {
    if (entry && selecting) selecting.select({ entry, stream: kind, from: Math.min(from, to), to: Math.max(from, to) });
  }
  function onMouseUp() {
    const chosen = getSelection();
    if (!chosen || chosen.isCollapsed) return;
    const [a, b] = [lineOf(chosen.anchorNode), lineOf(chosen.focusNode)];
    if (a && b && frame.current?.contains(a) && frame.current.contains(b))
      pick(Number(a.dataset.n), Number(b.dataset.n));
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && picked) return selecting!.select(null);
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const cursor = cursorFor(picked, step, start + first, shown.length);
    const next = Math.min(start + lines.length - 1, Math.max(start, cursor + step));
    const anchor = picked && event.shiftKey ? (cursor === picked.to ? picked.from : picked.to) : next;
    if (!visible(next)) setOpen(true);
    pick(anchor, next);
    requestAnimationFrame(() =>
      frame.current?.querySelector(`[data-n="${next}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  }
  return { picked, onMouseUp, onKeyDown };
}

function StreamLabel({ kind, label }: { kind: string; label: string | undefined }) {
  return (kind || label) && <span className="stream-label">{label ?? kind}</span>;
}

function OutputEnd({ end }: { end: End | undefined }) {
  return end && <span className={`out-end${end.running ? " run" : end.ok ? " ok" : " bad"}`}>{end.label}</span>;
}

function OutputTools({
  long,
  wrap,
  setWrap,
  value,
}: {
  long: boolean;
  wrap: boolean;
  setWrap: (wrap: boolean) => void;
  value: string;
}) {
  return (
    <span className="out-tools">
      {(long || !wrap) && (
        <button type="button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          Wrap
        </button>
      )}
      <Copy value={value} label="Copy output" />
    </span>
  );
}

function outputClass(kind: string, measuring: boolean, wrap: boolean) {
  return `${kind === "stderr" ? "err-lines" : ""}${measuring ? " measure" : ""}${wrap ? "" : " nowrap"}`;
}

function outputLabel(entry: string | undefined, label: string | undefined, kind: string, total: number) {
  return entry ? `${label || kind || "output"}, ${total} lines` : undefined;
}

function OutputLines({
  frame,
  kind,
  measuring,
  wrap,
  entry,
  label,
  total,
  onMouseUp,
  onKeyDown,
  shown,
  start,
  first,
  tail,
  picked,
}: {
  frame: React.RefObject<HTMLPreElement | null>;
  kind: string;
  measuring: boolean;
  wrap: boolean;
  entry: string | undefined;
  label: string | undefined;
  total: number;
  shown: string[];
  start: number;
  first: number;
  tail: ReactNode;
} & ReturnType<typeof useLinePicking>) {
  return (
    <pre
      ref={frame}
      className={outputClass(kind, measuring, wrap)}
      tabIndex={entry ? 0 : undefined}
      data-entry={entry}
      data-stream={kind}
      aria-label={outputLabel(entry, label, kind, total)}
      onMouseUp={entry ? onMouseUp : undefined}
      onKeyDown={entry ? onKeyDown : undefined}
    >
      {shown.map((line, i) => {
        const n = start + first + i;
        return (
          <span key={n} className={`ln${picked && n >= picked.from && n <= picked.to ? " picked" : ""}`} data-n={n}>
            {line}
            {i === shown.length - 1 && tail}
            {"\n"}
          </span>
        );
      })}
    </pre>
  );
}

// Output on a hairline rail with numbered lines. Lines are picked with the mouse or, with the output focused, with
// the arrow keys. Output taller than its place folds to whole lines at its end (or its head), with the count of the
// rest printed on the rail; it expands in place. Lines are numbered from start, so a code block counts the lines of
// the message that holds it.
export function Output(props: OutputProps) {
  const { value, kind = "", entry, end, head = false, start = 1, label } = props;
  const layout = useOutputLayout(value, head);
  const { open, setOpen, wrap, setWrap, long, frame, lines, shown, first, hidden, measuring } = layout;
  const { picked, onMouseUp, onKeyDown } = useLinePicking(layout, props);
  const fold = (where: string) => (
    <button type="button" className="out-fold" onClick={() => setOpen(true)}>
      {hidden} {where} {hidden === 1 ? "line" : "lines"} · {bytes(new Blob([value]).size)}
    </button>
  );

  return (
    <div className={`output ${kind}`}>
      <StreamLabel kind={kind} label={label} />
      <OutputTools {...{ long, wrap, setWrap, value }} />
      {hidden > 0 && !head && fold("earlier")}
      <OutputLines
        {...{
          frame,
          kind,
          measuring,
          wrap,
          entry,
          label,
          total: lines.length,
          onMouseUp,
          onKeyDown,
          shown,
          start,
          first,
          tail: props.tail,
          picked,
        }}
      />
      {hidden > 0 && head && fold("more")}
      {open && (
        <button type="button" className="out-fold" onClick={() => setOpen(false)}>
          fold
        </button>
      )}
      <OutputEnd end={end} />
    </div>
  );
}
