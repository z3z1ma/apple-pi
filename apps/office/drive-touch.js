// Floating sticks live only for a gesture. A press on either half still picks
// the object under the finger until it travels outside the tap slop.
function stick() {
  const base = document.createElement("div");
  const thumb = document.createElement("div");
  base.setAttribute("aria-hidden", "true");
  base.style.cssText = `pointer-events:none;position:fixed;width:96px;height:96px;border-radius:50%;
    transform:translate(-50%,-50%);background:#14292b5c;box-shadow:inset 0 0 0 1.5px #fff3d998;`;
  thumb.style.cssText = `margin:31px;width:34px;height:34px;border-radius:50%;background:#fff3d9d9;
    box-shadow:0 2px 9px #14292b4a,inset 0 0 0 1px #fff3d9;`;
  base.append(thumb);
  const axis = { x: 0, y: 0 };
  function move(dx, dy) {
    const length = Math.hypot(dx, dy);
    const scale = Math.min(1, (length - 7) / 41) / length;
    axis.x = dx * scale;
    axis.y = dy * scale;
    thumb.style.transform = `translate(${axis.x * 43}px,${axis.y * 43}px)`;
  }
  function show(x, y) {
    if (base.isConnected) return;
    base.style.left = `${x}px`;
    base.style.top = `${y}px`;
    document.body.append(base);
  }
  function reset() {
    base.remove();
    axis.x = axis.y = 0;
  }
  return { axis, move, show, reset };
}

export function touchInput(canvas, enabled, tap) {
  const left = stick(),
    right = stick();
  const touches = new Map();
  function begin(event) {
    const { clientX: x, clientY: y, pointerId } = event;
    const bounds = canvas.getBoundingClientRect();
    const pad = x < bounds.left + bounds.width / 2 ? left : right;
    if (Array.from(touches.values()).some((t) => t.pad === pad)) return;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(pointerId);
    touches.set(pointerId, { x, y, pad, dragging: false });
  }
  function move({ clientX, clientY }, touch) {
    const dx = clientX - touch.x,
      dy = clientY - touch.y;
    if (Math.hypot(dx, dy) <= 7) {
      touch.pad.reset();
      return;
    }
    touch.dragging = true;
    touch.pad.show(touch.x, touch.y);
    touch.pad.move(dx, dy);
  }
  function handle(event) {
    if (event.pointerType !== "touch" || !enabled()) return;
    event.stopImmediatePropagation();
    if (event.type === "pointerdown") return begin(event);
    const touch = touches.get(event.pointerId);
    if (!touch) return;
    if (event.type === "pointermove") return move(event, touch);
    touches.delete(event.pointerId);
    touch.pad.reset();
    if (event.type === "pointerup" && !touch.dragging) tap(event.clientX, event.clientY);
  }
  function reset() {
    touches.clear();
    left.reset();
    right.reset();
  }
  for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(name, handle, true);
  }
  return { left: left.axis, right: right.axis, reset };
}
