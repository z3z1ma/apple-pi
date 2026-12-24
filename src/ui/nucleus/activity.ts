import { clouds } from "./cirrus.ts";
import { light } from "./core-mesh.ts";
import type { Agent } from "./model.ts";

type Pen = CanvasRenderingContext2D;
type Point = { x: number; y: number };
type Wire = { a: Point; b: Point };
export type Accent = { time: number; tool: number; thought: number };

export function accent(agent: Agent, time: number, pulse: number): Accent | undefined {
  const tool = agent.status === "tool" ? 1 : pulse;
  if (!tool && agent.status !== "thinking") return;
  return { time: time + agent.crystal.phase, tool, thought: agent.status === "thinking" ? 1 - tool : 0 };
}

// Intersect a ray with the outermost projected wire. A zap follows the
// actual silhouette, even on a narrow crystal turning edge-on.
function edge(wires: Wire[], x: number, y: number) {
  let far = 0;
  for (const { a, b } of wires) {
    const u = a.x * y - a.y * x,
      v = b.x * y - b.y * x;
    if (u * v > 0 || u === v) continue;
    far = Math.max(far, (a.x * b.y - a.y * b.x) / (u - v));
  }
  return far;
}

// Every third discharge skims the rim. Others strike inward over the
// surface, under the face, with a different reach and bearing each time.
function bolt(ctx: Pen, wires: Wire[], r: number, time: number, index: number) {
  const start = index * 2.4;
  const path = Math.abs(index % 3);
  const span = [0.44, 0.67, 1.24][path]! + 0.16 * Math.sin(index * 7.1);
  const depth = 0.48 + 0.32 * Math.sin(index * 4.9);
  ctx.beginPath();
  for (let j = 0; j <= 10; j++) {
    const u = j / 10;
    const wave = Math.sin(Math.PI * u);
    const jitter = 0.048 * Math.sin(j * 2.7 + time * 12) + 0.022 * Math.sin(j * 7.6 - time * 17);
    const a = start + span * u + path * wave * jitter * 0.67;
    const x = Math.cos(a),
      y = Math.sin(a);
    const rim = edge(wires, x, y);
    const inset = path === 0 ? -0.056 * wave : path === 1 ? 0.08 + depth * u : 0.09 + depth * 0.67 * wave;
    const d = rim * (1 - inset) + r * jitter * wave;
    ctx.lineTo(x * d, y * d);
  }
}

function charge(ctx: Pen, wires: Wire[], r: number, time: number, alpha: number) {
  const sites = 3;
  const clock = time * 0.78 * sites;
  for (let i = 0; i < sites; i++) {
    const index = Math.floor(clock) - i;
    const age = (clock - index) / sites;
    const power = alpha * Math.sin(Math.PI * age) ** 2;
    if (power < 0.035) continue;
    bolt(ctx, wires, r, time, index);
    ctx.lineJoin = "round";
    ctx.globalAlpha = power * 0.31;
    ctx.lineWidth = Math.max(1.4, r * 0.049);
    ctx.strokeStyle = "#62aaff";
    ctx.stroke();
    ctx.globalAlpha = power * 0.94;
    ctx.lineWidth = Math.max(0.7, r * 0.013);
    ctx.strokeStyle = "#e3faff";
    ctx.stroke();
  }
}

// A single warm point with a short fading wake, not a permanent track.
function transit(ctx: Pen, wires: Wire[] | undefined, r: number, time: number, alpha: number) {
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
    const d = wires ? edge(wires, u, v) + r * 0.025 : r * 1.055;
    x = u * d;
    y = v * d;
    ctx.lineTo(x, y);
    if (i === 1 || i === 4) light(ctx, x, y, s * 1.48, wires ? "#ffcd83" : "#d67b1f", alpha * (0.5 + 0.4 * glow));
  }
  const trail = ctx.createLinearGradient(r * Math.cos(head - 0.48), r * Math.sin(head - 0.48), x, y);
  trail.addColorStop(0, "#ee963600");
  trail.addColorStop(1, wires ? "#ffd59b" : "#c27126");
  ctx.globalAlpha = alpha * 0.8;
  ctx.lineWidth = Math.max(0.8, r * 0.014);
  ctx.strokeStyle = trail;
  ctx.stroke();
  light(ctx, x, y, s * (4 + glow), "#ffab53", alpha * 0.8);
  ctx.beginPath();
  ctx.arc(x, y, s, 0, Math.PI * 2);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = wires ? "#ffedcd" : "#c87021";
  ctx.fill();
  ctx.fillStyle = "#fffbe2";
  ctx.beginPath();
  ctx.arc(x, y, s * (0.44 + glow * 0.22), 0, Math.PI * 2);
  ctx.fill();
}

export function activity(ctx: Pen, fx: Accent, r: number, alpha: number, wires?: Wire[]) {
  if (r < 3 || alpha < 0.02) return;
  const { time, tool, thought } = fx;
  ctx.save();
  if (thought) {
    if (wires) charge(ctx, wires, r, time, alpha * thought);
    else clouds(ctx, r, time, alpha * thought);
  }
  if (tool) transit(ctx, wires, r, time, alpha * tool);
  ctx.restore();
}
