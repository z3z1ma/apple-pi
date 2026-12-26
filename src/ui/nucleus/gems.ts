import { activity, type Accent } from "./activity.ts";
import { planet } from "./planet.ts";
import type { Ink } from "./stage-ink.ts";
import { light } from "./lighting.ts";
import type { Agent } from "./model.ts";
import { turn } from "./orbital.ts";

type Context = CanvasRenderingContext2D;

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
  tiles: Map<string, HTMLCanvasElement>,
  fx: Accent | undefined,
): void {
  if (radius <= 0) return;
  const { identity } = agent;
  const tint = ink.lightMode ? identity.day : identity.night;
  const color = tint.rim;
  const alpha = ctx.globalAlpha;
  const pulse = 0.5 + 0.5 * Math.sin(time * 2.7);
  const power = 0.13 + 0.12 * agent.heat + 0.24 * highlight + 0.035 * pulse * agent.heat;
  ctx.save();
  ctx.translate(x, y);
  light(ctx, 0, 0, radius * (ink.lightMode ? 2.55 : 2.15), color, alpha * power);
  light(ctx, 0, 0, radius * 0.76, color, alpha * (power + 0.08));
  planet(ctx, radius, identity, alpha, tiles, ink.lightMode);
  if (fx) activity(ctx, fx, radius, alpha, ink.lightMode);
  // Only human requests and faults leave a steady reflection.
  if (agent.status === "needs" || agent.status === "error") {
    light(ctx, 0, radius * 0.53, radius * 1.12, ink.status[agent.status], alpha * 0.6);
  }
  companions(ctx, agent.commands.length, radius, time, color, alpha);
  ctx.restore();
}
