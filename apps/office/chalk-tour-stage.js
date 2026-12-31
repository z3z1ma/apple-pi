import { node } from "./chalk-view.js";
import { scene, frame } from "./chalk-space.js";

// Include the bow of a connector above nearly touching cards, not just the
// endpoint rectangles. Keep the same geometry as the board itself.
function region(items, stop) {
  if (!stop) return frame(items);
  const { from, link, to } = stop;
  if (!link) return from;
  return frame([from, link, to]);
}
function camera(stage, b) {
  const w = stage.clientWidth,
    h = stage.clientHeight;
  const pad = Math.min(82, Math.min(w, h) * 0.19);
  const z = Math.min(2.2, (w - pad) / Math.max(b.w, 1), (h - pad) / Math.max(b.h, 1));
  const x = w / 2 - (b.x + b.w / 2) * z,
    y = h / 2 - (b.y + b.h / 2) * z;
  return { z, transform: `translate(${x}px,${y}px) scale(${z})` };
}
export function projection(stage, reduced, jump) {
  const world = node("div", "world");
  stage.append(world);
  const draw = scene(world);
  let current, faces, area;
  const place = (animate) => {
    if (!area || !stage.clientWidth || !stage.clientHeight) return;
    const { z, transform } = camera(stage, area);
    const prev = getComputedStyle(world).transform;
    world.getAnimations().forEach((a) => a.cancel());
    world.style.transform = transform;
    world.style.setProperty("--inv", 1 / z);
    if (animate && !reduced())
      world.animate([{ transform: prev }, { transform }], { duration: 420, easing: "cubic-bezier(.22,.8,.25,1)" });
  };
  const observer = new ResizeObserver(() => place(false));
  observer.observe(stage);
  stage.onclick = (e) => {
    const id = e.target.closest("[data-id]")?.dataset.id;
    if (id) jump(id);
  };
  function show(items, stop) {
    const same = items === current;
    if (!same) {
      current = items;
      draw(items, new Set());
      faces = Array.from(world.querySelectorAll("[data-id]"));
    }
    const active = new Set([stop?.from.id, stop?.to?.id, stop?.link?.id]);
    for (const face of faces) face.classList.toggle("ck-lit", !stop || active.has(face.dataset.id));
    area = region(items, stop);
    place(same);
  }
  return { show, dispose: () => observer.disconnect() };
}
