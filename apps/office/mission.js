import { grid, place, split } from "./tiling.js";
import { icon } from "./dock.js";
import { names } from "./workspace.js";
import "./mission.css";

// Never clone a window, reparent its composer, or replay an event inside
// a scaled preview. Put an ordinary selection button above the live pane.
function project(frame, cell, button) {
  const { node, bounds } = frame;
  const scale = Math.min(1, cell.width / bounds.width, cell.height / bounds.height);
  const width = bounds.width * scale,
    height = bounds.height * scale;
  const left = cell.left + (cell.width - width) / 2,
    top = cell.top + (cell.height - height) / 2;
  node.style.transform = `translate(${left - bounds.left}px,${top - bounds.top}px) scale(${scale})`;
  node.inert = true;
  node.hidden = false;
  if (button) {
    place(button, { left, top, width, height });
    button.style.setProperty("--label", cell.width + "px");
  }
}
function plan(area, request) {
  const sides = split(area);
  const target = request && sides ? sides[request.end === "first" ? "second" : "first"] : area;
  const gap = target.height >= 320 ? 63 : 42;
  const cards = { ...target, height: target.height - gap - 4, top: target.top + gap };
  return { cards, target, primary: request && sides ? sides[request.end] : null };
}
function tile(id, minimized, choose) {
  const b = document.createElement("button");
  b.className = "mc-tile";
  const label = document.createElement("span");
  label.innerHTML = icon(id);
  const name = document.createElement("span");
  name.textContent = names[id];
  label.append(name);
  if (minimized) {
    b.setAttribute("aria-label", `${names[id]} (minimized)`);
    label.append(" −");
  }
  b.append(label);
  b.dataset.window = id;
  b.onclick = () => {
    if (!b.dataset.dragged) choose(id);
  };
  return b;
}
// Move only the nameplate. The real windows stay in place as generous
// drop targets; a drag past a target must never open its contents.
function pairing(button, hint, join) {
  const label = button.firstElementChild,
    id = button.dataset.window,
    text = hint.textContent;
  let target;
  const bounds = button.getBoundingClientRect();
  function move(_dx, _dy, event) {
    button.classList.add("mc-moving");
    label.style.translate = `${event.clientX - bounds.x - bounds.width / 2}px ${event.clientY - bounds.bottom + 8}px`;
    target?.classList.remove("mc-target");
    target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".mc-tile");
    target?.classList.add("mc-target");
    hint.textContent = target ? `${names[id]} + ${names[target.dataset.window]}` : text;
  }
  move.end = (commit) => {
    button.classList.remove("mc-moving");
    target?.classList.remove("mc-target");
    label.style.translate = "";
    hint.textContent = text;
    if (commit && target && button.isConnected) join(id, target.dataset.window);
  };
  return move;
}
export function mission(root, s, frames, controls) {
  const layer = document.createElement("div"),
    head = document.createElement("div"),
    heading = document.createElement("strong"),
    hint = document.createElement("div"),
    slot = document.createElement("div"),
    cancel = document.createElement("button"),
    empty = document.createElement("p");
  layer.className = "mc-layer";
  head.className = "mc-head";
  hint.className = "mc-hint";
  slot.className = "mc-slot";
  cancel.onclick = dismiss;
  head.append(heading, cancel);
  layer.onclick = (event) => {
    if (event.target === layer) dismiss();
  };
  layer.hidden = true;
  root.append(layer);
  let request = null,
    previous;
  const buttons = new Map();
  function show(pick) {
    if (layer.hidden) previous = document.activeElement;
    request = pick;
    layer.hidden = false;
    root.classList.add("mc-active");
    heading.textContent = pick ? `Pair ${names[pick.id]} with…` : "Mission Control";
    cancel.textContent = pick ? "Cancel" : "Done";
    empty.textContent = pick ? "Choose another app in the Dock" : "Open an app from the Dock";
    buttons.clear();
    layer.replaceChildren(head, hint, slot, empty);
    for (const id of s.order.toReversed()) {
      if (id === pick?.id) continue;
      const button = tile(id, s.windows[id].min, controls.open);
      if (!pick) controls.gesture(button, () => controls.canTile() && pairing(button, hint, controls.join));
      layer.append(button);
      buttons.set(id, button);
    }
    empty.hidden = buttons.size > 0;
    controls.draw();
    (buttons.values().next().value ?? cancel).focus({ preventScroll: true });
  }
  function explain(primary, target) {
    const pairable = !!primary || (buttons.size > 1 && controls.canTile());
    hint.hidden = !pairable || target.height < 320 || !buttons.size;
    hint.textContent = primary
      ? "Choose a window or an app in the Dock"
      : "Drag one window onto another for Split View";
    place(hint, { ...target, top: target.top + 40, height: 18 });
    place(head, { ...target, height: 39 });
  }
  function arrange(area) {
    if (layer.hidden) return;
    const { primary, target, cards } = plan(area, request);
    if (request && !primary) return show(null);
    slot.hidden = !primary;
    if (primary) {
      place(slot, primary);
      project(frames.get(request.id), primary);
    }
    explain(primary, target);
    place(empty, cards);
    const cell = grid(cards, buttons.size);
    let i = 0;
    for (const [id, button] of buttons) project(frames.get(id), cell(i++), button);
  }
  function clear() {
    if (layer.hidden) return;
    layer.hidden = true;
    layer.replaceChildren();
    root.classList.remove("mc-active");
    for (const { node } of frames.values()) {
      node.inert = false;
      node.style.transform = "";
    }
    buttons.clear();
    const pending = request;
    request = null;
    return pending;
  }
  function dismiss() {
    clear();
    controls.draw();
    (previous?.offsetWidth ? previous : root).focus({ preventScroll: true });
  }
  function key(event) {
    if (layer.hidden) return false;
    if (event.key === "Escape") dismiss();
    else if (event.key.startsWith("Arrow") || event.key === "Tab") {
      const list = [...buttons.values(), cancel];
      if (event.key === "Tab") list.push(...root.querySelectorAll(".os-dock button"));
      const step = event.shiftKey || ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1;
      const index = list.indexOf(document.activeElement);
      list[(index + step + list.length) % list.length].focus({ preventScroll: true });
    } else return false;
    return true;
  }
  return {
    show,
    arrange,
    clear,
    key,
    dismiss,
    get visible() {
      return !layer.hidden;
    },
  };
}
