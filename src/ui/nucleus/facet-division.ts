import type { Ink } from "./stage-ink.ts";
import { light } from "./core-mesh.ts";
import { unit, type Body } from "./orbital.ts";

type Pen = CanvasRenderingContext2D;
type Poses = ReadonlyMap<string, Body>;

function budding(body: Body, poses: Poses) {
  if (body.division !== undefined) return body;
  for (const child of poses.values()) {
    if (child.division !== undefined && child.agent.parent === body.agent.name) return child;
  }
  return undefined;
}

// Stretch along the line of separation, then spring back through round.
// Choose one axis even if several children split away in the same frame.
export function pinch(ctx: Pen, body: Body, poses: Poses) {
  const child = budding(body, poses);
  if (child?.division === undefined || !child.agent.parent) return;
  const parent = poses.get(child.agent.parent);
  if (!parent) return;
  const t = unit(child.division);
  const strain = Math.sin(t * Math.PI * 1.65) * (1 - t);
  const stretch = 1 + strain * (body === child ? 0.48 : 0.25);
  const angle = Math.atan2(child.y - parent.y, child.x - parent.x);
  ctx.translate(body.x, body.y);
  ctx.rotate(angle);
  ctx.scale(stretch, 1 / stretch);
  ctx.rotate(-angle);
  ctx.translate(-body.x, -body.y);
}

// In the local frame, draw the two lobes and the narrowing waist as one
// continuous skin. The tangent at both joins is the tangent of the circle.
function membrane(ctx: Pen, a: number, b: number, distance: number, waist: number) {
  const x = a * 0.6,
    y = b * 0.6,
    end = distance - y;
  const mid = (x + end) / 2;
  const angle = Math.acos(0.6);
  const arm = Math.min(mid - x, a) * 0.45,
    tip = Math.min(end - mid, b) * 0.45;
  const shoulder = (mid - x) * 0.4;
  ctx.beginPath();
  ctx.arc(0, 0, a, angle, -angle);
  ctx.bezierCurveTo(x + arm, -0.8 * a + 0.75 * arm, mid - shoulder, -waist, mid, -waist);
  ctx.bezierCurveTo(mid + shoulder, -waist, end - tip, -0.8 * b + 0.75 * tip, end, -0.8 * b);
  ctx.arc(distance, 0, b, Math.PI + angle, Math.PI - angle);
  ctx.bezierCurveTo(end - tip, 0.8 * b - 0.75 * tip, mid + shoulder, waist, mid, waist);
  ctx.bezierCurveTo(mid - shoulder, waist, x + arm, 0.8 * a - 0.75 * arm, x, 0.8 * a);
  ctx.closePath();
  return mid;
}

function divide(ctx: Pen, parent: Body, child: Body, t: number, ink: Ink) {
  const dx = child.x - parent.x,
    dy = child.y - parent.y;
  const d = Math.hypot(dx, dy),
    a = parent.radius,
    b = child.radius;
  const gap = d - 0.6 * (a + b);
  if (gap <= 0 || b <= 0 || t >= 0.91) return;
  const alpha = parent.alpha * unit(gap / b) * unit((0.91 - t) / 0.16);
  const base = ink.status[parent.agent.status],
    bud = ink.status[child.agent.status];
  ctx.save();
  ctx.translate(parent.x, parent.y);
  ctx.rotate(Math.atan2(dy, dx));
  const waist = Math.min(a, b) * 0.64 * unit((0.84 - t) / 0.39) ** 2;
  const mid = membrane(ctx, a, b, d, waist);
  const film = ctx.createLinearGradient(0, 0, d, 0);
  film.addColorStop(0, base);
  film.addColorStop(mid / d, "#f4ffff");
  film.addColorStop(1, bud);
  ctx.fillStyle = ctx.strokeStyle = film;
  ctx.globalAlpha = alpha * 0.18;
  ctx.fill();
  ctx.globalAlpha = alpha * 0.82;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  light(ctx, mid, 0, b * 1.4, bud, alpha * 0.52);
  light(ctx, mid, 0, Math.max(3, waist), "#ffffff", alpha);
  ctx.restore();
}

export function mitosis(ctx: Pen, poses: Poses, ink: Ink) {
  for (const child of poses.values()) {
    if (child.division === undefined || !child.agent.parent) continue;
    const parent = poses.get(child.agent.parent);
    if (parent) divide(ctx, parent, child, child.division, ink);
  }
}
