import type { Ink } from "./stage-ink.ts";
import { light } from "./core-mesh.ts";
import type { AgentGroup } from "./model.ts";
import { turn, type Point } from "./orbital.ts";

type Pen = CanvasRenderingContext2D;
type Pose = Point & { radius: number; alpha: number };

// The pinpricks form a tiny rotating star chart, not another solid gem.
// Cap its detail by apparent size, never by the cost of the underlying tree.
function chart(group: AgentGroup, r: number, time: number, ink: Ink) {
  const count = Math.min(group.members.length, Math.max(4, Math.min(14, Math.floor(r * 0.65))));
  const phase = time * (group.active ? 0.23 : 0.08) + group.label.length;
  return Array.from({ length: count }, (_, i) => {
    const angle = phase + i * 2.399963;
    const distance = r * 0.83 * Math.sqrt((i + 0.42) / count);
    return {
      x: distance * Math.cos(angle),
      y: distance * Math.sin(angle),
      color: ink.status[group.members[i]!.status],
    };
  });
}

function filaments(ctx: Pen, stars: Point[]) {
  ctx.beginPath();
  for (let i = 1; i < stars.length; i++) {
    const star = stars[i]!;
    let nearest = stars[0]!,
      best = Infinity;
    for (let j = 0; j < i; j++) {
      const other = stars[j]!;
      const d = (other.x - star.x) ** 2 + (other.y - star.y) ** 2;
      if (d < best) {
        nearest = other;
        best = d;
      }
    }
    ctx.moveTo(star.x, star.y);
    ctx.lineTo(nearest.x, nearest.y);
  }
  ctx.stroke();
}

function envelope(ctx: Pen, group: AgentGroup, r: number, alpha: number, time: number, lit: boolean, ink: Ink) {
  const wash = group.kind === "consultation" ? ink.consultation : ink.cluster;
  light(ctx, 0, 0, r * 2.2, wash, alpha * (lit ? 0.56 : 0.26));
  ctx.globalAlpha = alpha;
  const shell = ctx.createLinearGradient(-r, -r, r, r);
  shell.addColorStop(0, "#eaffff");
  shell.addColorStop(0.42, wash + "4d");
  shell.addColorStop(1, wash);
  ctx.strokeStyle = shell;
  ctx.lineWidth = lit ? 1.7 : 1;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, turn);
  ctx.fillStyle = ink.shell;
  ctx.fill();
  ctx.stroke();
  ctx.lineCap = "round";
  ctx.strokeStyle = lit ? ink.active : wash;
  const phase = -time * 0.18;
  for (let i = 0; i < 3; i++) {
    const start = phase + (i * turn) / 3;
    ctx.beginPath();
    ctx.arc(0, 0, r + (lit ? 5 : 3), start, start + (lit ? 1.34 : 0.65));
    ctx.stroke();
  }
}

export function cluster(ctx: Pen, group: AgentGroup, body: Pose, time: number, lit: boolean, ink: Ink) {
  const { radius: r, alpha } = body;
  if (!alpha || r <= 0) return;
  ctx.save();
  ctx.translate(body.x, body.y);
  envelope(ctx, group, r, alpha, time, lit, ink);
  const stars = chart(group, r, time, ink);
  ctx.strokeStyle = ink.filament;
  ctx.lineWidth = 0.96;
  ctx.globalAlpha = alpha * 0.63;
  filaments(ctx, stars);
  for (const [i, star] of stars.entries()) {
    const pulse = 1 + 0.14 * Math.sin(2.1 * time + i * 2);
    const size = Math.min(2.5, 0.6 + 0.066 * r) * pulse;
    light(ctx, star.x, star.y, size * 4.6, star.color, alpha);
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(star.x, star.y, size, 0, turn);
    ctx.fillStyle = star.color;
    ctx.fill();
    ctx.fillStyle = "white";
    ctx.beginPath();
    ctx.arc(star.x, star.y, size * 0.57, 0, turn);
    ctx.fill();
  }
  ctx.restore();
}
