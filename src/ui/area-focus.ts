// F6 walks visible workspace areas rather than all of their individual controls.
import { pane } from "./pane.ts";
const areas = ["rail", "record", "composer", "panel"] as const;
type Area = (typeof areas)[number];
const remembered = new Map<Area, HTMLElement>();
const selectors: Record<Area, string> = {
  rail: ".rail, .rail-strip",
  record: "main.main",
  composer: "main.main form.composer",
  panel: "aside.panel",
};
const defaults: Record<Area, string> = {
  rail: '[aria-current="true"], input[type="search"], button',
  record: ".log",
  composer: "textarea",
  panel: '[role="tab"][aria-selected="true"]',
};
const visible = (el: HTMLElement | null): el is HTMLElement =>
  Boolean(
    el?.isConnected &&
    el.getClientRects().length &&
    getComputedStyle(el).visibility === "visible" &&
    !el.matches(":disabled") &&
    !el.closest("[inert]"),
  );
const region = (area: Area) => [...document.querySelectorAll<HTMLElement>(selectors[area])].find(visible);
const areaOf = (el: HTMLElement) => {
  // The main view contains the composer, which is a distinct area.
  return (["composer", "panel", "rail", "record"] as const).find((area) => region(area)?.contains(el));
};
const focusable = (area: Area, root: HTMLElement) => {
  const last = remembered.get(area);
  if (last && visible(last) && areaOf(last) === area) return last;
  return [...root.querySelectorAll<HTMLElement>(defaults[area])].find(visible) ?? root;
};

const canCycle = (event: KeyboardEvent) =>
  event.key === "F6" &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.defaultPrevented &&
  !document.querySelector("dialog[open], [popover]:popover-open:not(#drawer, .agent-card)");

function nextArea(available: Area[], backwards: boolean): Area {
  const current = document.activeElement instanceof HTMLElement ? areaOf(document.activeElement) : undefined;
  const at = current ? available.indexOf(current) : -1;
  if (at < 0) return available[backwards ? available.length - 1 : 0]!;
  return available[(at + (backwards ? -1 : 1) + available.length) % available.length]!;
}

function moveFocus(next: Area) {
  if (next !== "rail") document.querySelector<HTMLElement>("#drawer:popover-open")?.hidePopover();
  focusable(next, region(next)!).focus({ preventScroll: true });
}

export function installAreaFocus() {
  const remember = (event: FocusEvent) => {
    if (!(event.target instanceof HTMLElement)) return;
    const area = areaOf(event.target);
    if (area) remembered.set(area, event.target);
  };
  const cycle = (event: KeyboardEvent) => {
    if (!canCycle(event)) return;
    const available = areas.filter((area) => region(area));
    if (!available.length) return;
    const next = nextArea(available, event.shiftKey);
    event.preventDefault();
    event.stopPropagation();
    // Leave the inner document at either end rather than trapping F6 in the split.
    if (pane && next === available[event.shiftKey ? available.length - 1 : 0]) return pane.focusTabs();
    moveFocus(next);
  };
  document.addEventListener("focusin", remember);
  window.addEventListener("keydown", cycle, true);
  return () => {
    document.removeEventListener("focusin", remember);
    window.removeEventListener("keydown", cycle, true);
    remembered.clear();
  };
}
