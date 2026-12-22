import { turn, type Body } from "./orbital.ts";
import type { Ink } from "./stage-ink.ts";

// A broken corona is thought, a small gear is tool execution, two parallel
// bars mean hold. Static geometry survives label-free and reduced-motion views.
export function stateRim(ctx: CanvasRenderingContext2D, b: Body, time: number, ink: Ink) {
  const { status } = b.agent;
  if (status === "idle" || b.radius < 6) return;
  const r = b.radius + 4;
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.lineCap = "round";
  ctx.lineWidth = r > 19 ? 1.65 : 1.25;
  ctx.strokeStyle = ctx.fillStyle = ink.status[status];
  ctx.globalAlpha = Math.min(1, b.alpha * 1.25);
  ctx.beginPath();
  if (status === "held") {
    for (const x of [-2, 2]) {
      ctx.moveTo(x, -r - 4);
      ctx.lineTo(x, -r + 3);
    }
  } else if (status === "needs" || status === "error") {
    const y = -r - 2;
    ctx.lineWidth = 2;
    ctx.moveTo(0, y - 4);
    ctx.lineTo(0, y);
    ctx.moveTo(0, y + 3);
    ctx.lineTo(0, y + 3.2);
  } else if (status === "done") {
    const x = r * 0.72,
      y = -r * 0.72;
    ctx.moveTo(x - 3, y);
    ctx.lineTo(x - 1, y + 2);
    ctx.lineTo(x + 3, y - 2.5);
  } else if (status === "waiting") {
    ctx.setLineDash([1, 5]);
    ctx.arc(0, 0, r, 0, turn);
  } else {
    rotatingRim(ctx, status, r, time);
  }
  ctx.stroke();
  ctx.restore();
}

function rotatingRim(ctx: CanvasRenderingContext2D, status: Body["agent"]["status"], r: number, time: number) {
  const gear = status === "tool";
  const n = gear ? 12 : status === "thinking" ? 3 : 1;
  ctx.rotate(time * (gear ? 0.5 : 0.78));
  for (let i = 0; i < n; i++) {
    const t = (turn * i) / n;
    ctx.moveTo(r * Math.cos(t), r * Math.sin(t));
    if (gear) {
      ctx.lineTo((r + 3) * Math.cos(t), (r + 3) * Math.sin(t));
    } else {
      ctx.arc(0, 0, r, t, t + turn * (n === 1 ? 0.69 : 0.14));
    }
  }
}
