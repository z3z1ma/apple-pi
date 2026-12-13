// F6 walks visible workspace areas rather than all of their individual controls.
import { networkFrame, pane } from "./pane.ts";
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

type AreaFrame = HTMLIFrameElement & {
  enterArea?: (backwards: boolean) => void;
  leaveArea?: (backwards: boolean) => void;
};

function moveFocus(next: Area, backwards: boolean) {
  if (next !== "rail") document.querySelector<HTMLElement>("#drawer:popover-open")?.hidePopover();
  const root = region(next)!;
  if (next === "record") {
    const frame = root.querySelector<AreaFrame>(".network-window:not([hidden]) iframe:not([inert])");
    if (frame?.enterArea) return frame.enterArea(backwards);
  }
  focusable(next, root).focus({ preventScroll: true });
}

// The parent sees a single focused iframe. Cross a document boundary only
// at either end of its areas; the split returns to its tab strip as usual.
export function leaveNetworkArea(backwards: boolean) {
  const available = areas.filter((area) => region(area));
  if (available.length) moveFocus(nextArea(available, backwards), backwards);
}

function enterNetworkArea(backwards: boolean) {
  const available = areas.filter((area) => region(area));
  const first = available.at(backwards ? -1 : 0);
  if (first) moveFocus(first, backwards);
}

export function installAreaFocus() {
  const frame = networkFrame ? (window.frameElement as AreaFrame) : null;
  if (frame) frame.enterArea = enterNetworkArea;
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
    if (next === available.at(event.shiftKey ? -1 : 0)) {
      if (pane) return pane.focusTabs();
      if (frame?.leaveArea) return frame.leaveArea(event.shiftKey);
    }
    moveFocus(next, event.shiftKey);
  };
  document.addEventListener("focusin", remember);
  window.addEventListener("keydown", cycle, true);
  return () => {
    document.removeEventListener("focusin", remember);
    window.removeEventListener("keydown", cycle, true);
    if (frame) delete frame.enterArea;
    remembered.clear();
  };
}
