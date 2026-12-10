// The workspace's proportions, which the human sets and this browser keeps: the rail's and the side panel's widths,
// the rail folded to a strip of marks, and the panel sharing the page evenly with the record.
import { useContext, useEffect, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";
import type { HostState } from "./api.ts";
import { openNeeds, type Need } from "./attention.ts";
import { agentFileDrop } from "./rail-drop.ts";
import { activity, indexOf, Live, useNow } from "./facts.ts";
import { KEYS, Kbd } from "./keys.tsx";
import { GitGlyph, Mark, SideViewsGlyph } from "./marks.tsx";
import { decodePreference, layoutPreference } from "./preferences.ts";
import { go, openSide, paths, type Place } from "./route.ts";

type Layout = ReturnType<typeof layoutPreference.parse>;

const STORE = "apple-pi-layout";
const S6 = 32;
const MIN = { rail: 8 * S6, panel: 10 * S6, main: 12 * S6 };
const STEP = 16;

let layout: Layout = decodePreference(localStorage.getItem(STORE), layoutPreference, {});
const listeners = new Set<() => void>();

function apply() {
  const root = document.documentElement;
  for (const side of ["rail", "panel"] as const) {
    if (layout[side]) root.style.setProperty(`--${side}`, `${layout[side]}px`);
    else root.style.removeProperty(`--${side}`);
  }
  root.toggleAttribute("data-rail-folded", Boolean(layout.folded));
  root.toggleAttribute("data-panel-even", Boolean(layout.even));
  fit();
}

// The stored widths, taken in as far as this window needs so the record keeps its minimum; the stored values stay.
function fit() {
  if (!document.querySelector(".body")) return;
  for (const side of ["panel", "rail"] as const)
    if (layout[side]) document.documentElement.style.setProperty(`--${side}`, `${clamp(side, layout[side])}px`);
}
apply();
addEventListener("resize", fit);

function save(change: Layout) {
  layout = { ...layout, ...change };
  localStorage.setItem(STORE, JSON.stringify(layout));
  apply();
  listeners.forEach((listener) => listener());
}

const useLayout = () =>
  useSyncExternalStore(
    (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    () => layout,
  );

const toggleRail = () => save({ folded: !layout.folded });
export const toggleEven = () => save({ even: !layout.even });

// The width a side may take: at least its minimum, and never so much that the record falls under its own.
function clamp(side: "rail" | "panel", width: number) {
  const body = document.querySelector(".body")!.getBoundingClientRect().width;
  const other =
    side === "rail"
      ? (document.querySelector(".panel")?.getBoundingClientRect().width ?? 0)
      : (document.querySelector(".rail, .rail-strip")?.getBoundingClientRect().width ?? 0);
  return Math.round(Math.max(MIN[side], Math.min(width, body - other - MIN.main)));
}

const widthOf = (side: "rail" | "panel") =>
  parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--${side}`));

function Edge({ side }: { side: "rail" | "panel" }) {
  const current = useLayout()[side];
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const body = document.querySelector(".body")!.getBoundingClientRect();
    const move = (e: globalThis.PointerEvent) =>
      document.documentElement.style.setProperty(
        `--${side}`,
        `${clamp(side, side === "rail" ? e.clientX - body.left : body.right - e.clientX)}px`,
      );
    const end = () => {
      handle.removeEventListener("pointermove", move);
      save({ [side]: widthOf(side), ...(side === "panel" ? { even: false } : {}) });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end, { once: true });
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
    if (!step) return;
    event.preventDefault();
    save({
      [side]: clamp(side, widthOf(side) + (side === "rail" ? step : -step)),
      ...(side === "panel" ? { even: false } : {}),
    });
  }
  return (
    <div
      className={`edge ${side}-edge`}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "rail" ? "Rail width" : "Side panel width"}
      aria-valuenow={current ?? undefined}
      aria-valuemin={MIN[side]}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => save({ [side]: undefined, ...(side === "panel" ? { even: false } : {}) })}
    />
  );
}

// The rail folded: one mark per agent in the rail's order, the count of what waits, and the control that opens it.
function Strip({ state, place, needs }: { state?: HostState | undefined; place: Place; needs: Need[] }) {
  const now = useNow();
  const live = useContext(Live);
  return (
    <nav className="rail-strip" aria-label="Agents">
      <button
        className="strip-open"
        onClick={toggleRail}
        title={KEYS.anywhere.rail.keys[0]?.[0]}
        aria-label="Open the rail"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 2.5h11v11h-11zM6 2.5v11M8.5 6l2 2-2 2" />
        </svg>
      </button>
      <button
        className="strip-destination"
        title="Git changes"
        aria-label="Git changes"
        onClick={() => openSide("changes:")}
      >
        <GitGlyph />
      </button>
      <button
        className="strip-destination"
        title="Side views"
        aria-label="Side views"
        onClick={() => openSide("browse:")}
      >
        <SideViewsGlyph />
      </button>
      {needs.length > 0 && (
        <button className="strip-needs" onClick={() => openNeeds()} aria-label={`${needs.length} waiting for you`}>
          <i />
          {needs.length}
        </button>
      )}
      <div className="strip-marks">
        {state &&
          indexOf(state).roster.map(({ t }) => {
            const doing = activity(state, t, now);
            return (
              <button
                key={t.name}
                data-agent={t.name}
                {...agentFileDrop(t.name, live)}
                aria-label={`${t.name} · ${doing.words}`}
                aria-current={place.view === "trajectory" && place.name === t.name}
                onClick={() => go(paths.trajectory(t.name))}
              >
                <Mark state={state} name={t.name} size="sm" ring={doing.ring} needs={doing.needs} />
              </button>
            );
          })}
      </div>
    </nav>
  );
}

export function Layout({
  state,
  place,
  needs,
  panel,
}: {
  state?: HostState | undefined;
  place: Place;
  needs: Need[];
  panel: boolean;
}) {
  const { folded, even } = useLayout();
  useEffect(fit, [panel, folded]);
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key !== "b" ||
        (event.target instanceof HTMLElement && event.target.closest(".xterm"))
      )
        return;
      event.preventDefault();
      toggleRail();
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      {folded ? (
        <Strip state={state} place={place} needs={needs} />
      ) : (
        <>
          <Edge side="rail" />
          <button className="rail-fold" onClick={toggleRail} aria-label="Fold the rail">
            <Kbd of={KEYS.anywhere.rail} />
          </button>
        </>
      )}
      {panel && (
        <>
          <Edge side="panel" />
          <button className="panel-even" aria-pressed={Boolean(even)} onClick={toggleEven} aria-label="Even split">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 2.5h11v11h-11zM8 2.5v11" />
            </svg>
          </button>
        </>
      )}
    </>
  );
}
