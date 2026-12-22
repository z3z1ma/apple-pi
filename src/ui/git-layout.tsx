import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { personalKey } from "./identity.ts";
import { SplitPanes } from "./split-panes.tsx";

type Split = "rows" | "columns";
type Focus = "history" | "review";
type Layout = Split | Focus;
const choices = [
  ["columns", "Side by side", "M8 2v12"],
  ["rows", "Stacked", "M1 8h14"],
  ["history", "History only", "M3 5h10M3 8h8M3 11h9"],
  ["review", "Changes only", "M4 8h3M5.5 6.5v3M9 8h3"],
] as const;

// Store geometry choices only, never the current selection or temporary focus.
function useChoice<T extends string>(key: string, allowed: readonly T[]) {
  const [choice, setChoice] = useState(() => {
    try {
      const raw = localStorage.getItem(personalKey(key));
      return allowed.find((item) => item === raw);
    } catch {
      return undefined;
    }
  });
  return [
    choice,
    (next: T) => {
      setChoice(next);
      try {
        localStorage.setItem(personalKey(key), next);
      } catch {
        // Keep the in-memory choice when browser storage is unavailable.
      }
    },
  ] as const;
}

function useWidthBand(threshold: number, wide = Infinity) {
  const ref = useRef<HTMLDivElement>(null);
  const [band, setBand] = useState<"narrow" | "regular" | "wide">("narrow");
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () =>
      setBand(element.clientWidth >= wide ? "wide" : element.clientWidth >= threshold ? "regular" : "narrow");
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [threshold, wide]);
  return [ref, band] as const;
}

export function useGitLayout(graph: boolean) {
  // Base the default on the workbench, not the space left over: folding or
  // resizing branches should never rotate the split under the reader.
  const [workspace, band] = useWidthBand(796, 1206);
  const [split, setSplit] = useChoice("apple-pi:git-split", ["rows", "columns"] as const);
  const [rail, setRail] = useChoice("apple-pi:git-rail", ["open", "closed"] as const);
  const [focus, setFocus] = useState<Focus | undefined>(graph ? undefined : "review");
  const direction = split ?? (band === "wide" ? "columns" : "rows");
  const choose = (next: Layout, expanded: boolean) => {
    if (next === "rows" || next === "columns") {
      setSplit(next);
      setFocus(undefined);
    } else setFocus(!expanded && next === focus ? undefined : next);
  };
  return {
    workspace,
    desktop: band !== "narrow",
    direction,
    focus,
    setFocus,
    choose,
    folded: rail === "closed",
    toggle: () => setRail(rail === "closed" ? "open" : "closed"),
  };
}

export function GitLayout({
  layout,
  expanded,
  restore,
}: {
  layout: ReturnType<typeof useGitLayout>;
  expanded: boolean;
  restore: () => void;
}) {
  const { focus, direction, choose, folded, toggle } = layout;
  const label = folded || expanded ? "Show branches" : "Hide branches";
  return (
    <div className="git-layout" role="group" aria-label="Git layout">
      <button
        type="button"
        className="git-toggle-refs"
        aria-label={label}
        title={label}
        aria-expanded={!folded && !expanded}
        onClick={() => {
          restore();
          if (!expanded || folded) toggle();
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1" y="2" width="14" height="12" rx="1" />
          <path d="M6 2v12M3.5 4v8" />
        </svg>
        Branches
      </button>
      {choices.map(([id, text, path]) => (
        <button
          type="button"
          key={id}
          data-layout={id}
          title={text}
          aria-pressed={!expanded && id === (focus ?? direction)}
          onClick={() => {
            restore();
            choose(id, expanded);
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="1" y="2" width="14" height="12" rx="1" />
            <path d={path} />
          </svg>
          {text}
        </button>
      ))}
    </div>
  );
}

// Switching axes must not reparent the patch or reuse a horizontal drag on a vertical split.
export function GitSplit({ history, changes, columns }: { history: ReactNode; changes: ReactNode; columns: boolean }) {
  const [widths, setWidths] = useState([1, 2]);
  const [heights, setHeights] = useState([2, 3]);
  return (
    <SplitPanes
      className="git-center-split"
      direction={columns ? "horizontal" : "vertical"}
      sizes={columns ? widths : heights}
      onSizesChange={columns ? setWidths : setHeights}
      minSizes={columns ? [272, 277] : [150, 220]}
      labels={["History", "Changes"]}
      fill
      paneScroll={false}
    >
      {history}
      {changes}
    </SplitPanes>
  );
}

export function GitChangesSplit({ files, patch }: { files: ReactNode; patch: ReactNode }) {
  const [ref, band] = useWidthBand(549);
  const wide = band !== "narrow";
  const [widths, setWidths] = useState([1, 10]);
  const [heights, setHeights] = useState([1, 2]);
  return (
    <div className="git-changes-split" ref={ref}>
      <SplitPanes
        className="git-lower"
        direction={wide ? "horizontal" : "vertical"}
        sizes={wide ? widths : heights}
        onSizesChange={wide ? setWidths : setHeights}
        minSizes={wide ? [268, 280] : [150, 200]}
        labels={["Details", "Diff"]}
        fill
        paneScroll={false}
      >
        {files}
        <div className="git-patch-slot">{patch}</div>
      </SplitPanes>
    </div>
  );
}
