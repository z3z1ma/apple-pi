import type { Ink } from "./stage-ink.ts";
import type { AgentGroup } from "./model.ts";
import type { Body, Field, Point } from "./orbital.ts";

type Box = Point & { w: number; h: number };
type Cluster = Point & { radius: number; alpha: number; group: AgentGroup };
type Subject = Body | Cluster;
type Tag = Box & { body: Subject; name: string; main: boolean; active: boolean; status: string };
const overlaps = (a: Box, b: Box) => Math.abs(a.x - b.x) < a.w + b.w + 3 && Math.abs(a.y - b.y) < a.h + b.h + 3;
const statusFont = '500 10px "Geist Mono Variable",monospace';
const font = (main: boolean) => `${main ? "580 16" : "510 12"}px "Geist Variable",system-ui,sans-serif`;

function caption(body: Subject, expanded: boolean) {
  if ("agent" in body && body.agent.network) {
    const { name, label } = body.agent.network;
    return { title: name, status: expanded ? `${body.agent.status} · ${label}` : label };
  }
  if ("agent" in body) return { title: body.agent.name, status: expanded ? body.agent.status : "" };
  const g = body.group;
  const detail = g.progress ?? `${g.active} active`;
  return { title: `${g.members.length} · ${g.label}`, status: expanded ? `Expand · ${detail}` : "" };
}

function nameplate(ctx: CanvasRenderingContext2D, f: Field, body: Subject, main: boolean, active: boolean): Tag {
  const { title, status: detail } = caption(body, main || active);
  ctx.font = statusFont;
  const status = detail.length > 20 ? fit(ctx, detail, Math.min(200, f.x * 1.4)) : detail;
  const h = status ? 19 : 10;
  const max = Math.max(32, Math.min(f.x * 1.5, main ? 240 : active ? 190 : 118));
  ctx.font = font(main);
  const name = fit(ctx, title, max);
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
  if (!tag.main) {
    // In dense maps, try the far side before dropping a remote agent's
    // two-line identity. Hover still takes precedence over nearby labels.
    if (!("agent" in tag.body && tag.body.agent.network)) return false;
    const above = tag.body.y - tag.body.radius - 8 - tag.h;
    if (above < tag.h) return false;
    tag.y = above;
    return clear();
  }
  // Retain the center's name when an inner-ring satellite passes the status line.
  tag.status = "";
  tag.y -= 12;
  tag.h = 9;
  return clear();
}
function paint(ctx: CanvasRenderingContext2D, tag: Tag, alpha: number, ink: Ink) {
  const { x, y, body, main, active, status, name } = tag;
  const color = "group" in body ? ink.group : ink.status[body.agent.status];
  const ty = status ? y - 8 : y;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = font(main);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.strokeStyle = ink.outline;
  ctx.strokeText(name, x + 5, ty);
  ctx.fillStyle = main || active ? ink.active : ink.name;
  ctx.fillText(name, x + 5, ty);
  ctx.fillStyle = color;
  ctx.beginPath();
  const left = x - ctx.measureText(name).width / 2 - 3;
  if ("group" in body) {
    ctx.moveTo(left - 2, ty - 4);
    ctx.lineTo(left + 3, ty);
    ctx.lineTo(left - 2, ty + 4);
  } else ctx.arc(left, ty, main ? 3 : 2.2, 0, Math.PI * 2);
  ctx.fill();
  if (status) {
    ctx.font = statusFont;
    ctx.letterSpacing = "1px";
    ctx.strokeText(status.toUpperCase(), x, y + 10);
    ctx.fillText(status.toUpperCase(), x, y + 10);
  }
  ctx.restore();
}

function opacity(tag: Tag) {
  const { body, active, main } = tag;
  if (main || active || "group" in body) return body.alpha;
  return body.alpha * (1 - 0.46 * (body.agent.recession ?? 0));
}

function priority(tag: Tag) {
  if (tag.active) return 5;
  if (tag.main) return 4;
  if ("group" in tag.body) return 2;
  return tag.body.agent.needs ? 3 : 1 - (tag.body.agent.recession ?? 0);
}

export class Labels {
  private tags: Tag[] = [];
  private opacity = new Map<string, number>();
  private at(p: Point) {
    return this.tags.find((t) => Math.abs(t.x - p.x) < t.w + 4 && Math.abs(t.y - p.y) < t.h + 3)?.body;
  }
  hit(p: Point) {
    const body = this.at(p);
    return body && "agent" in body ? body : undefined;
  }
  hitGroup(p: Point) {
    const body = this.at(p);
    return body && "group" in body ? body.group.id : null;
  }
  draw(
    ctx: CanvasRenderingContext2D,
    f: Field,
    poses: ReadonlyMap<string, Body>,
    active: string | null,
    enabled: boolean,
    dt: number,
    groups: ReadonlyMap<string, Cluster>,
    activeGroup: string | null,
    ink: Ink,
  ) {
    const all = [...poses.values(), ...groups.values()];
    const boxes: Box[] = all.map((b) => ({ x: b.x, y: b.y, w: b.radius + 2, h: b.radius + 2 }));
    const tags: Tag[] = [];
    const previous = this.tags.find((t) => "agent" in t.body && t.body.agent.name === active);
    for (const body of all) {
      const lit = "group" in body ? body.group.id === activeGroup : body.agent.name === active;
      if (!enabled && !lit) continue;
      const tag = nameplate(ctx, f, body, body === all[0], lit);
      if (lit && previous && previous.y < previous.body.y) tag.y = body.y - body.radius - 8 - tag.h;
      tags.push(tag);
    }
    tags.sort((a, b) => priority(b) - priority(a));
    this.place(ctx, tags, boxes, dt, ink);
  }
  private place(ctx: CanvasRenderingContext2D, tags: Tag[], boxes: Box[], dt: number, ink: Ink) {
    this.tags = [];
    const alpha = new Map<string, number>();
    for (const tag of tags) {
      const b = tag.body;
      const key = "group" in b ? `group:${b.group.id}` : `agent:${b.agent.id}`;
      const show = visible(tag, boxes);
      const old = this.opacity.get(key) ?? Number(show);
      const value = old + (Number(show) - old) * (1 - Math.exp(-dt * 18));
      alpha.set(key, value);
      if (show && b.alpha > 0.15) {
        boxes.push(tag);
        this.tags.push(tag);
      }
      if (value > 0.03) paint(ctx, tag, value * opacity(tag), ink);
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
