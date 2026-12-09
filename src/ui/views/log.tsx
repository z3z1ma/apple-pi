// Log: lines with their terminal colours, numbered, searched in place and drawn only where they can be seen.
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { evidence as schemas } from "../../instruments/components/evidence.ts";
import type { Renderers } from "./registry.tsx";
import { useWindow } from "./window.ts";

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
    else if (c === 38) i += codes[i + 1] === 5 ? 2 : 4;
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
    for (const m of line.matchAll(/\x1b\[([0-9;]*)([A-Za-z])/g)) {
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

function marked(text: string, words: string): ReactNode {
  if (!words) return text;
  const parts: ReactNode[] = [];
  const lower = text.toLowerCase();
  let at = 0;
  for (let i = lower.indexOf(words); i >= 0; i = lower.indexOf(words, i + words.length)) {
    parts.push(
      text.slice(at, i),
      <span key={i} className="hit">
        {text.slice(i, i + words.length)}
      </span>,
    );
    at = i + words.length;
  }
  parts.push(text.slice(at));
  return parts;
}

export const log: Renderers<Pick<typeof schemas, "Log">> = {
  Log: ({ props }) => {
    const lines = useMemo(
      () => (typeof props.lines === "string" ? props.lines.replace(/\n$/, "").split("\n") : props.lines),
      [props.lines],
    );
    const painted = useMemo(() => paint(lines), [lines]);
    const [query, setQuery] = useState("");
    const words = query.trim().toLowerCase();
    const shown = useMemo(
      () =>
        painted.flatMap((runs, i) =>
          !words ||
          runs
            .map((r) => r.text)
            .join("")
            .toLowerCase()
            .includes(words)
            ? [i]
            : [],
        ),
      [painted, words],
    );
    const drawn = useWindow<HTMLOListElement>(shown.length);
    const scroller = useRef<HTMLDivElement>(null);
    const [atEnd, setAtEnd] = useState(true);
    useLayoutEffect(() => {
      if (props.follow && atEnd && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
    }, [props.follow, lines.length, words]);
    const width = String(lines.length).length;
    return (
      <figure className="view-log" data-follow={props.follow || undefined}>
        <label className="table-filter">
          <input
            type="search"
            placeholder="Find"
            aria-label="Find in lines"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="table-count">{words ? `${shown.length} of ${lines.length}` : lines.length} lines</span>
        </label>
        <div
          ref={scroller}
          className="log-scroll"
          tabIndex={0}
          aria-label={`${lines.length} lines`}
          onScroll={(e) =>
            setAtEnd(e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 2)
          }
        >
          <ol ref={drawn.ref} className="log-lines" style={{ "--n": `${width}ch` } as CSSProperties}>
            {drawn.before > 0 && <li aria-hidden="true" style={{ height: drawn.before }} />}
            {shown.slice(drawn.start, drawn.end).map((i) => (
              <li key={i} data-row="">
                <span className="log-n">{i + 1}</span>
                <span className="log-text">
                  {painted[i]!.map((r, k) => (
                    <span key={k} data-tone={r.tone} data-bold={r.bold || undefined} data-dim={r.dim || undefined}>
                      {marked(r.text, words)}
                    </span>
                  ))}
                </span>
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
