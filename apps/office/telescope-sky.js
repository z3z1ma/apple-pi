import { figures, names } from "./telescope-sky-atlas.js";
import { ephemeris, stars, starTarget, targets } from "./telescope-sky-objects.js";
import { backdrop, starlight, solarDiscs, nebulae } from "./telescope-sky-light.js";

export { targets, ephemeris };
const rad = Math.PI / 180;
const named = new Map(names.map(([i, name, group]) => [i, starTarget(stars[i], name, group)]));
function sphere(ra, dec) {
  const c = Math.cos(dec * rad);
  return { a: c * Math.cos(ra * rad), b: c * Math.sin(ra * rad), c: Math.sin(dec * rad) };
}
// Stereographic eyepiece. East is left. The same basis is used for inverse
// sampling of the galactic background, the catalogue, figures and pointer.
export function projection(width, height, { ra, dec, fov }) {
  const u = Math.cos(rad * ra),
    v = Math.sin(rad * ra),
    s = Math.sin(rad * dec),
    c = Math.cos(rad * dec);
  const r = height / (2 * Math.tan((rad * fov) / 4)),
    cx = width / 2,
    cy = height / 2;
  function place(p) {
    const plane = u * p.a + v * p.b,
      depth = 1 + c * plane + s * p.c;
    const scale = r / depth;
    p.x = cx + scale * (v * p.a - u * p.b);
    p.y = cy + scale * (s * plane - c * p.c);
    return depth > 1e-7 ? p : null;
  }
  function project(lon, lat) {
    return place(sphere(lon, lat));
  }
  function ray(out, x, y) {
    const dx = (x - cx) / r,
      dy = (y - cy) / r,
      k = 2 / (1 + dx * dx + dy * dy),
      plane = c * (k - 1) + s * dy * k;
    out.a = plane * u + v * dx * k;
    out.b = plane * v - u * dx * k;
    out.c = s * (k - 1) - c * dy * k;
    return out;
  }
  function unproject(x, y) {
    const p = ray({}, x, y);
    return { ra: (360 + Math.atan2(p.b, p.a) / rad) % 360, dec: Math.atan2(p.c, Math.hypot(p.a, p.b)) / rad };
  }
  function inside(p, pad = 0) {
    return p && p.x >= -pad && p.x <= width + pad && p.y >= -pad && p.y <= height + pad;
  }
  return { width, height, fov, r, place, project, ray, unproject, inside };
}
function line(c, p, q, limit) {
  if (p && q && Math.abs(p.x - q.x) + Math.abs(p.y - q.y) < limit) {
    c.moveTo(p.x, p.y);
    c.lineTo(q.x, q.y);
  }
}
function trace(c, view, points) {
  let previous = null;
  for (const p of points) {
    line(c, previous, p, Math.max(view.width, view.height) * 3);
    previous = p;
  }
}
function patterns(c, view, points, selected) {
  for (const [name, , , strokes] of figures) {
    c.beginPath();
    for (const indices of strokes)
      trace(
        c,
        view,
        indices.map((i) => points[i]),
      );
    c.strokeStyle = name === selected ? "#facc7bac" : "#7ddbe377";
    c.lineWidth = name === selected ? 1.3 : 0.95;
    c.stroke();
  }
}
function grid(c, view) {
  const step = view.fov < 30 ? 5 : 15;
  c.beginPath();
  for (let a = 0; a < 360; a += step)
    trace(
      c,
      view,
      Array.from({ length: 91 }, (_, j) => view.project(a, j * 2 - 90)),
    );
  for (let d = step - 90; d < 90; d += step)
    trace(
      c,
      view,
      Array.from({ length: 181 }, (_, j) => view.project(j * 2, d)),
    );
  c.lineWidth = 0.8;
  c.strokeStyle = "#759bc542";
  c.stroke();
  // Ecliptic in the chart's J2000 reference frame.
  c.beginPath();
  c.setLineDash([4, 6]);
  trace(
    c,
    view,
    Array.from({ length: 361 }, (_, j) =>
      view.place({ a: Math.cos(rad * j), b: Math.sin(rad * j) * 0.917482, c: Math.sin(rad * j) * 0.397777 }),
    ),
  );
  c.strokeStyle = "#ffcd8177";
  c.stroke();
  c.setLineDash([]);
}
function reticle(c, { x, y }, radius) {
  c.save();
  c.translate(x, y);
  c.lineWidth = 1.35;
  c.strokeStyle = "#ffdf93";
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    c.rotate(Math.PI / 2);
    c.moveTo(radius + 5, 0);
    c.lineTo(radius - 2, 0);
    c.moveTo(radius * Math.cos(0.23), radius * Math.sin(0.23));
    c.arc(0, 0, radius, 0.23, Math.PI / 2 - 0.23);
  }
  c.stroke();
  c.restore();
}
function labels(c, view, hits, selected) {
  // Reserve the dots themselves before laying down any lettering. Particularly
  // helpful for the Pleiades, the belt of Orion and the Alpha Centauri pair.
  const boxes = hits
    .filter((h) => h.target.kind === "Star")
    .map((h) => ({ x: h.x, y: h.y, w: 2, height: 9, point: true }));
  function print(text, x, y, color, padding = 10) {
    const w = c.measureText(text).width / 2;
    if (x - w < 4 || x + w > view.width - 4 || y < 10 || y > view.height - 10) return false;
    if (boxes.some((b) => Math.abs(x - b.x) < w + b.w + (b.point ? 0 : padding) && Math.abs(y - b.y) < b.height))
      return false;
    const box = { x, y, w, height: 20 };
    boxes.push(box);
    c.strokeText(text, x, y);
    c.fillStyle = color;
    c.fillText(text, x, y);
    return box;
  }
  c.save();
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.lineJoin = "round";
  c.strokeStyle = "#081329c9";
  c.lineWidth = 3.2;
  function label(hit) {
    const { target, x, y, radius, offset: clearance = 0 } = hit;
    const bright = target.name === selected,
      star = target.kind === "Star";
    c.font = `${star ? "italic " : ""}14px Georgia, serif`;
    const color = bright ? "#ffdf98" : star ? "#e6edff" : "#ffc998";
    const offset = Math.max(bright ? 29 : 16, radius + 10, clearance);
    hit.label = print(target.name, x, y + offset, color) || print(target.name, x, y - offset, color);
  }
  const focus = hits.find((h) => h.target.name === selected);
  if (focus) {
    label(focus);
    boxes.push({ x: focus.x, y: focus.y, w: 13, height: 24 });
  }
  c.font = "600 11px system-ui, sans-serif";
  c.letterSpacing = "2px";
  if (view.fov > 16)
    for (const [name, a, d] of figures) {
      const p = view.project(a, d);
      if (view.inside(p)) print(name.toUpperCase(), p.x, p.y, "#8bd6dc", 24);
    }
  c.letterSpacing = "0px";
  const cutoff = Math.max(1.2, 1.5 + 1.5 * Math.log2(100 / view.fov));
  for (const hit of hits) {
    if (hit === focus) continue;
    if (hit.target.kind === "Star" && hit.target.mag > cutoff) continue;
    label(hit);
  }
  c.restore();
}
function find(hits, x, y) {
  let nearest = null,
    score = Infinity;
  for (const h of hits) {
    const distance = (x - h.x) ** 2 + (y - h.y) ** 2;
    if (distance <= h.radius * h.radius && distance < score) {
      nearest = h;
      score = distance;
    }
  }
  return nearest;
}
function nearestStar(visible, x, y, hit) {
  let closest = null,
    distance = hit ? Math.min(49, (hit.x - x) ** 2 + (hit.y - y) ** 2) : 64;
  for (const p of visible) {
    const r = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (r < distance) {
      distance = r;
      closest = p;
    }
  }
  return closest;
}
function size(canvas, c) {
  const width = Math.max(1, canvas.clientWidth),
    height = Math.max(1, canvas.clientHeight),
    ratio = Math.min(2, devicePixelRatio || 1);
  const w = Math.round(width * ratio),
    h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  c.setTransform(w / width, 0, 0, h / height, 0, 0);
  return { width, height };
}
export function sky(canvas) {
  const c = canvas.getContext("2d", { alpha: false }),
    background = backdrop(),
    paint = starlight();
  const points = stars.map(({ ra, dec }, i) => ({ ...sphere(ra, dec), i, x: 0, y: 0 }));
  const sorted = points.slice().sort((p, q) => stars[q.i].mag - stars[p.i].mag);
  const visible = [],
    hits = [];
  let view;
  function chart(options) {
    const { width, height } = size(canvas, c);
    view = projection(width, height, options);
    visible.length = 0;
    hits.length = 0;
    for (const p of sorted) if (view.inside(view.place(p), 32)) visible.push(p);
    background(c, view);
    if (options.grid) grid(c, view);
    const selection = targets.find((t) => t.name === options.selected);
    if (options.lines !== false) patterns(c, view, points, selection?.group);
    const system = ephemeris(options.time);
    for (const target of [system.sun, system.moon, ...targets]) {
      const p = view.project(target.ra, target.dec);
      if (view.inside(p, target.kind === "Deep sky" ? Math.max(40, view.r * 0.024) : Math.max(80, view.r * 0.014)))
        hits.push({ target, x: p.x, y: p.y, radius: 12 });
    }
    nebulae(c, view, hits);
    paint(c, view, visible);
    solarDiscs(c, view, hits, system);
  }
  function draw(options) {
    chart(options);
    const selected =
      options.selected &&
      (hits.find((h) => h.target.name === options.selected) ??
        visible.find((p) => `HIP ${stars[p.i].hip}` === options.selected));
    if (selected) reticle(c, selected, Math.max(14, (selected.radius ?? 0) + 2));
    if (options.labels !== false) labels(c, view, hits, options.selected);
    if (options.dim) {
      c.fillStyle = "#060e237f";
      c.fillRect(0, 0, view.width, view.height);
    }
  }
  function pick(x, y) {
    const text = hits.find(({ label }) => label && Math.abs(x - label.x) <= label.w + 3 && Math.abs(y - label.y) < 9);
    if (text) return text.target;
    const hit = find(hits, x, y);
    if (hit && hit.target.mag === null) return hit.target;
    const point = nearestStar(visible, x, y, hit);
    if (point) return named.get(point.i) ?? starTarget(stars[point.i]);
    return hit?.target ?? null;
  }
  return {
    draw,
    pick,
    project: (ra, dec) => view?.project(ra, dec) ?? null,
    unproject: (x, y) => view?.unproject(x, y) ?? null,
  };
}
