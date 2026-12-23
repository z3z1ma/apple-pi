import { corner, type Crystal } from "./crystal.ts";
import type { Ink } from "./stage-ink.ts";
import { glint, light, type Tint } from "./core-mesh.ts";
import type { Agent } from "./model.ts";
import { turn, unit } from "./orbital.ts";

type Context = CanvasRenderingContext2D;
type Point = { x: number; y: number; z: number };
type Cut = { points: Point[]; faces: [Point, Point, Point][]; edges: [Point, Point][] };

// Keep references into the projected points so the renderer can reuse the
// same five triangulations for the entire constellation.
function cut(sides: number): Cut {
  const points = Array.from({ length: 2 * sides + 2 }, () => ({ x: 0, y: 0, z: 0 }));
  const edges: Cut["edges"] = [],
    faces: Cut["faces"] = [];
  const ring = (i: number) => points[2 + (i % (2 * sides))]!;
  for (let i = 0; i < sides * 2; i++) {
    const pole = points[i % 2]!,
      a = ring(i),
      b = ring(i + 1),
      c = ring(i + 2);
    edges.push([pole, a], [a, b], [a, c]);
    faces.push([pole, a, c], [a, b, c]);
  }
  return { points, faces, edges };
}
const cuts = new Map<number, Cut>();

function spin(cut: Crystal, points: Point[], time: number, r: number) {
  const pitch = 0.38 + 0.45 * Math.sin(time * 0.29);
  const s = Math.sin(pitch),
    c = Math.cos(pitch);
  const yaw = time * 0.56,
    u = Math.cos(yaw),
    v = Math.sin(yaw);
  for (const [i, p] of points.entries()) {
    const q = corner(cut, i);
    const z = q.z * u - q.x * v;
    p.z = z * c + q.y * s;
    const scale = r / (1 - 0.1 * p.z);
    p.x = (q.x * u + q.z * v) * scale;
    p.y = (q.y * c - z * s) * scale;
  }
}

function sphere(ctx: Context, r: number, tint: Tint, alpha: number) {
  const glass = ctx.createRadialGradient(-0.3 * r, -0.4 * r, 0, 0, 0, r);
  glass.addColorStop(0, "#ffffff");
  glass.addColorStop(0.4, tint.light);
  glass.addColorStop(0.84, tint.tone(0.67, 0.12));
  glass.addColorStop(0.93, tint.light);
  glass.addColorStop(1, tint.rim);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, turn);
  ctx.fill();
  ctx.strokeStyle = tint.rim;
  ctx.lineWidth = 0.85;
  ctx.stroke();
}

function facets(ctx: Context, body: Cut, r: number, color: string, alpha: number) {
  ctx.fillStyle = color;
  for (const [a, b, c] of body.faces) {
    const front = unit((a.z + b.z + c.z) * 1.4);
    if (!front) continue;
    const key = unit(0.45 - (a.x + b.x + c.x + a.y + b.y + c.y) / (5 * r));
    ctx.globalAlpha = alpha * front * (0.06 + 0.28 * key ** 3);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.fill();
  }
}

function wires(ctx: Context, body: Cut, r: number, tint: Tint, alpha: number) {
  const stroke = ctx.createLinearGradient(-r * 0.35, -r, r * 0.35, r);
  stroke.addColorStop(0, tint.light);
  stroke.addColorStop(0.49, tint.rim);
  stroke.addColorStop(1, tint.base);
  ctx.strokeStyle = stroke;
  ctx.lineCap = "round";
  for (const [a, b] of body.edges) {
    const facing = unit(0.57 + (a.z + b.z));
    ctx.lineWidth = (0.53 + 0.023 * r) * (0.75 + facing * 0.4);
    ctx.globalAlpha = alpha * (0.14 + 0.84 * facing);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  for (const p of body.points) {
    const amount = alpha * unit(0.62 + p.z * 1.6);
    if (!amount) continue;
    const size = 0.61 + 0.034 * r;
    light(ctx, p.x, p.y, size * 4, tint.rim, 0.78 * amount);
    ctx.fillStyle = "#ffffff";
    ctx.globalAlpha = amount;
    ctx.beginPath();
    ctx.arc(p.x, p.y, size, 0, turn);
    ctx.fill();
  }
}

export function companions(ctx: Context, count: number, r: number, time: number, color: string, alpha: number) {
  if (!count) return;
  ctx.save();
  ctx.rotate(-0.39);
  const visible = Math.min(count, 6);
  const size = Math.min(3.15, 0.85 + 0.038 * r);
  for (let i = 0; i < visible; i++) {
    const angle = time * 2.35 + (turn * i) / visible;
    const x = (1.14 * r + Math.min(22, 0.45 * r)) * Math.cos(angle),
      y = 1.14 * r * Math.sin(angle);
    light(ctx, x, y, size * 4.6, color, alpha);
    ctx.fillStyle = "#fffdf2";
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, turn);
    ctx.fill();
  }
  ctx.restore();
}

export function gem(
  ctx: Context,
  agent: Agent,
  x: number,
  y: number,
  radius: number,
  time: number,
  highlight: number,
  ink: Ink,
): void {
  if (radius <= 0) return;
  const identity = agent.crystal;
  const tint = ink.lightMode ? identity.day : identity.night;
  const color = tint.rim;
  const alpha = ctx.globalAlpha;
  const pulse = 0.5 + 0.5 * Math.sin(time * 2.7);
  const power = 0.13 + 0.12 * agent.heat + 0.24 * highlight + (agent.needs ? 0.21 : 0.04) * pulse;
  ctx.save();
  ctx.translate(x, y);
  light(ctx, 0, 0, radius * (ink.lightMode ? 2.55 : 2.15), color, alpha * power);
  light(ctx, 0, 0, radius * 0.76, color, alpha * (power + 0.08));
  if (ink.lightMode) sphere(ctx, radius, tint, alpha);
  else {
    let body = cuts.get(identity.sides);
    if (!body) cuts.set(identity.sides, (body = cut(identity.sides)));
    spin(identity, body.points, time, radius);
    facets(ctx, body, radius, color, alpha);
    wires(ctx, body, radius, tint, alpha);
  }
  if (agent.status === "thinking") {
    const x = radius * 0.48,
      y = -radius * 0.58;
    const size = Math.min(8, 2.8 + radius * 0.2) * (0.62 + 0.5 * pulse);
    light(ctx, x, y, size * 2.2, color, alpha);
    ctx.globalAlpha = alpha;
    glint(ctx, x, y, size);
  }
  companions(ctx, agent.commands.length, radius, time, ink.status[agent.status], alpha);
  ctx.restore();
}
