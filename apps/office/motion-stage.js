import { art, asset, scene } from "./motion-assets.js";
import { pose } from "./motion-model.js";
import "./motion-stage.css";

const canvas = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540">';
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const transform = ({ x, y, r, s }) => `translate(${x} ${y}) rotate(${r}) scale(${s})`;
const effects = (set, t) => set.effects?.(t) ?? "";

export function render(movie, t = 0) {
  const set = scene(movie.bg);
  const actors = movie.objects.map((o) => {
    const p = pose(o, t, movie.duration);
    return `<g transform="${transform(p)}" opacity="${p.opacity}">${art(o, t)}</g>`;
  });
  return canvas + set.svg() + effects(set, t) + actors.join("") + "</svg>";
}

// Keep the painted layers alive through edits. The animated cut-outs change
// their drawings with time, not while we're dragging them around the page.
function paint(node, o, p, t) {
  node.dataset.actor = o.id;
  node.setAttribute("transform", transform(p));
  node.setAttribute("opacity", p.opacity);
  node.style.pointerEvents = p.opacity ? "" : "none";
  const data = node.dataset;
  const stamp = String(asset(o.asset).static ? 0 : t);
  if (data.asset === o.asset && data.text === o.text && data.color === o.color && data.time === stamp) return;
  Object.assign(data, { asset: o.asset, text: o.text, color: o.color, time: stamp });
  node.innerHTML = art(o, t);
}

function handle(kind, x, y, icon, label) {
  return `<g data-handle="${kind}" transform="translate(${x} ${y})"><title>${label}</title>
 <circle r="21" fill="transparent"/><circle r="12.5" stroke="#17253b" stroke-width="2"/>
 <path d="${icon}" fill="none" stroke="#17253b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`;
}

// On a narrow stage a corner can fall outside the film even when its
// character is completely visible. Prefer the two right corners; when
// clipped, borrow other corners or a midpoint with room for a fingertip.
function grips(p, unit, x, y, poses) {
  const a = (p.r * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  const slots = [
    [1, -1],
    [1, 1],
    [-1, -1],
    [-1, 1],
    [0, -1],
    [0, 1],
    [1, 0],
    [-1, 0],
  ];
  function room([u, v]) {
    const px = p.x / unit + u * x * c - v * y * s,
      py = p.y / unit + u * x * s + v * y * c;
    // Avoid covering another cut-out's center with the handle's hit area.
    let space = Math.min(15, px, py, 960 / unit - px, 540 / unit - py);
    for (const other of poses) {
      if (other !== p && other.opacity)
        space = Math.min(space, Math.hypot(px - other.x / unit, py - other.y / unit) * 0.6);
    }
    return space;
  }
  const scores = new Map(slots.map((slot) => [slot, room(slot)]));
  slots.sort((left, right) => scores.get(right) - scores.get(left));
  const [u, v] = slots[0];
  return [slots[0], slots.find(([i, j]) => Math.hypot((i - u) * x, (j - v) * y) >= 42)];
}

function guides(o, p, unit, drag, poses) {
  const { w, h } = asset(o.asset);
  const x = Math.max(24, (w * p.s) / (2 * unit) + 5),
    y = Math.max(24, (h * p.s) / (2 * unit) + 5);
  const positions = drag?.grips ?? grips(p, unit, x, y, poses);
  if (drag?.kind) drag.grips = positions;
  const [[a, b], [c, d]] = positions;
  const box = `x="${-x}" y="${-y}" width="${2 * x}" height="${2 * y}" rx="5"`;
  // The center remains draggable even for a hidden layer selected via Layers.
  const frame = `transform="${transform({ ...p, s: unit })}"`;
  return {
    hit: `<rect ${frame} ${box} data-move=""/>`,
    outline: `<g ${frame}>
 <circle r="12" data-move="" fill="transparent"/>
 <rect ${box} fill="none" pointer-events="none" stroke="#17253b" stroke-width="3" stroke-opacity=".7"/>
 <rect ${box} fill="none" pointer-events="none" stroke="#fff1cc" stroke-width="1.75" stroke-dasharray="6 3"/>
 ${handle("rotate", x * a, y * b, "M5 -2a5.5 5.5 0 1 0 .1 4 M1 -2h4v-4", "Drag to rotate")}
 ${handle("scale", x * c, y * d, "M-5 -5L5 5M-5 -1v-4h4M5 1v4h-4", "Drag to resize")}
 </g>`,
  };
}

function pick(target, api) {
  const actor = target.closest("[data-actor]");
  if (actor) return actor.dataset.actor;
  if (target.hasAttribute("data-hit")) return api.movie().objects[target.dataset.hit].id;
  return target.closest("[data-handle],[data-move]") ? api.selected()?.id : null;
}

function coordinates(event, rect) {
  const unit = 960 / rect.width;
  return { x: (event.clientX - rect.left) * unit, y: (event.clientY - rect.top) * unit };
}
function delta(drag, point) {
  const { start, base, kind } = drag;
  const dx = point.x - base.x,
    dy = point.y - base.y;
  if (kind === "scale") {
    const ratio = Math.hypot(dx, dy) / Math.hypot(start.x - base.x, start.y - base.y);
    return { s: clamp(Math.round(base.s * ratio * 100) / 100, 0.05, 8) };
  }
  if (kind === "rotate") {
    const a = Math.atan2(dy, dx);
    const step = a - drag.angle;
    drag.turn += Math.atan2(Math.sin(step), Math.cos(step));
    drag.angle = a;
    return { r: clamp(Math.round(base.r + (drag.turn * 180) / Math.PI), -3600, 3600) };
  }
  return {
    x: clamp(Math.round(base.x + point.x - start.x), -1920, 2880),
    y: clamp(Math.round(base.y + point.y - start.y), -1080, 1620),
  };
}

export function stage(root, api) {
  root.innerHTML = `<div class="mo-stage"><div class="mo-film" tabindex="0" role="region" aria-label="Stage. Drag a cut-out, or use Layers and Edit.">${canvas}<g/><g/><g fill="transparent"/><g/><g/></svg></div></div>`;
  const film = root.querySelector(".mo-film");
  const [backdrop, weather, targets, actors, overlay] = film.firstElementChild.children;
  const bindings = new AbortController();
  const { signal } = bindings;
  let set, frame, drag;
  function stop() {
    if (!drag) return;
    const { pointer } = drag;
    drag = null;
    if (film.hasPointerCapture(pointer)) film.releasePointerCapture(pointer);
    delete film.dataset.drag;
  }
  function valid() {
    return (
      !api.playing() &&
      !api.projecting() &&
      drag.movie === api.movie() &&
      drag.time === api.time() &&
      drag.id === api.selected()?.id
    );
  }
  function background(movie, t) {
    if (set !== scene(movie.bg)) {
      set = scene(movie.bg);
      backdrop.innerHTML = set.svg();
      frame = undefined;
    }
    if (t !== frame) {
      weather.innerHTML = effects(set, t);
      frame = t;
    }
  }
  function refresh() {
    if (drag && !valid()) stop();
    const movie = api.movie(),
      t = api.time();
    const width = !api.playing() && !api.projecting() && film.getBoundingClientRect().width;
    const id = width ? api.selected()?.id : null;
    background(movie, t);
    const poses = movie.objects.map((o) => pose(o, t, movie.duration));
    let guide = { hit: "", outline: "" };
    movie.objects.forEach((o, i) => {
      const p = poses[i];
      if (o.id === id) {
        Object.assign(p, drag?.changes);
        guide = guides(o, p, 960 / width, drag, poses);
      }
      const node = actors.children[i] ?? actors.appendChild(document.createElementNS(actors.namespaceURI, "g"));
      paint(node, o, p, t);
    });
    while (actors.childElementCount > movie.objects.length) actors.lastChild.remove();
    // Empty centers (between two sails, for example) should still be easy
    // to grab. Put the extra targets *behind* every painted silhouette.
    targets.innerHTML =
      guide.hit +
      (width
        ? poses
            .map((p, i) =>
              p.opacity ? `<circle cx="${p.x}" cy="${p.y}" r="${(14 * 960) / width}" data-hit="${i}"/>` : "",
            )
            .join("")
        : "");
    overlay.innerHTML = guide.outline;
    film.inert = api.projecting();
  }
  function start(e) {
    if (api.projecting() || drag || e.button !== 0) return;
    e.preventDefault();
    film.focus({ preventScroll: true });
    const kind = e.target.closest("[data-handle]")?.dataset.handle;
    const id = pick(e.target, api);
    api.select(id);
    if (!api.selected()) return;
    const rect = film.getBoundingClientRect();
    const time = api.time(),
      base = pose(api.selected(), time);
    const point = coordinates(e, rect);
    drag = {
      pointer: e.pointerId,
      movie: api.movie(),
      time,
      id,
      base,
      rect,
      kind,
      start: point,
      angle: Math.atan2(point.y - base.y, point.x - base.x),
      turn: 0,
    };
    if (kind) refresh();
    film.setPointerCapture(e.pointerId);
    film.dataset.drag = kind ?? "move";
  }
  function move(e) {
    if (e.pointerId !== drag?.pointer) return;
    const point = coordinates(e, drag.rect);
    if (!drag.changes && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) * drag.rect.width < 3 * 960) return;
    drag.changes = delta(drag, point);
    refresh();
  }
  function cancel() {
    if (!drag) return;
    stop();
    refresh();
  }
  // Preview here and commit once on release. Interrupting a drag must not
  // leave half a transform, insert an unwanted key or destroy redo history.
  function finish(e) {
    if (e.pointerId !== drag?.pointer) return;
    if (e.type === "pointerup") move(e);
    const changes = e.type === "pointerup" && drag && valid() && drag.changes;
    stop();
    if (changes) api.patch(changes);
    refresh();
  }
  film.addEventListener("pointerdown", start, { signal });
  film.addEventListener("pointermove", move, { signal });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"])
    film.addEventListener(name, finish, { signal });
  film.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && drag) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    },
    { signal },
  );
  film.addEventListener("blur", cancel, { signal });
  window.addEventListener("blur", cancel, { signal });
  const size = new ResizeObserver(() => {
    stop();
    refresh();
  });
  size.observe(film);
  refresh();
  return {
    refresh,
    tick: refresh,
    destroy() {
      bindings.abort();
      size.disconnect();
      stop();
      root.replaceChildren();
    },
  };
}
