import { clouds } from "./cirrus.ts";
import { light } from "./lighting.ts";
import type { Agent } from "./model.ts";

type Pen = CanvasRenderingContext2D;
export type Accent = { time: number; tool: number; thought: number };

export function accent(agent: Agent, time: number, pulse: number): Accent | undefined {
  const tool = agent.status === "tool" ? 1 : pulse;
  if (!tool && agent.status !== "thinking") return;
  return { time: time + agent.identity.phase, tool, thought: agent.status === "thinking" ? 1 - tool : 0 };
}

// A single warm point with a short fading wake, not a permanent track.
function transit(ctx: Pen, day: boolean, r: number, time: number, alpha: number) {
  const head = time * 1.58;
  let x = 0,
    y = 0;
  const s = Math.max(1, r * 0.027);
  const glow = 0.5 + 0.5 * Math.cos(time * 5);
  ctx.beginPath();
  for (let i = 0; i <= 8; i++) {
    const a = head - 0.48 + i * 0.06;
    const u = Math.cos(a),
      v = Math.sin(a);
    const d = r * 1.055;
    x = u * d;
    y = v * d;
    ctx.lineTo(x, y);
    if (i === 1 || i === 4) light(ctx, x, y, s * 1.48, day ? "#d67b1f" : "#ffcd83", alpha * (0.5 + 0.4 * glow));
  }
  const trail = ctx.createLinearGradient(r * Math.cos(head - 0.48), r * Math.sin(head - 0.48), x, y);
  trail.addColorStop(0, "#ee963600");
  trail.addColorStop(1, day ? "#c27126" : "#ffd59b");
  ctx.globalAlpha = alpha * 0.8;
  ctx.lineWidth = Math.max(0.8, r * 0.014);
  ctx.strokeStyle = trail;
  ctx.stroke();
  light(ctx, x, y, s * (4 + glow), "#ffab53", alpha * 0.8);
  ctx.beginPath();
  ctx.arc(x, y, s, 0, Math.PI * 2);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = day ? "#c87021" : "#ffedcd";
  ctx.fill();
  ctx.fillStyle = "#fffbe2";
  ctx.beginPath();
  ctx.arc(x, y, s * (0.44 + glow * 0.22), 0, Math.PI * 2);
  ctx.fill();
}

export function activity(ctx: Pen, fx: Accent, r: number, alpha: number, day: boolean) {
  if (r < 3 || alpha < 0.02) return;
  const { time, tool, thought } = fx;
  ctx.save();
  if (thought) clouds(ctx, r, time, alpha * thought);
  if (tool) transit(ctx, day, r, time, alpha * tool);
  ctx.restore();
}
