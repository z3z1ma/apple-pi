import {
  Children,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import "./split-panes.css";

export type SplitPanesProps = {
  children?: ReactNode;
  /** Relative sizes; controlled when onSizesChange is supplied, otherwise initial sizes. */
  sizes: readonly number[];
  onSizesChange?: ((sizes: number[]) => void) | undefined;
  direction?: "horizontal" | "vertical" | undefined;
  /** Minimum pane lengths along the split axis, in pixels (default 160). */
  minSizes?: readonly number[] | undefined;
  labels?: readonly string[] | undefined;
  /** Use "external" for a caller-owned toggle with no collapsed gutter. */
  collapsible?: boolean | "external" | undefined;
  /** Controlled first-pane fold state when onFoldChange is supplied. */
  folded?: boolean | undefined;
  onFoldChange?: ((folded: boolean) => void) | undefined;
  fill?: boolean | undefined;
  /** Stack below this container width (also stack whenever horizontal minima cannot fit). */
  stackBelow?: number | undefined;
  /** Fill panes scroll independently by default; opt out when their children manage scrolling. */
  paneScroll?: boolean | undefined;
  className?: string | undefined;
};

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const defaultMinimum = 160;
const internalFoldedGutter = 24;
const percent = (part: number, total: number) => (total > 0 ? Math.round((100 * part) / total) : 0);

function useExtent() {
  const ref = useRef<HTMLDivElement>(null);
  const [extent, setExtent] = useState({ width: 0, height: 0, page: false });
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () =>
      setExtent({
        width: el.clientWidth,
        height: el.clientHeight,
        // In page flow the height comes from our children, not a fixed allocation.
        page: getComputedStyle(el).getPropertyValue("--split-flow").trim() === "page",
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, extent] as const;
}

/** Resize from actual pane lengths, not just the initial weights: grid minimums may have changed the proportions. */
function resized(weights: number[], pixels: number[], minima: number[], first: number, by: number, folded: boolean) {
  const pair = pixels[first]! + pixels[first + 1]!;
  const left = Math.min(Math.max(pixels[first]! + by, minima[first]!), pair - minima[first + 1]!);
  if (left === pixels[first]) return weights;
  const next = [...pixels];
  next[first] = left;
  next[first + 1] = pair - left;
  const start = folded ? 1 : 0;
  const scale = sum(weights.slice(start)) / sum(pixels.slice(start));
  return next.map((px, i) => (i < start ? weights[i]! : Math.max(px * scale, Number.EPSILON)));
}

function trackTemplate(weights: number[], minima: number[], folded: boolean, foldedGutter: number) {
  const scale = Math.min(1, ...weights.slice(folded ? 1 : 0));
  const tracks = weights.map((w, i) => `minmax(${minima[i]}px, ${w / scale}fr)`);
  return tracks
    .map((track, i) => {
      if (i === 0) return folded ? "" : track;
      if (i === 1 && folded) return foldedGutter ? `${foldedGutter}px ${track}` : track;
      return `1px ${track}`;
    })
    .join(" ");
}

type ResizeSnapshot = { weights: number[]; pixels: number[]; minima: number[]; first: number; folded: boolean };
type Drag = ResizeSnapshot & { pointerId: number; at: number };

function keyDelta(e: KeyboardEvent, vertical: boolean) {
  if (e.key === "Home") return -Infinity;
  if (e.key === "End") return Infinity;
  const by = vertical ? { ArrowUp: -16, ArrowDown: 16 }[e.key] : { ArrowLeft: -16, ArrowRight: 16 }[e.key];
  return by && e.shiftKey ? by * 4 : by;
}

// A breakpoint can remove a focused separator. Keep the reader at that boundary,
// on its fold control or the following pane, rather than restarting Tab at the page head.
function keepBoundaryFocus(handle: HTMLDivElement | null) {
  if (!handle) return;
  return () => {
    if (document.activeElement !== handle) return;
    const gutter = handle.parentElement!;
    const target = gutter.querySelector("button") ?? gutter.nextElementSibling;
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  };
}

function SplitHandle({
  label,
  primary,
  vertical,
  value,
  limits,
  snapshot,
  onResize,
}: {
  label: string;
  primary: string;
  vertical: boolean;
  value: number;
  limits: [number, number];
  snapshot: () => ResizeSnapshot;
  onResize: (next: number[]) => void;
}) {
  const drag = useRef<Drag | null>(null);
  const keys = `${vertical ? "Up/Down" : "Left/Right"} to resize · Shift for larger steps · Home/End for limits`;
  const point = (e: PointerEvent<HTMLDivElement>) => (vertical ? e.clientY : e.clientX);
  const apply = ({ weights, pixels, minima, first, folded }: ResizeSnapshot, by: number) => {
    if (pixels[first]! + pixels[first + 1]! <= 0) return;
    onResize(resized(weights, pixels, minima, first, by, folded));
  };
  return (
    <div
      ref={keepBoundaryFocus}
      className="split-handle"
      title={`${label} · ${value}% · ${keys}`}
      aria-description={keys}
      aria-valuetext={`${value}% of adjacent panes`}
      role="separator"
      aria-orientation={vertical ? "horizontal" : "vertical"}
      aria-label={label}
      aria-controls={primary}
      aria-valuemin={limits[0]}
      aria-valuemax={limits[1]}
      aria-valuenow={value}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const by = keyDelta(e, vertical);
        if (by === undefined) return;
        e.preventDefault();
        e.stopPropagation();
        apply(snapshot(), by);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { ...snapshot(), pointerId: e.pointerId, at: point(e) };
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (start?.pointerId === e.pointerId) apply(start, point(e) - start.at);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
    />
  );
}

/** Match grid's fractional allocation, freezing each minimum-constrained track. */
function paneLengths(weights: number[], minima: number[], available: number, folded: boolean) {
  const result = weights.map(() => 0);
  let active = weights.map((_, i) => i).slice(folded ? 1 : 0);
  let room = available;
  while (active.length) {
    const fraction = room / sum(active.map((i) => weights[i]!));
    const constrained = active.filter((i) => weights[i]! * fraction < minima[i]!);
    if (!constrained.length) {
      for (const i of active) result[i] = weights[i]! * fraction;
      break;
    }
    for (const i of constrained) {
      result[i] = minima[i]!;
      room -= minima[i]!;
    }
    active = active.filter((i) => !constrained.includes(i));
  }
  return result;
}

function pairGeometry(first: number, pixels: number[], minima: number[]) {
  const pair = pixels[first]! + pixels[first + 1]!;
  return {
    limits: [percent(minima[first]!, pair), percent(pair - minima[first + 1]!, pair)] as [number, number],
    value: percent(pixels[first]!, pair),
  };
}

function SplitGutter({
  first,
  label,
  primary,
  vertical,
  folded,
  stacked,
  collapsible,
  geometry,
  snapshot,
  resize,
  toggle,
}: {
  first: boolean;
  label: string;
  primary: string;
  vertical: boolean;
  folded: boolean;
  stacked: boolean;
  collapsible?: boolean | undefined;
  geometry: ReturnType<typeof pairGeometry>;
  snapshot: () => ResizeSnapshot;
  resize: (next: number[]) => void;
  toggle: () => void;
}) {
  const action = `${folded ? "Show" : "Fold"} ${label}`;
  return (
    <div className="split-gutter">
      {!(first && folded) && !stacked && (
        <SplitHandle
          label={`Resize ${label}`}
          primary={primary}
          vertical={vertical}
          {...geometry}
          snapshot={snapshot}
          onResize={resize}
        />
      )}
      {first && collapsible && (
        <button
          type="button"
          className="split-fold"
          aria-expanded={!folded}
          aria-controls={primary}
          aria-label={action}
          title={action}
          onClick={toggle}
        >
          <span aria-hidden="true">{folded ? "›" : "‹"}</span>
          {stacked && <span className="split-fold-label">{action}</span>}
        </button>
      )}
    </div>
  );
}

function useSplitGeometry(props: SplitPanesProps, count: number, folded: boolean, local: readonly number[]) {
  const [root, extent] = useExtent();
  const vertical = props.direction === "vertical";
  const minima = Array.from({ length: count }, (_, i) => props.minSizes?.[i] ?? defaultMinimum);
  const weights = minima.map((_, i) => (props.onSizesChange ? props.sizes : local)[i] ?? 1);
  const below = props.stackBelow ?? (count === 3 ? 896 : 480);
  const foldedGutter = props.collapsible === "external" ? 0 : internalFoldedGutter;
  const gutters = Math.max(0, count - 1) + (folded ? foldedGutter - 1 : 0);
  const needed = sum(minima.slice(folded ? 1 : 0)) + gutters;
  const stacked = vertical
    ? !props.fill || extent.page || extent.height < needed
    : extent.width < Math.max(below, needed);
  const axis = vertical ? "height" : "width";
  const available = extent[axis] - gutters;
  const pixels = paneLengths(weights, minima, available, folded);
  const measure = () =>
    Array.from(root.current!.firstElementChild!.children)
      .filter((el) => el.classList.contains("split-pane"))
      .map((el) => el.getBoundingClientRect()[axis]);
  return { root, stacked, vertical, minima, weights, pixels, measure, foldedGutter };
}

function firstFolded(props: SplitPanesProps, local: boolean) {
  return !!props.collapsible && (props.onFoldChange ? Boolean(props.folded) : local);
}

export function SplitPanes(props: SplitPanesProps) {
  const {
    children,
    sizes,
    onSizesChange,
    direction = "horizontal",
    labels,
    collapsible,
    fill,
    paneScroll = true,
    className = "",
  } = props;
  const [local, setLocal] = useState(sizes);
  const [fold, setFold] = useState(false);
  const id = useId();
  const panes = Children.toArray(children);
  const folded = firstFolded(props, fold);
  const { root, stacked, vertical, minima, weights, pixels, measure, foldedGutter } = useSplitGeometry(
    props,
    panes.length,
    folded,
    local,
  );
  // Unfolding can move the focused button past a whole pane of newly visible content.
  // Scroll only after the new tracks have been committed, and only for this split.
  useLayoutEffect(() => {
    const target = document.activeElement;
    if (target?.matches(".split-pane, .split-fold") && target.closest(".split-panes") === root.current) {
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [root, stacked, folded]);
  const resize = onSizesChange ?? setLocal;
  const paneLabel = (i: number) => labels?.[i] ?? `Pane ${i + 1}`;
  const paneTabIndex = () => (paneScroll ? (fill && !stacked ? 0 : -1) : undefined);
  return (
    <div
      ref={root}
      className={`split-panes ${fill ? "fill " : ""}${className}`}
      data-direction={direction}
      data-stacked={stacked || undefined}
      data-folded={folded || undefined}
      data-pane-scroll={paneScroll || undefined}
      data-panes={panes.length}
    >
      <div
        className="split-row"
        style={{ "--split": trackTemplate(weights, minima, folded, foldedGutter) } as CSSProperties}
      >
        {panes.flatMap((pane, i) => [
          ...(i && !(i === 1 && folded && !foldedGutter)
            ? [
                <SplitGutter
                  key={`h${i}`}
                  first={i === 1}
                  primary={`${id}-${i - 1}`}
                  label={paneLabel(i - 1)}
                  vertical={vertical}
                  folded={folded}
                  stacked={stacked}
                  collapsible={collapsible === true}
                  geometry={pairGeometry(i - 1, pixels, minima)}
                  snapshot={() => ({ weights, pixels: measure(), minima, first: i - 1, folded })}
                  resize={resize}
                  toggle={() => (props.onFoldChange ?? setFold)(!folded)}
                />,
              ]
            : []),
          <div
            key={`p${i}`}
            id={`${id}-${i}`}
            className="split-pane"
            hidden={i === 0 && folded}
            role="group"
            tabIndex={paneTabIndex()}
            aria-label={paneLabel(i)}
          >
            {pane}
          </div>,
        ])}
      </div>
    </div>
  );
}
