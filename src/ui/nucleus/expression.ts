import type { Status } from "./model-data.ts";
import type { Ink } from "./stage-ink.ts";

type Pen = CanvasRenderingContext2D;
// Draw at the same shoulder, from a tiny satellite to a full portrait. The
// silhouette has to survive a paused frame, in either palette, without hue.
const strokes = {
  running: "M-4 -3l3 3 -3 3 M1 -3l3 3 -3 3",
  tool: "M1.5 -5L-3 .5H2L-1.5 5",
  waiting: "M-3.5 -4H3.5C3.5 0 -3.5 0 -3.5 4H3.5C3.5 0 -3.5 0 -3.5 -4Z",
  held: "M-2 -3.5V3.5 M2 -3.5V3.5",
  needs: "M-3 -2Q-2.5 -5 0 -5C4 -5 4 -1 1 0Q0 .4 0 1.1 M0 4V4.2",
  error: "M0 -4.5V1 M0 4V4.2",
  cancelled: "M-3 -3H3V3H-3Z",
  done: "M-4 0L-1 3L4 -3",
};
type Stroke = keyof typeof strokes;
const paths: Partial<Record<Stroke, Path2D>> = {};
function draw(ctx: Pen, path: Path2D, ink: Ink, status: Status, width: number) {
  ctx.strokeStyle = ink.outline;
  ctx.lineWidth = width + 1.7;
  ctx.stroke(path);
  ctx.strokeStyle = ink.status[status];
  ctx.lineWidth = width;
  ctx.stroke(path);
}

// Three thoughts rising in turn, with a little silence between phrases.
function thoughts(ctx: Pen, ink: Ink, t: number) {
  for (let i = 0; i < 3; i++) {
    const lift = Math.max(0, Math.sin(2.35 * t - i * 0.86)) ** 4;
    const x = 4 * i - 4,
      y = 1 - i - 1.65 * lift;
    ctx.beginPath();
    ctx.arc(x, y, 1.22 + 0.32 * lift, 0, Math.PI * 2);
    ctx.strokeStyle = ink.outline;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = ink.status.thinking;
    ctx.fill();
  }
}

function stroke(ctx: Pen, status: Stroke, time: number, ink: Ink, entrance: number) {
  const path = (paths[status] ??= new Path2D(strokes[status]));
  if (status === "done" && entrance < 1) ctx.setLineDash([12.1 * entrance, 15]);
  if (status === "needs") ctx.translate(0, 4 * (1 - entrance));
  if (status === "running") ctx.translate(1.1 * Math.sin(2.4 * time), 0);
  if (status === "tool") ctx.translate(0, 1.55 * press(time));
  draw(ctx, path, ink, status, status === "done" ? 1.6 : 1.95);
}

export function expression(ctx: Pen, status: Status, radius: number, time: number, ink: Ink, entrance = 1) {
  if (status === "idle" || radius < 5) return;
  const size = Math.min(2.55, 0.83 + radius * 0.013);
  const offset = 0.76 * radius + 4.5 * size;
  ctx.save();
  ctx.translate(offset, -offset);
  ctx.scale(size, size);
  ctx.lineCap = ctx.lineJoin = "round";
  if (status === "thinking") thoughts(ctx, ink, time);
  else {
    stroke(ctx, status, time, ink, entrance);
  }
  ctx.restore();
}

export function press(t: number) {
  return Math.max(0, Math.sin(2.8 * t)) ** 8;
}
