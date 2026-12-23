import type { Track } from "./atlas.ts";
import type { Ink } from "./stage-ink.ts";

type Pen = CanvasRenderingContext2D;
const turn = Math.PI * 2;

// Diffraction spikes identify system centers in the wide view. No geometry
// between unrelated stars: leave those channels to the actual cables.
function star(ctx: Pen, r: number, color: string, fade: number) {
  ctx.globalAlpha = fade * 0.64;
  const starlight = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  starlight.addColorStop(0, color);
  starlight.addColorStop(1, color + "00");
  ctx.fillStyle = starlight;
  ctx.beginPath();
  ctx.moveTo(-r, 0);
  ctx.lineTo(-2, -2);
  ctx.lineTo(0, -r * 0.75);
  ctx.lineTo(2, -2);
  ctx.lineTo(r, 0);
  ctx.lineTo(2, 2);
  ctx.lineTo(0, r * 0.75);
  ctx.lineTo(-2, 2);
  ctx.fill();
}

function disk(ctx: Pen, t: Track, color: string, fade: number) {
  ctx.save();
  const width = t.rx * 1.17;
  ctx.scale(1, t.ry / t.rx);
  const haze = ctx.createRadialGradient(0, 0, 0, 0, 0, width);
  haze.addColorStop(0, color + "38");
  haze.addColorStop(0.56, color + "0b");
  haze.addColorStop(0.85, color + "17");
  haze.addColorStop(1, color + "00");
  ctx.globalAlpha = fade;
  ctx.fillStyle = haze;
  ctx.fillRect(-width, -width, width * 2, width * 2);
  ctx.restore();
}

function plane(ctx: Pen, t: Track, fade: number, color: string, ink: Ink) {
  disk(ctx, t, color, fade);
  // The gradient follows the rolled minor axis: depth is sin(angle) in
  // atlas, not the final screen y. Keep line widths in CSS pixels.
  const rim = ctx.createLinearGradient(0, -t.ry, 0, t.ry);
  rim.addColorStop(0, color + "22");
  rim.addColorStop(0.5, color + "55");
  rim.addColorStop(0.86, color + "95");
  rim.addColorStop(1, ink.filament + "ce");
  ctx.strokeStyle = rim;
  ctx.globalAlpha = fade;
  ctx.lineWidth = 1.05;
  ctx.beginPath();
  ctx.ellipse(0, 0, t.rx, t.ry, 0, 0, turn);
  ctx.stroke();
}

export function orbits(ctx: Pen, tracks: Track[], network: boolean, fade: number, ink: Ink) {
  for (const t of tracks) {
    if (!network && !t.count) continue;
    const color = t.host ? ink.contour : ink.link;
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate(t.tilt);
    ctx.lineCap = "round";
    if (network) {
      if (t.count && t.rx > 0) disk(ctx, t, color, fade * 0.57);
      star(ctx, t.radius * 2.5 + 8, color, fade);
    } else if (t.count && t.rx > 0) plane(ctx, t, fade, color, ink);
    ctx.restore();
  }
}
