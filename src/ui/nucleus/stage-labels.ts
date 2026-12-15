import { tint } from "./gems.ts";
import type { Body, Field, Point } from "./orbital.ts";

type Box = Point & { w: number; h: number };
type Tag = Box & { body: Body; name: string; main: boolean; active: boolean; status: string };
const overlaps = (a: Box, b: Box) => Math.abs(a.x - b.x) < a.w + b.w + 3 && Math.abs(a.y - b.y) < a.h + b.h + 3;
const font = (main: boolean) => `${main ? "580 16" : "510 12"}px "Geist Variable",system-ui,sans-serif`;

function nameplate(ctx: CanvasRenderingContext2D, f: Field, body: Body, main: boolean, active: boolean): Tag {
  const a = body.agent;
  const status = main || active ? a.status : "";
  const h = status ? 19 : 10;
  const max = Math.max(32, Math.min(f.x * 1.5, main ? 240 : active ? 190 : 118));
  ctx.font = font(main);
  const name = fit(ctx, a.name, max);
  const w = Math.max(status.length * 3.6, ctx.measureText(name).width * 0.5 + 6);
  const x = Math.max(w + 6, Math.min(f.x * 2 - w - 6, body.x));
  // Reserve both lines even when only the name is visible. Otherwise the
  // expanded label can jump above the pointer, lose hover, and flicker.
  const below = body.y + body.radius + (main ? 14 : 8);
  const y = below + 43 > f.y * 2 ? body.y - body.radius - 8 - h : below + h;
  return { x, y, w, h, name, body, main, active, status };
}

function visible(tag: Tag, boxes: Box[]) {
  const clear = () => !boxes.some((box) => overlaps(tag, box));
  if (tag.active || clear()) return true;
  if (!tag.main) return false;
  // Retain the center's name when an inner-ring satellite passes the status line.
  tag.status = "";
  tag.y -= 12;
  tag.h = 9;
  return clear();
}
function paint(ctx: CanvasRenderingContext2D, tag: Tag, alpha: number) {
  const { x, y, body, main, active, status, name } = tag;
  const color = tint(body.agent);
  const ty = status ? y - 8 : y;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = font(main);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#060910c9";
  ctx.strokeText(name, x + 5, ty);
  ctx.fillStyle = main || active ? "#f3f7ff" : "#d7e3f1";
  ctx.fillText(name, x + 5, ty);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x - ctx.measureText(name).width / 2 - 3, ty, main ? 3 : 2.2, 0, Math.PI * 2);
  ctx.fill();
  if (status) {
    ctx.font = '500 10px "Geist Mono Variable",monospace';
    ctx.letterSpacing = "1px";
    ctx.strokeText(status.toUpperCase(), x, y + 10);
    ctx.fillText(status.toUpperCase(), x, y + 10);
  }
  ctx.restore();
}

export class Labels {
  private tags: Tag[] = [];
  private opacity = new Map<string, number>();
  hit(p: Point) {
    return this.tags.find((t) => Math.abs(t.x - p.x) < t.w + 4 && Math.abs(t.y - p.y) < t.h + 3)?.body;
  }
  draw(
    ctx: CanvasRenderingContext2D,
    f: Field,
    poses: Map<string, Body>,
    active: string | null,
    enabled: boolean,
    dt: number,
  ) {
    const all = [...poses.values()];
    const focus = all[0];
    const boxes: Box[] = all.map((b) => ({ x: b.x, y: b.y, w: b.radius + 2, h: b.radius + 2 }));
    this.tags = [];
    const alpha = new Map<string, number>();
    for (const b of all.sort((a, b) => Number(b.agent.name === active) - Number(a.agent.name === active))) {
      const n = b.agent.name;
      const main = b === focus;
      if (!enabled && n !== active) continue;
      const tag = nameplate(ctx, f, b, main, n === active);
      const show = visible(tag, boxes);
      const old = this.opacity.get(n) ?? Number(show);
      const value = old + (Number(show) - old) * (1 - Math.exp(-dt * 18));
      alpha.set(n, value);
      if (show) {
        boxes.push(tag);
        this.tags.push(tag);
      }
      if (value > 0.03) paint(ctx, tag, value * b.alpha);
    }
    this.opacity = alpha;
  }
}

function fit(ctx: CanvasRenderingContext2D, name: string, max: number) {
  if (ctx.measureText(name).width > max) {
    const chars = Array.from(name.slice(0, 48));
    while (chars.length && ctx.measureText(chars.join("") + "…").width > max) chars.pop();
    name = chars.join("") + "…";
  }
  return name;
}
