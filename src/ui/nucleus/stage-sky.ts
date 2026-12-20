import { graticule } from "./graticule.ts";
import type { Ink } from "./stage-ink.ts";
import type { Edge, Lens, SceneEvent } from "./model.ts";
import { project, turn, unit, type Body, type Field, type Point } from "./orbital.ts";

type Pen = CanvasRenderingContext2D;

function light(ctx: Pen, p: Point, r: number, color: string) {
  const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
  g.addColorStop(0, color);
  g.addColorStop(0.22, color + "63");
  g.addColorStop(1, color + "00");
  ctx.fillStyle = g;
  ctx.fillRect(p.x - r, p.y - r, 2 * r, 2 * r);
}

function stars() {
  let seed = 3097;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 600 }, () => ({
    x: random(),
    y: random(),
    size: 0.47 + random() ** 4 * 1.31,
    phase: random() * turn,
  }));
}
const dust = stars();

export function sky(ctx: Pen, f: Point, time: number, drift: Point, depth: number, field: Field, ink: Ink) {
  ctx.save();
  const w = 2 * f.x,
    h = 2 * f.y;
  if (ink.lightMode) graticule(ctx, field, w, h);
  const count = Math.min(dust.length, Math.round(55 + (w * h) / 2520));
  for (let i = 0; i < count; i++) {
    const s = dust[i]!;
    const scale = 1 + depth * s.size * 0.17;
    const x = f.x + w * (s.x - 0.5) * scale + drift.x * s.size,
      y = f.y + h * (s.y - 0.5) * scale + drift.y * s.size;
    ctx.globalAlpha = (0.2 + 0.19 * s.size) * (0.78 + 0.22 * Math.sin(time * 0.72 + s.phase));
    const color = ink.lightMode ? "#556778" : i % 9 === 0 ? "#ffd7b4" : "#b8d6ff";
    if (s.size > 1.6) {
      if (ink.lightMode) {
        ctx.fillStyle = color;
        ctx.fillRect(x - 2, y, 6, 1);
        ctx.fillRect(x + 0.5, y - 2.5, 1, 6);
      } else light(ctx, { x, y }, s.size * 3.7, "#548ac5");
    }
    ctx.fillStyle = color;
    ctx.fillRect(x, y, s.size, s.size);
  }
  ctx.restore();
}

// A field of nested contours replaces orbit tracks in Gravity. Waits
// remain directional even in reduced motion thanks to the end chevrons.
function contours(ctx: Pen, f: Field, opacity: number, ink: Ink) {
  const outer = f.planes[0]!;
  ctx.save();
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = ink.contour;
  for (let i = 0; i < 7; i++) {
    const fraction = 0.39 + i * 0.102;
    ctx.globalAlpha = opacity * (0.05 + 0.16 * Math.exp(-i * 0.5));
    ctx.beginPath();
    ctx.ellipse(f.x, f.y, outer.rx * fraction, outer.ry * fraction, 0, 0, turn);
    ctx.stroke();
  }
  ctx.restore();
}
export function paths(ctx: Pen, f: Field, lens: Lens, clock: number, opacity: number, ink: Ink) {
  if (lens === "constellation") return;
  if (lens === "gravity") return contours(ctx, f, opacity, ink);
  ctx.save();
  ctx.globalAlpha = opacity;
  for (const [i, p] of f.planes.entries()) {
    const wash = ctx.createLinearGradient(f.x, f.y - p.ry, f.x, f.y + p.ry);
    wash.addColorStop(0, ink.track[0]!);
    wash.addColorStop(0.5, ink.track[1]!);
    wash.addColorStop(1, ink.track[2]!);
    ctx.strokeStyle = wash;
    ctx.lineWidth = 0.9;

    ctx.beginPath();
    ctx.ellipse(f.x, f.y, p.rx, p.ry, p.tilt, 0, turn);
    ctx.stroke();
    ctx.fillStyle = ink.tick;
    for (let tick = 0; tick < 36; tick++) {
      const pos = project(f, p, (tick * turn) / 36 + clock * (i === 0 ? 0.021 : -0.03));
      const r = tick % 9 === 0 ? 1.6 : 0.57;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, turn);
      ctx.fill();
    }
  }
  ctx.restore();
}

// Pull the endpoints out of the bodies so arrivals touch the visible surface.
function arc(a: Body, b: Body, bend: number) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    d = Math.max(1, Math.hypot(dx, dy));
  const start = Math.min(0.42, (a.radius * 0.9) / d),
    end = 1 - Math.min(0.42, (b.radius * 0.9) / d);
  return (t: number) => {
    const u = start + (end - start) * t,
      k = t * (1 - t) * bend;
    return { x: a.x + dx * u - dy * k, y: a.y + dy * u + dx * k };
  };
}

function tether(ctx: Pen, edge: Edge, a: Body, b: Body, time: number, emphasize: boolean, ink: Ink) {
  const wait = edge.kind === "wait";
  const sample = arc(a, b, wait ? 0.39 : 0.22);
  const start = sample(0),
    end = sample(1),
    middle = sample(0.5);
  ctx.save();
  ctx.globalAlpha = Math.min(a.alpha, b.alpha) * (emphasize ? 0.75 : wait ? 0.6 : 0.27);
  ctx.strokeStyle = wait ? ink.wait : ink.link;
  ctx.lineWidth = emphasize ? 1.35 : 0.9;
  if (wait) {
    ctx.setLineDash([3, 5]);
    ctx.lineDashOffset = -time * 7;
  }
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.quadraticCurveTo(2 * middle.x - (start.x + end.x) * 0.5, 2 * middle.y - (start.y + end.y) * 0.5, end.x, end.y);
  ctx.stroke();
  if (wait) {
    const head = sample(0.89),
      back = sample(0.87);
    ctx.translate(head.x, head.y);
    ctx.rotate(Math.atan2(head.y - back.y, head.x - back.x));
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(-5, -3);
    ctx.lineTo(0, 0);
    ctx.lineTo(-5, 3);
    ctx.stroke();
  }
  ctx.restore();
}

export function links(
  ctx: Pen,
  poses: Map<string, Body>,
  edges: Edge[],
  lens: Lens,
  time: number,
  active: string | null,
  ink: Ink,
) {
  for (const e of edges) {
    const a = poses.get(e.from),
      b = poses.get(e.to);
    if (!a || !b || a === b) continue;
    const lit = active === e.from || active === e.to;
    if (lit || e.kind === "wait" || lens === "constellation") tether(ctx, e, a, b, time, lit, ink);
  }
}

export function packet(ctx: Pen, a: Body, b: Body, event: SceneEvent, t: number, ink: Ink) {
  const home = event.kind === "done";
  const color = home ? ink.arrival : ink.message;
  const sample = arc(a, b, home ? 0.99 : 0.56);
  const tip = sample(t);
  ctx.save();
  ctx.globalAlpha = unit((1 - t) * 9) * unit(t * 9);
  ctx.lineCap = "round";
  for (let i = 0; i < 12; i++) {
    const q = sample(Math.max(0, t - i * 0.021)),
      p = sample(Math.max(0, t - (i + 1) * 0.021));
    ctx.beginPath();
    ctx.moveTo(q.x, q.y);
    ctx.lineTo(p.x, p.y);
    ctx.lineWidth = (1 - i / 12) * (home ? 3.8 : 2.5);
    ctx.strokeStyle =
      color +
      Math.round(224 - 18 * i)
        .toString(16)
        .padStart(2, "0");
    ctx.stroke();
  }
  light(ctx, tip, home ? 23 : 16, color);
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, home ? 3 : 2, 0, turn);
  ctx.fillStyle = "white";
  ctx.fill();
  ctx.restore();
}

export function halo(ctx: Pen, b: Body, color: string, time: number, active: boolean) {
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.1;
  const r = b.radius + 7;
  if (b.agent.needs) {
    const p = (time * 0.49) % 1;
    ctx.globalAlpha = b.alpha * (1 - p) * 0.93;
    ctx.beginPath();
    ctx.arc(0, 0, r + p * 14, 0, turn);
    ctx.stroke();
  }
  if (active) {
    ctx.globalAlpha = b.alpha * 0.85;
    for (let i = 0; i < 4; i++) {
      const angle = (turn * i) / 4 + time * 0.17;
      ctx.beginPath();
      ctx.arc(0, 0, r, angle, angle + 0.74);
      ctx.stroke();
    }
  }
  ctx.restore();
}
