import { personalKey } from "./identity.ts";
// The workspace's proportions, which the human sets and this browser keeps: the rail's and the side panel's widths,
// the rail folded to a compact strip, and the panel sharing the page evenly with the record.
import { useLayoutEffect, useEffect, useRef, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";
import { decodePreference, layoutPreference, savePreference } from "./preferences.ts";

type Layout = ReturnType<typeof layoutPreference.parse>;

const STORE = "apple-pi-layout";
const MIN = { rail: 224, panel: 240 };
const STEP = 16;

let layout: Layout = {};
const listeners = new Set<() => void>();

// Start full views at equal widths; contextual previews keep their compact default.
function evenSplit() {
  const address = new URLSearchParams(location.search).get("panel") ?? "";
  return layout.even ?? (!layout.panel && /^(route|changes|agent|terminal|browser):/.test(address));
}
function apply() {
  const root = document.documentElement;
  for (const side of ["rail", "panel"] as const) {
    if (layout[side]) root.style.setProperty(`--${side}`, `${layout[side]}px`);
    else root.style.removeProperty(`--${side}`);
  }
  root.toggleAttribute("data-rail-folded", Boolean(layout.folded));
  root.toggleAttribute("data-panel-even", evenSplit());
}
export function loadLayout() {
  layout = decodePreference(localStorage.getItem(personalKey(STORE)), layoutPreference, {});
  apply();
}
loadLayout();

function save(change: Layout) {
  layout = { ...layout, ...change };
  savePreference(STORE, layout);
  apply();
  listeners.forEach((listener) => listener());
}

const useLayout = () =>
  useSyncExternalStore(
    (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    () => layout,
  );

export const openRail = () => {
  if (layout.folded && desktopRail.matches) save({ folded: false });
};
export const toggleRail = () => save({ folded: !layout.folded });
export const togglePlaces = () => save({ labels: !layout.labels });
export const usePlacesLabels = () => Boolean(useLayout().labels);
export const toggleEven = () => save({ even: !evenSplit() });

function Edge({ side }: { side: "rail" | "panel" }) {
  const ref = useRef<HTMLDivElement>(null);
  const pane = () => document.querySelector(side === "rail" ? ".rail" : ".body > .panel")!;
  const width = () => Math.round(pane().getBoundingClientRect().width);
  // Store the sidebar width independently of the extra room for Places labels.
  const preferredWidth = () =>
    width() - (side === "rail" ? parseFloat(getComputedStyle(pane()).getPropertyValue("--places-extra")) || 0 : 0);
  // Report the rendered width, not the preference (which may be capped, or overridden by Even split).
  useLayoutEffect(() => {
    // Disconnect before split teardown; a queued measurement must never look
    // up a replacement panel (or a panel that no longer exists).
    const handle = ref.current!;
    const target = pane();
    const update = () => handle.setAttribute("aria-valuenow", String(Math.round(target.getBoundingClientRect().width)));
    const observer = new ResizeObserver(update);
    observer.observe(target);
    update();
    return () => observer.disconnect();
  }, [side]);
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = preferredWidth();
    const root = document.documentElement;
    let moved = false;
    const move = (e: globalThis.PointerEvent) => {
      if (e.clientX === startX && !moved) return;
      moved = true;
      if (side === "panel") root.removeAttribute("data-panel-even");
      const delta = (e.clientX - startX) * (side === "rail" ? 1 : -1);
      root.style.setProperty(`--${side}`, `${startWidth + delta}px`);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      if (moved) save({ [side]: preferredWidth(), ...(side === "panel" ? { even: false } : {}) });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end, { once: true });
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = preferredWidth() + (side === "rail" ? step : -step);
    // Apply first so a resize at a constraint doesn't overwrite the preference with an unreachable width.
    const root = document.documentElement;
    if (side === "panel") root.removeAttribute("data-panel-even");
    root.style.setProperty(`--${side}`, `${next}px`);
    save({ [side]: preferredWidth(), ...(side === "panel" ? { even: false } : {}) });
  }
  return (
    <div
      ref={ref}
      className={`edge ${side}-edge`}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "rail" ? "Rail width" : "Side panel width"}
      aria-valuemin={MIN[side]}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => save({ [side]: undefined, ...(side === "panel" ? { even: false } : {}) })}
    />
  );
}

const desktopRail = matchMedia("(width > 760px)");
export function useDesktopRail() {
  return useSyncExternalStore(
    (listener) => {
      desktopRail.addEventListener("change", listener);
      return () => desktopRail.removeEventListener("change", listener);
    },
    () => desktopRail.matches,
  );
}

export function useCompactRail() {
  const { folded } = useLayout();
  const desktop = useDesktopRail();
  return Boolean(folded && desktop);
}

export function RailToggle({ compact }: { compact: boolean }) {
  const label = compact ? "Open the rail" : "Fold the rail";
  return (
    <button
      type="button"
      className="rail-toggle"
      onClick={toggleRail}
      title={label}
      aria-label={label}
      aria-expanded={!compact}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2.5 2.5h11v11h-11zM6 2.5v11" />
        <path d={compact ? "m8.5 6 2 2-2 2" : "m10.5 6-2 2 2 2"} />
      </svg>
    </button>
  );
}

export function Layout({ panel, noRail = false }: { panel: boolean; noRail?: boolean }) {
  const { folded } = useLayout();
  const even = evenSplit();
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-panel-even", even);
  }, [even]);
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (
        !desktopRail.matches ||
        event.altKey ||
        event.defaultPrevented ||
        !(event.metaKey || event.ctrlKey) ||
        event.key !== "b" ||
        (event.target instanceof HTMLElement && event.target.closest(".xterm"))
      )
        return;
      event.preventDefault();
      if (!event.repeat) togglePlaces();
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      {!folded && !noRail && <Edge side="rail" />}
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
