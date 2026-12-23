import { turn, type Body } from "./orbital.ts";
import type { Ink } from "./stage-ink.ts";

// Active colour and movement live inside the material, not in a spinner.
// Keep static symbols for outcomes and the states that interrupt work.
export function stateRim(ctx: CanvasRenderingContext2D, b: Body, time: number, ink: Ink) {
  const { status } = b.agent;
  if (b.radius < 6 || ["idle", "thinking", "running"].includes(status)) return;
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
    // One ember at the shoulder for tool use. Commands already have their
    // own satellites; a second rotating dial would compete with them.
    const x = 0.74 * r,
      y = -0.74 * r;
    const scale = 1 + 0.1 * Math.sin(time * 3);
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.lineJoin = "round";
    ctx.moveTo(1.5, -5);
    ctx.lineTo(-3, 0.5);
    ctx.lineTo(2, -0.5);
    ctx.lineTo(-1.5, 5);
  }
  ctx.stroke();
  ctx.restore();
}
