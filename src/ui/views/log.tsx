// Log: lines with their terminal colours, numbered, searched in place and drawn only where they can be seen.
import { useLayoutEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { evidence as schemas } from "../../instruments/components/evidence.ts";
import type { Renderers } from "./registry.tsx";
import { useBoundedRows } from "./window.ts";

type Look = { tone?: string | undefined; bold?: boolean; dim?: boolean };
type Run = Look & { text: string };

const TONES: Record<number, string> = {
  30: "faint",
  31: "fail",
  32: "ok",
  33: "attn",
  34: "dim",
  35: "dim",
  36: "dim",
  37: "full",
};

// SGR changes persist across lines; extended colour parameters are skipped as a unit.
function sgr(look: Look, codes: number[]): Look {
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i]!;
    if (c === 0) look = {};
    else if (c === 1) look = { ...look, bold: true };
    else if (c === 2) look = { ...look, dim: true };
    else if (c === 22) look = { ...look, bold: false, dim: false };
    else if (c === 39) look = { ...look, tone: undefined };
    else if ([38, 48, 58].includes(c)) i += codes[i + 1] === 5 ? 2 : 4;
    else look = color(look, c);
  }
  return look;
}

function color(look: Look, code: number): Look {
  const tone = TONES[code >= 90 ? code - 60 : code];
  return tone ? { ...look, tone } : look;
}

function paint(lines: string[]): Run[][] {
  let look: Look = {};
  return lines.map((line) => {
    const runs: Run[] = [];
    let at = 0;
    // ESC marks an ANSI control sequence.
    // oxlint-disable-next-line no-control-regex
    for (const m of line.matchAll(/\x1b\[([0-?]*)(?:[ -/]*)([@-~])/g)) {
      if (m.index > at) runs.push({ ...look, text: line.slice(at, m.index) });
      at = m.index + m[0].length;
      if (m[2] !== "m") continue;
      const codes = m[1] ? m[1].split(";").map(Number) : [0];
      look = sgr(look, codes);
    }
    if (at < line.length) runs.push({ ...look, text: line.slice(at) });
    // Strip non-SGR terminal control sequences from displayed text.
    // oxlint-disable-next-line no-control-regex
    return runs.map((r) => ({ ...r, text: r.text.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)?|\x1b.|\r/g, "") }));
  });
}

// Locate hits in the same plain line that was searched, then split at colour boundaries.
function marked(runs: Run[], plain: string, find: RegExp | null) {
  const hits = find ? [...plain.matchAll(new RegExp(find, "giu"))] : [];
  let hit = 0;
  let start = 0;
  return runs.map((r, k) => {
    const end = start + r.text.length;
    const parts: ReactNode[] = [];
    let at = start;
    while (hits[hit] && hits[hit]!.index < end) {
      const match = hits[hit]!;
      const until = match.index + match[0].length;
      if (match.index > at) parts.push(plain.slice(at, match.index));
      at = Math.min(end, until);
      parts.push(
        <span className="hit" key={hit}>
          {plain.slice(Math.max(start, match.index), at)}
        </span>,
      );
      if (until > end) break;
      hit++;
    }
    parts.push(plain.slice(at, end));
    start = end;
    return (
      <span key={k} data-tone={r.tone} data-bold={r.bold || undefined} data-dim={r.dim || undefined}>
        {parts}
      </span>
    );
  });
}

export const log: Renderers<Pick<typeof schemas, "Log">> = {
  Log: ({ props }) => {
    const lines = useMemo(
      () => (typeof props.lines === "string" ? props.lines.replace(/\n$/, "").split("\n") : props.lines),
      [props.lines],
    );
    const painted = useMemo(
      () => paint(lines).map((runs, i) => ({ runs, i, plain: runs.map((r) => r.text).join("") })),
      [lines],
    );
    const [query, setQuery] = useState("");
    const words = query.trim();
    const find = useMemo(
      () => (words ? new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu") : null),
      [words],
    );
    const shown = useMemo(() => (find ? painted.filter(({ plain }) => find.test(plain)) : painted), [painted, find]);
    const drawn = useBoundedRows<HTMLOListElement>(shown.length, 18);
    const [atEnd, setAtEnd] = useState(true);
    const latest = () => {
      const port = drawn.box.current;
      if (port) port.scrollTop = port.scrollHeight;
    };
    useLayoutEffect(() => {
      if (props.follow && atEnd) latest();
    });
    useLayoutEffect(() => {
      if (drawn.box.current && !(props.follow && atEnd)) drawn.box.current.scrollTop = 0;
    }, [words]);
    const width = String(lines.length).length;
    return (
      <figure className="view-log" data-follow={props.follow || undefined}>
        <div className="table-filter">
          <input
            type="search"
            placeholder="Filter lines"
            aria-label="Find in lines"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape" && query) {
                e.stopPropagation();
                setQuery("");
              }
              if (e.key === "Enter") {
                e.preventDefault();
                drawn.box.current?.focus();
              }
            }}
          />
          <span className="table-count" aria-live="polite">
            {words ? `${shown.length} of ${lines.length}` : lines.length} {lines.length === 1 ? "line" : "lines"}
          </span>
          {props.follow && !atEnd && (
            <button
              className="btn small"
              type="button"
              onClick={() => {
                latest();
                setAtEnd(true);
                drawn.box.current?.focus({ preventScroll: true });
              }}
            >
              Latest
            </button>
          )}
        </div>
        <div
          ref={drawn.box}
          className="log-scroll"
          tabIndex={0}
          role="region"
          aria-label={`${shown.length} lines`}
          onScroll={(e) =>
            setAtEnd(e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 2)
          }
        >
          <ol ref={drawn.ref} className="log-lines" style={{ "--n": `${width}ch` } as CSSProperties}>
            {drawn.before > 0 && <li aria-hidden="true" style={{ height: drawn.before }} />}
            {shown.slice(drawn.start, drawn.end).map(({ i, runs, plain }, offset) => (
              <li key={i} data-row="" aria-posinset={drawn.start + offset + 1} aria-setsize={shown.length}>
                <span className="log-n">{i + 1}</span>
                <span className="log-text">{marked(runs, plain, find)}</span>
              </li>
            ))}
            {drawn.after > 0 && <li aria-hidden="true" style={{ height: drawn.after }} />}
          </ol>
          {!shown.length && <p className="empty">{words ? "No match." : "No lines yet."}</p>}
        </div>
      </figure>
    );
  },
};
