import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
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

// Output on a hairline rail with numbered lines. Lines are picked with the mouse or, with the output focused, with
// the arrow keys. Output taller than its place folds to whole lines at its end (or its head), with the count of the
// rest printed on the rail; it expands in place. Lines are numbered from start, so a code block counts the lines of
// the message that holds it.
export function Output({
  value,
  kind = "",
  entry,
  selecting,
  end,
  head = false,
  start = 1,
  label,
}: {
  value: string;
  kind?: "stdout" | "stderr" | "";
  entry?: string;
  selecting?: Selecting;
  end?: End;
  head?: boolean;
  start?: number;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [long, setLong] = useState(false);
  const [fits, setFits] = useState<number | null>(null);
  const frame = useRef<HTMLPreElement>(null);
  const lines = useMemo(() => value.replace(/\n$/, "").split("\n"), [value]);
  const picked =
    selecting?.selection && selecting.selection.entry === entry && selecting.selection.stream === kind
      ? selecting.selection
      : null;
  useLayoutEffect(() => setFits(null), [value, open, wrap]);
  useLayoutEffect(() => {
    if (fits !== null || open) return;
    const element = frame.current!;
    if (element.scrollHeight <= element.clientHeight + 1) return setFits(lines.length);
    const rows = [...element.children] as HTMLElement[];
    let used = 0;
    let count = 0;
    for (const row of head ? rows : rows.reverse()) {
      if (used + row.offsetHeight > element.clientHeight) break;
      used += row.offsetHeight;
      count++;
    }
    setFits(Math.max(1, count - 1));
  }, [fits, open]);
  const measuring = fits === null && !open;
  const hidden = open || measuring ? 0 : lines.length - fits!;
  const first = head ? 0 : hidden;
  const shown = lines.slice(first, first + lines.length - hidden);
  // A picked line is always drawn: picking one in the folded part opens the output.
  useLayoutEffect(() => {
    if (picked && !measuring && (picked.from - start < first || picked.to - start >= first + shown.length))
      setOpen(true);
  }, [picked, measuring]);
  useLayoutEffect(() => {
    if (measuring) return;
    const pre = frame.current!;
    setLong(
      wrap
        ? pre.scrollHeight > shown.length * parseFloat(getComputedStyle(pre).lineHeight) + 1
        : pre.scrollWidth > pre.clientWidth,
    );
  }, [measuring, wrap, shown.length, value]);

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
    const cursor = picked
      ? picked.to === picked.from || step > 0
        ? picked.to
        : picked.from
      : step > 0
        ? start + first - 1
        : start + first + shown.length;
    const next = Math.min(start + lines.length - 1, Math.max(start, cursor + step));
    const anchor = picked && event.shiftKey ? (cursor === picked.to ? picked.from : picked.to) : next;
    if (next - start < first || next - start >= first + shown.length) setOpen(true);
    pick(anchor, next);
    requestAnimationFrame(() =>
      frame.current?.querySelector(`[data-n="${next}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  }
  const fold = (where: string) => (
    <button className="out-fold" onClick={() => setOpen(true)}>
      {hidden} {where} {hidden === 1 ? "line" : "lines"} · {bytes(new Blob([value]).size)}
    </button>
  );

  return (
    <div className={`output ${kind}`}>
      {(kind || label) && <span className="stream-label">{label ?? kind}</span>}
      <span className="out-tools">
        {(long || !wrap) && (
          <button type="button" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
            Wrap
          </button>
        )}
        <Copy value={value} />
      </span>
      {hidden > 0 && !head && fold("earlier")}
      <pre
        ref={frame}
        className={`${kind === "stderr" ? "err-lines" : ""}${measuring ? " measure" : ""}${wrap ? "" : " nowrap"}`}
        tabIndex={entry ? 0 : undefined}
        data-entry={entry}
        data-stream={kind}
        aria-label={entry ? `${label || kind || "output"}, ${lines.length} lines` : undefined}
        onMouseUp={entry ? onMouseUp : undefined}
        onKeyDown={entry ? onKeyDown : undefined}
      >
        {shown.map((line, i) => {
          const n = start + first + i;
          return (
            <span key={n} className={`ln${picked && n >= picked.from && n <= picked.to ? " picked" : ""}`} data-n={n}>
              {line}
              {"\n"}
            </span>
          );
        })}
      </pre>
      {hidden > 0 && head && fold("more")}
      {open && (
        <button className="out-fold" onClick={() => setOpen(false)}>
          fold
        </button>
      )}
      {end && <span className={`out-end${end.running ? " run" : end.ok ? " ok" : " bad"}`}>{end.label}</span>}
    </div>
  );
}
