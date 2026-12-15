// Mirror native events into the shared Chrome tab. Only the image is a pointer target;
// the small, visually hidden textarea owns keyboard focus, paste and IME composition.
type Input = { method: string; params: Record<string, unknown> };
type Emit = (event: Input) => void;

// Chrome acknowledges wheel input at roughly paint speed. Replaying every
// queued trackpad sample can leave the next click seconds behind the user.
// Sum only adjacent samples for the same target and gesture: reversals can
// have different effects at a scroll boundary, even when their sum is zero.
function mergeWheel(previous: Input | undefined, next: Input) {
  const a = previous?.params;
  const b = next.params;
  if (a?.type !== "mouseWheel" || b.type !== "mouseWheel") return false;
  if (["x", "y", "buttons", "modifiers"].some((key) => a[key] !== b[key])) return false;
  if (Number(a.deltaX) * Number(b.deltaX) < 0 || Number(a.deltaY) * Number(b.deltaY) < 0) return false;
  a.deltaX = Number(a.deltaX) + Number(b.deltaX);
  a.deltaY = Number(a.deltaY) + Number(b.deltaY);
  return true;
}

// One request in flight. Preserve key and button edges even on slow links;
// intermediate hover positions can be replaced by the latest one.
export function inputQueue(send: (events: Input[]) => Promise<boolean>, signal: AbortSignal) {
  const pending: Input[] = [];
  let busy = false;
  async function drain() {
    if (busy || signal.aborted) return;
    busy = true;
    while (pending.length && !signal.aborted) {
      if (!(await send(pending.splice(0, 128)))) pending.length = 0;
    }
    busy = false;
  }
  return (event: Input) => {
    const last = pending.at(-1);
    if (mergeWheel(last, event)) return;
    const type = event.params.type;
    if ((type === "mouseMoved" || type === "touchMove") && last?.params.type === type) pending.pop();
    pending.push(event);
    if (!busy && pending.length === 1) queueMicrotask(drain);
  };
}

function modifiers(e: KeyboardEvent | MouseEvent) {
  return Number(e.altKey) + 2 * Number(e.ctrlKey) + 4 * Number(e.metaKey) + 8 * Number(e.shiftKey);
}

function keyDown(e: KeyboardEvent) {
  const shortcut = e.metaKey || e.ctrlKey;
  const printable = !shortcut && /^.$/u.test(e.key);
  const text = printable ? e.key : e.key === "Enter" ? "\r" : "";
  const selectAll = shortcut && e.code === "KeyA";
  return {
    type: text ? "keyDown" : "rawKeyDown",
    text,
    ...(selectAll ? { commands: ["selectAll"] } : {}),
    autoRepeat: e.repeat,
  };
}

function bindKeyboard(field: HTMLTextAreaElement, emit: Emit, signal: AbortSignal) {
  const held = new Map<string, Input>();
  const type = (text: string) => text && emit({ method: "Input.insertText", params: { text } });
  const release = () => {
    held.forEach(emit);
    held.clear();
  };
  field.addEventListener("blur", release, { signal });
  window.addEventListener("blur", release, { signal });
  field.addEventListener(
    "keydown",
    (e) => {
      e.stopPropagation();
      if (e.isComposing || e.key === "Dead" || e.keyCode === 229) return;
      // Paste only text from the user's explicit local paste, never Chrome's host clipboard.
      if ((e.metaKey || e.ctrlKey) && e.code === "KeyV") return;
      e.preventDefault();
      // Tab belongs to the remote page, so keep a keyboard route back to the pane.
      if (e.shiftKey && e.key === "Escape") return field.blur();
      const method = "Input.dispatchKeyEvent";
      const params = { key: e.key, code: e.code, windowsVirtualKeyCode: e.keyCode, modifiers: modifiers(e) };
      emit({ method, params: { ...params, ...keyDown(e) } });
      held.set(e.code, { method, params: { ...params, type: "keyUp", modifiers: 0 } });
    },
    { signal },
  );
  field.addEventListener(
    "keyup",
    (e) => {
      e.stopPropagation();
      const up = held.get(e.code);
      if (!up) return;
      held.delete(e.code);
      up.params.modifiers = modifiers(e);
      emit(up);
    },
    { signal },
  );
  field.addEventListener(
    "paste",
    (e) => {
      e.preventDefault();
      type(e.clipboardData?.getData("text/plain") ?? "");
    },
    { signal },
  );
  // Software keyboards can send only an editing intent, not a real key.
  field.addEventListener(
    "beforeinput",
    (e) => {
      const edit = e as InputEvent;
      if (edit.isComposing || edit.inputType !== "deleteContentBackward") return;
      e.preventDefault();
      const params = { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 };
      for (const type of ["rawKeyDown", "keyUp"])
        emit({ method: "Input.dispatchKeyEvent", params: { ...params, type } });
    },
    { signal },
  );
  // Mobile keyboards and IMEs can commit text without a printable keydown.
  const commit = () => {
    type(field.value);
    field.value = "";
  };
  field.addEventListener(
    "input",
    (e) => {
      if (!(e as InputEvent).isComposing) commit();
    },
    { signal },
  );
  field.addEventListener("compositionend", () => queueMicrotask(commit), { signal });
}

function position(image: HTMLImageElement, e: MouseEvent) {
  const box = image.getBoundingClientRect();
  const pixel = (offset: number, displayed: number, full: number) =>
    Math.max(0, Math.min(full - 1, Math.floor((offset * full) / displayed)));
  return {
    x: pixel(e.clientX - box.left, box.width, Number(image.dataset.viewportWidth) || image.naturalWidth),
    y: pixel(e.clientY - box.top, box.height, Number(image.dataset.viewportHeight) || image.naturalHeight),
    modifiers: modifiers(e),
    buttons: e.buttons,
  };
}

// Let Chrome disambiguate a tap, long press and scrolling gesture. Focusing
// the local keyboard here would resize the viewport on every swipe; touch
// users can open it explicitly after tapping a remote field.
function bindTouch(image: HTMLImageElement, emit: Emit, signal: AbortSignal) {
  let active: number | undefined;
  const touch = (type: string, e: PointerEvent) => {
    const { x, y, modifiers } = position(image, e);
    const touchPoints = type === "touchStart" || type === "touchMove" ? [{ x, y }] : [];
    const timestamp = (performance.timeOrigin + e.timeStamp) / 1000;
    emit({ method: "Input.dispatchTouchEvent", params: { type, timestamp, touchPoints, modifiers } });
  };
  image.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary || e.pointerType !== "touch") return;
      e.preventDefault();
      active = e.pointerId;
      image.setPointerCapture(active);
      touch("touchStart", e);
    },
    { signal },
  );
  image.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerId === active) touch("touchMove", e);
    },
    { signal },
  );
  const end = (e: PointerEvent) => {
    if (e.pointerId !== active) return;
    active = undefined;
    touch(e.type === "pointerup" ? "touchEnd" : "touchCancel", e);
  };
  image.addEventListener("pointerup", end, { signal });
  image.addEventListener("pointercancel", end, { signal });
  image.addEventListener("lostpointercapture", end, { signal });
}

function bindPointer(
  image: HTMLImageElement,
  field: HTMLTextAreaElement,
  emit: Emit,
  signal: AbortSignal,
  driving: () => boolean,
) {
  let pressed: string | undefined;
  let clicks = 0;
  let previous: PointerEvent | undefined;
  const mouse = (params: Input["params"]) => emit({ method: "Input.dispatchMouseEvent", params });
  image.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType === "touch" || !e.isPrimary || e.button > 2) return;
      e.preventDefault();
      image.setPointerCapture(e.pointerId);
      field.focus({ preventScroll: true });
      pressed = ["left", "middle", "right"][e.button];
      const repeat =
        previous &&
        previous.button === e.button &&
        e.timeStamp - previous.timeStamp < 500 &&
        Math.hypot(e.clientX - previous.clientX, e.clientY - previous.clientY) < 5;
      clicks = repeat ? clicks + 1 : 1;
      previous = e;
      mouse({ ...position(image, e), type: "mousePressed", button: pressed, clickCount: clicks });
    },
    { signal },
  );
  image.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType !== "touch" && e.isPrimary && (pressed || driving()))
        mouse({ ...position(image, e), type: "mouseMoved", button: pressed ?? "none" });
    },
    { signal },
  );
  const release = (e: PointerEvent) => {
    if (!pressed || !e.isPrimary || e.pointerType === "touch") return;
    mouse({ ...position(image, e), type: "mouseReleased", button: pressed, buttons: 0, clickCount: clicks });
    pressed = undefined;
  };
  image.addEventListener("pointerup", release, { signal });
  image.addEventListener("pointercancel", release, { signal });
  image.addEventListener("lostpointercapture", release, { signal });
  image.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
  image.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const unit =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? Number(image.dataset.viewportHeight) || image.naturalHeight : 1;
      mouse({ ...position(image, e), type: "mouseWheel", deltaX: e.deltaX * unit, deltaY: e.deltaY * unit });
    },
    { passive: false, signal },
  );
}

export function bindBrowserInput(
  image: HTMLImageElement,
  field: HTMLTextAreaElement,
  send: (events: Input[]) => Promise<boolean>,
  driving: () => boolean,
) {
  const abort = new AbortController();
  const emit = inputQueue(send, abort.signal);
  bindKeyboard(field, emit, abort.signal);
  bindPointer(image, field, emit, abort.signal, driving);
  bindTouch(image, emit, abort.signal);
  return () => {
    abort.abort();
    field.value = "";
    field.blur();
  };
}
