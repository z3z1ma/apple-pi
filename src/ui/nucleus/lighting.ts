import type { pigment } from "../profile-ink.ts";

type Context = CanvasRenderingContext2D;
export type Tint = ReturnType<typeof pigment>;

// The profile palette is OKLCH; status lights still use six-digit sRGB.
function fade(color: string, alpha: "73" | "00") {
  return color.startsWith("#") ? color + alpha : `${color.slice(0, -1)} / ${alpha === "73" ? 0.45 : 0})`;
}

// The palette is fixed. Draw a unit glow in local coordinates so moving
// agents don't parse three CSS colors and allocate a gradient every frame.
const lights = new Map<string, CanvasGradient>();
function glowFor(ctx: Context, color: string) {
  const cached = lights.get(color);
  if (cached) return cached;
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  glow.addColorStop(0, color);
  glow.addColorStop(0.33, fade(color, "73"));
  glow.addColorStop(1, fade(color, "00"));
  lights.set(color, glow);
  return glow;
}

export function light(ctx: Context, x: number, y: number, radius: number, color: string, alpha: number) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = glowFor(ctx, color);
  ctx.save();
  ctx.transform(radius, 0, 0, radius, x, y);
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}
