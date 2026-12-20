import type { Track } from "./atlas.ts";
import type { Ink } from "./stage-ink.ts";

type Pen = CanvasRenderingContext2D;
const turn = Math.PI * 2;

// Prim's tree joins the visible orbit centers with minimum total ink. This
// dotted guide is purely geometric: not a delivery, wait or inferred access.
export function proximity(tracks: Track[]) {
  const lines: [Track, Track][] = [];
  const cost = tracks.map(() => Infinity),
    from = tracks.map(() => tracks[0]!);
  let current = tracks[0]!;
  const unseen = new Set(tracks.keys());
  unseen.delete(0);
  while (unseen.size) {
    let nearest = -1;
    for (const i of unseen) {
      const t = tracks[i]!;
      const d = (t.x - current.x) ** 2 + (t.y - current.y) ** 2;
      if (d < cost[i]!) {
        cost[i] = d;
        from[i] = current;
      }
      if (nearest < 0 || cost[i]! < cost[nearest]!) nearest = i;
    }
    unseen.delete(nearest);
    current = tracks[nearest]!;
    lines.push([from[nearest]!, current]);
  }
  return lines;
}

function guide(ctx: Pen, tracks: Track[], fade: number, ink: Ink) {
  ctx.save();
  ctx.lineWidth = 1.4;
  ctx.lineCap = "round";
  ctx.setLineDash([1, 6]);
  ctx.strokeStyle = ink.name;
  ctx.globalAlpha = 0.48 * fade;
  ctx.beginPath();
  for (const [a, b] of proximity(tracks)) {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.restore();
}

export function orbits(ctx: Pen, tracks: Track[], network: boolean, fade: number, ink: Ink) {
  if (network) guide(ctx, tracks, fade, ink);
  ctx.save();
  for (const t of tracks) {
    const color = t.host ? ink.contour : ink.link;
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.scale(t.rx, t.ry);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.26);
    glow.addColorStop(0, color);
    glow.addColorStop(1, color + "00");
    ctx.fillStyle = glow;
    ctx.globalAlpha = 0.16 * fade;
    ctx.fillRect(-1.26, -1.26, 2.52, 2.52);
    ctx.restore();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    const levels = network ? [1] : [0.55, 0.77, 1, 1.13];
    for (const r of levels) {
      ctx.globalAlpha = fade * (r === 1 ? 0.34 : 0.13);
      ctx.beginPath();
      ctx.ellipse(t.x, t.y, t.rx * r, t.ry * r, 0, 0, turn);
      ctx.stroke();
    }
  }
  ctx.restore();
}
