import type { Layer } from "./strata.tsx";
import type { Connection } from "./connections.ts";
import type { Body, Point } from "./orbital.ts";
import type { Ink } from "./stage-ink.ts";
import { arc } from "./stage-sky.ts";
type Pen = CanvasRenderingContext2D;
type Curve = ReturnType<typeof arc>;
type Stroke = { row: Connection; curve: Curve; length: number; a: Body; b: Body; lit: boolean };

// Use the very same coordinates for the drawing, tangent and pointer target.
function shape(ctx: Pen, curve: Curve) {
  const a = curve(0),
    b = curve(1),
    m = curve(0.5);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.quadraticCurveTo(2 * m.x - (a.x + b.x) / 2, 2 * m.y - (a.y + b.y) / 2, b.x, b.y);
  ctx.stroke();
}
function mark(ctx: Pen, curve: Curve, t: number, dir: number, color: string, size: number, hollow = false, dots = 0) {
  const p = curve(t),
    q = curve(t + 0.01);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(Math.atan2(q.y - p.y, q.x - p.x));
  ctx.scale(size * (dir || 1), size);
  ctx.fillStyle = color;
  ctx.beginPath();
  if (dir) {
    ctx.moveTo(4, 0);
    ctx.lineTo(-3.5, -3.6);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-3.5, 3.6);
  } else {
    ctx.moveTo(4, 0);
    ctx.lineTo(0, -4);
    ctx.lineTo(-4, 0);
    ctx.lineTo(0, 4);
  }
  ctx.closePath();
  if (hollow) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  } else ctx.fill();
  for (let i = 0; i < dots; i++) {
    ctx.beginPath();
    ctx.arc(-6.8 - i * 4.4, 0, 1.35, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
}
function evidence(r: Connection, layer: Layer, now: number) {
  const all = layer === "all";
  const wait = (all || layer === "wait") && r.facts.some((e) => e.kind === "wait"),
    task = (all || layer === "task") && r.facts.some((e) => e.kind === "task");
  const mail = (all || layer === "message") && r.priority >= 4 && r.facts.some((e) => e.kind === "message");
  const fresh = mail ? Math.exp(-Math.max(0, now - r.at) / 900000) : 0;
  return { all, wait, task, mail, fresh };
}
type Evidence = ReturnType<typeof evidence>;

function lineOpacity({ wait, task, mail, fresh, all }: Evidence, lit: boolean) {
  if (lit) return 0.95;
  if (wait) return 0.84;
  if (task) return 0.57;
  if (mail) return 0.39 + 0.48 * fresh;
  return all ? 0.21 : 0.82;
}
function line(ctx: Pen, curve: Curve, ink: Ink, time: number, lit: boolean, strength: number, facts: Evidence) {
  const { wait, task, mail, all } = facts;
  ctx.strokeStyle = wait ? ink.wait : task ? ink.arrival : mail ? ink.message : ink.link;
  ctx.globalAlpha = strength * lineOpacity(facts, lit);
  ctx.lineWidth = lit ? 1.8 : wait || task || !all ? 1.35 : 1;
  if (wait) {
    ctx.setLineDash([4, 5]);
    ctx.lineDashOffset = -time * 7;
  }
  shape(ctx, curve);
  ctx.setLineDash([]);
}
function lineage(ctx: Pen, curve: Curve, dir: number, ink: Ink, strength: number, kind: "spawn" | "fork") {
  const p = curve(dir > 0 ? 0.1 : 0.9);
  ctx.globalAlpha = strength;
  ctx.strokeStyle = ink.link;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  if (kind === "spawn") ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
  else
    for (const x of [-2, 2]) {
      ctx.moveTo(p.x + x, p.y - 4);
      ctx.lineTo(p.x + x, p.y + 4);
    }
  ctx.stroke();
}
function along(dir: number, pos: number) {
  return dir > 0 ? pos : 1 - pos;
}
function message(
  ctx: Pen,
  s: Stroke,
  dir: number,
  ink: Ink,
  strength: number,
  at: number | undefined,
  { task, fresh }: Evidence,
) {
  const { row: r, curve, length, lit } = s;
  const earlier = (at ?? 0) < r.at;
  const pos = task || length > 95 ? 0.73 : 0.66;
  const size = lit ? 1.32 : earlier ? 0.97 : 1.16 + fresh * 0.19;
  const extra = Math.max(
    0,
    Math.min(
      3,
      (dir > 0 ? r.sent : r.received) - 1,
      Math.floor(((length * (pos - 0.5)) / size - (task ? 11 : 6)) / 4.4),
    ),
  );
  ctx.globalAlpha = strength * (lit || !earlier ? 1 : 0.77);
  mark(ctx, curve, along(dir, pos), dir, ink.status.tool, size, earlier, extra);
}
function showLineage(layer: Layer, lit: boolean, { all, task, mail, wait }: Evidence) {
  return layer === "family" || (all && (lit || (!task && !mail && !wait)));
}
function annotations(ctx: Pen, s: Stroke, ink: Ink, strength: number, layer: Layer, facts: Evidence) {
  const { row: r, curve } = s;
  const family = showLineage(layer, s.lit, facts);
  for (const e of r.facts) {
    const dir = e.to === r.to ? 1 : -1;
    if (family && (e.kind === "spawn" || e.kind === "fork")) {
      lineage(ctx, curve, dir, ink, strength, e.kind);
    } else if (facts.wait && e.kind === "wait") {
      ctx.globalAlpha = strength;
      mark(ctx, curve, along(dir, 0.87), dir, ink.wait, 1.32);
    } else if (facts.mail && e.kind === "message") {
      message(ctx, s, dir, ink, strength, e.at, facts);
    }
  }
}
function draw(ctx: Pen, s: Stroke, ink: Ink, time: number, dim: boolean, now: number, layer: Layer) {
  const { a, b, lit } = s;
  const facts = evidence(s.row, layer, now);
  const strength = (dim ? 0.19 : 1) * Math.min(1, Math.min(a.alpha, b.alpha) * (lit ? 2.8 : 1.65));
  ctx.save();
  line(ctx, s.curve, ink, time, lit, strength, facts);
  if (s.length > 22) {
    ctx.globalAlpha = strength * (lit ? 1 : 0.87);
    if (facts.task) mark(ctx, s.curve, 0.5, 0, ink.arrival, lit ? 1.26 : 0.9);
    annotations(ctx, s, ink, strength, layer, facts);
  }
  ctx.restore();
}
// Deflect a long route around an unrelated nucleus, rather than letting it
// disappear into the core and appear to end there. Keep the chosen side stable.
function path(a: Body, b: Body, core: Body | undefined, bend: number) {
  if (!core || core === a || core === b) return arc(a, b, bend);
  const dx = b.x - a.x,
    dy = b.y - a.y,
    d = Math.max(1, Math.hypot(dx, dy));
  const x = core.x - a.x,
    y = core.y - a.y,
    t = (x * dx + y * dy) / (d * d);
  if (t <= 0 || t >= 1) return arc(a, b, bend);
  const clearance = core.radius + 18,
    side = (y * dx - x * dy) / d;
  const amount = d * t * (1 - t);
  if (Math.abs(side - bend * amount) >= clearance) return arc(a, b, bend);
  const offset = side > 0 ? side - clearance : side + clearance;
  return arc(a, b, Math.max(-1.55, Math.min(1.55, offset / amount)));
}
function ambient(
  ctx: Pen,
  poses: Map<string, Body>,
  rows: Connection[],
  ink: Ink,
  now: number,
  core: Body | undefined,
) {
  const fresh = rows.filter((r) => r.at <= now && now - r.at < 60_000).sort((a, b) => b.at - a.at);
  ctx.save();
  ctx.setLineDash([0.65, 5]);
  ctx.lineCap = "round";
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = ink.message;
  let count = 0;
  for (const row of fresh) {
    const a = poses.get(row.from),
      b = poses.get(row.to);
    if (!a || !b) continue;
    ctx.globalAlpha = Math.min(a.alpha, b.alpha) * 0.46 * (1 - (now - row.at) / 60_000);
    shape(ctx, path(a, b, core, -0.25));
    if (++count === 3) break;
  }
  ctx.restore();
}
function route(row: Connection, a: Body, b: Body, core: Body | undefined, lit: boolean): Stroke {
  const curve = path(a, b, core, row.priority === 5 ? 0.37 : row.priority >= 3 ? -0.25 : 0.14);
  const start = curve(0),
    end = curve(1);
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  return { row, a, b, curve, length, lit };
}

export class Filaments {
  private strokes: Stroke[] = [];
  pick(point: Point, tolerance = 7) {
    let id: string | null = null,
      min = tolerance * tolerance;
    for (const s of this.strokes) {
      if (s.length < 16) continue;
      const n = Math.max(8, Math.ceil(s.length / 8));
      for (let i = 1; i < n; i++) {
        const p = s.curve(i / n);
        const d = (p.x - point.x) ** 2 + (p.y - point.y) ** 2;
        if (d < min) {
          id = s.row.id;
          min = d;
        }
      }
    }
    return id;
  }
  paint(
    ctx: Pen,
    poses: Map<string, Body>,
    rows: Connection[],
    ink: Ink,
    time: number,
    active: string | null,
    picked: string | null,
    layer: Layer,
  ) {
    const now = Date.now();
    this.strokes = [];
    const core = poses.values().next().value;
    // Ambient marks are deliberately not targets: crossing empty space
    // should never open an inspector. Explicit inspection reveals one route.
    if (layer === "recent" || layer === "none") {
      if (!picked) {
        if (layer === "recent") ambient(ctx, poses, rows, ink, now, core);
        return;
      }
      rows = rows.filter((r) => r.id === picked);
      layer = "all";
    }
    const inspecting = !!(active || picked);
    this.trace(poses, rows, core, active, picked);
    for (const stroke of this.strokes) {
      draw(ctx, stroke, ink, time, inspecting && !stroke.lit, now, layer);
    }
  }
  private trace(
    poses: Map<string, Body>,
    rows: Connection[],
    core: Body | undefined,
    active: string | null,
    picked: string | null,
  ) {
    let quota = Math.min(36, poses.size + 4);
    for (const row of rows) {
      const a = poses.get(row.from),
        b = poses.get(row.to);
      if (!a || !b) continue;
      const lit = picked ? row.id === picked : active === row.from || active === row.to;
      if (!lit && row.priority < 5 && quota-- <= 0) continue;
      this.strokes.push(route(row, a, b, core, lit));
    }
  }
}
