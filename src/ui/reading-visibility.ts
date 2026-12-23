const overlays = ":popover-open, dialog[open]";

// IntersectionObserver clips to scrollports, not to a phone's covering side
// panel. Hit-test the visible portion and follow it through workspace panes.
function exposed(surface: Element, x: number, y: number): boolean {
  const doc = surface.ownerDocument;
  if (doc.visibilityState !== "visible" || surface.closest("[hidden],[inert]")) return false;
  for (const overlay of doc.querySelectorAll(overlays)) {
    if (!overlay.contains(surface)) return false;
  }
  if (!surface.contains(doc.elementFromPoint(x, y))) return false;
  const frame = doc.defaultView?.frameElement;
  if (!frame) return doc.hasFocus();
  const rect = frame.getBoundingClientRect();
  return exposed(frame, rect.left + frame.clientLeft + x, rect.top + frame.clientTop + y);
}

// A non-interactive sight marker can sample its containing reply instead.
export function inFront(target: Element, scrollport?: Element, surface: Element = target): boolean {
  const rect = target.getBoundingClientRect();
  const clip = scrollport?.getBoundingClientRect() ?? rect;
  const left = Math.max(rect.left, clip.left, 0);
  const top = Math.max(rect.top, clip.top, 0);
  const right = Math.min(rect.right, clip.right, innerWidth);
  const bottom = Math.min(rect.bottom, clip.bottom, innerHeight);
  return right > left && bottom > top && exposed(surface, (left + right) / 2, (top + bottom) / 2);
}

function observeFrame(changes: MutationObserver, frame: Element) {
  for (const el of [frame, frame.closest(".side-content"), frame.closest(".network-window")]) {
    if (el) changes.observe(el, { attributeFilter: ["hidden", "inert"] });
  }
}

// An unmounted dialog need not fire close. Observe just its ancestor chain,
// not mutations throughout a streaming transcript.
function watchOverlays(doc: Document, signal: AbortSignal, schedule: () => void) {
  let active: Element[] = [];
  const removals = new MutationObserver(() => {
    if (active.some((el) => !el.isConnected)) update();
  });
  function track() {
    removals.disconnect();
    active = Array.from(doc.querySelectorAll(overlays));
    for (const layer of active) {
      for (let el = layer.parentElement; el; el = el.parentElement) removals.observe(el, { childList: true });
    }
  }
  function update() {
    track();
    schedule();
  }
  track();
  signal.addEventListener("abort", () => removals.disconnect());
  for (const type of ["toggle", "close"]) doc.addEventListener(type, update, { capture: true, signal });
}

// Recheck even when an overlay opens or closes without changing intersection.
export function watchVisibility(schedule: () => void) {
  const controller = new AbortController();
  const { signal } = controller;
  const changes = new MutationObserver(schedule);
  let doc: Document | undefined = document;
  while (doc) {
    const view: Window | null = doc.defaultView;
    for (const type of ["focus", "blur", "resize"]) view?.addEventListener(type, schedule, { signal });
    doc.addEventListener("visibilitychange", schedule, { signal });
    watchOverlays(doc, signal, schedule);
    const body = doc.querySelector(".app > .body");
    if (body) changes.observe(body, { childList: true, attributeFilter: ["data-main-only", "data-code-only"] });
    // A breakpoint change can commit inert after the browser resize event.
    const main = doc.getElementById("main");
    if (main) changes.observe(main, { attributeFilter: ["inert"] });
    const frame: Element | null | undefined = view?.frameElement;
    if (frame) observeFrame(changes, frame);
    doc = frame?.ownerDocument;
  }
  // Removing a split doesn't necessarily unmount its React tree. Don't leave
  // its listeners attached to the enclosing workspace.
  function stop() {
    changes.disconnect();
    controller.abort();
  }
  window.addEventListener(
    "pagehide",
    (event) => {
      if (!event.persisted) stop();
    },
    { signal },
  );
  return stop;
}
