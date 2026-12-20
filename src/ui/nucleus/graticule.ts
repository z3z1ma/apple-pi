import { turn, type Field } from "./orbital.ts";

type Pen = CanvasRenderingContext2D;

// The hour scale stays registered to the center of the projected field,
// independent of orbital motion and the parallax of the background stars.
function scale(ctx: Pen, r: number) {
  const fine = r > 180;
  const divisions = fine ? 240 : 120;
  ctx.strokeStyle = "#45576980";
  ctx.fillStyle = "#455769ae";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = '500 9px "Geist Mono Variable", monospace';
  ctx.beginPath();
  for (let i = 0; i < divisions; i++) {
    const angle = (i * turn) / divisions;
    const x = Math.sin(angle),
      y = -Math.cos(angle);
    const length = i % (divisions / 24) ? 3 : 9;
    ctx.moveTo(x * r, y * r);
    ctx.lineTo(x * (r + length), y * (r + length));
    if (fine && i % 30 === 0) ctx.fillText(`${i / 10}ʰ`, x * (r + 20), y * (r + 20));
  }
  ctx.stroke();
}

export function graticule(ctx: Pen, f: Field, w: number, h: number) {
  const r = Math.min(Math.min(f.x, f.y) * 0.89, Math.min(f.x, f.y) - 36);
  if (r < 60) return;
  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.lineWidth = 0.8;
  const grid = ctx.createLinearGradient(0, -f.y, 0, h - f.y);
  grid.addColorStop(0, "#53616e00");
  grid.addColorStop(0.16, "#53616e20");
  grid.addColorStop(0.84, "#53616e20");
  grid.addColorStop(1, "#53616e00");
  ctx.strokeStyle = grid;
  ctx.beginPath();
  const reach = Math.hypot(w - f.x, h - f.y);
  for (let i = 0; i < 24; i++) {
    const a = (i * turn) / 24;
    const x = Math.sin(a),
      y = Math.cos(a);
    ctx.moveTo(x * f.radius * 1.16, y * f.radius * 1.16);
    ctx.lineTo(x * reach, y * reach);
  }
  for (let i = 2; (i * r) / 4 <= reach; i++) {
    const d = (i * r) / 4;
    ctx.moveTo(d, 0);
    ctx.arc(0, 0, d, 0, turn);
  }
  ctx.stroke();
  ctx.strokeStyle = "#495b6d50";
  ctx.beginPath();
  ctx.arc(0, 0, r - 3, 0, turn);
  ctx.stroke();
  scale(ctx, r);
  ctx.restore();
}
