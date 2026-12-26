import { light, type Tint } from "./lighting.ts";

export type Pose = {
  yaw: number;
  pitch: number;
  detail: number;
  sweep: number;
  waiting: number;
  spark: number;
  alpha: number;
};

type Pen = CanvasRenderingContext2D;
const tau = Math.PI * 2;

function disc(ctx: Pen, radius: number, fill: CanvasGradient | string) {
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, tau);
  ctx.fillStyle = fill;
  ctx.fill();
}

function lens(ctx: Pen, alpha: number, spark: number, tint: Tint) {
  const { tone } = tint;
  const edge = ctx.createRadialGradient(0, 0, 66, 0, 0, 100);
  edge.addColorStop(0, tone(0.62, 0.11, 0));
  edge.addColorStop(0.62, tone(0.48, 0.11, 0.27));
  edge.addColorStop(0.8, tone(0.42, 0.13, 0.48));
  edge.addColorStop(0.91, tone(0.91, 0.08, 0.79));
  edge.addColorStop(0.96, "#ffffffed");
  edge.addColorStop(1, tint.rim);
  ctx.globalAlpha = alpha;
  disc(ctx, 100, edge);
  // A curved softbox reflection and the refracted crescent opposite it.
  const shine = ctx.createLinearGradient(-47, -82, -16, -34);
  shine.addColorStop(0, "#fffffffa");
  shine.addColorStop(1, "#ffffff00");
  ctx.fillStyle = shine;
  ctx.beginPath();
  ctx.moveTo(-88, -26);
  ctx.bezierCurveTo(-72, -84, -9, -109, 45, -79);
  ctx.bezierCurveTo(9, -81, -50, -28, -88, -26);
  ctx.fill();
  ctx.fillStyle = tone(0.98, 0.03, 0.86);
  ctx.beginPath();
  ctx.moveTo(-24, 89);
  ctx.bezierCurveTo(28, 105, 88, 65, 92, 8);
  ctx.bezierCurveTo(78, 66, 28, 90, -24, 89);
  ctx.fill();
  light(ctx, 51, 72, 39, tone(0.92, 0.07), alpha * (0.69 + spark * 0.3));
  light(ctx, -64, -63, 29, "#ffffff", alpha);
}

export function lunar(ctx: Pen, tint: Tint, pose: Pose, mineral: HTMLCanvasElement, phase: number, day: boolean) {
  const { tone } = tint;
  const { alpha, yaw, pitch, spark } = pose;
  const body = ctx.createRadialGradient(-29, -39, 3, -6, -10, 107);
  body.addColorStop(0, day ? "#ffffff" : tone(0.99, 0.012));
  body.addColorStop(0.44, day ? tone(0.97, 0.025) : tone(0.91, 0.069));
  body.addColorStop(0.73, day ? tone(0.86, 0.078) : tone(0.75, 0.134));
  body.addColorStop(0.95, day ? tone(0.64, 0.13) : tone(0.44, 0.14));
  body.addColorStop(1, tint.rim);
  ctx.globalAlpha = alpha;
  disc(ctx, 100, body);
  ctx.save();
  ctx.clip();
  ctx.save();
  ctx.rotate(phase + yaw * 0.31);
  ctx.globalAlpha = alpha * (0.46 + 0.36 * pose.detail);
  ctx.drawImage(mineral, -103, -103 + pitch * 3, 206, 206);
  ctx.restore();
  light(ctx, 54, 51, 120, tint.base, alpha * (0.36 + 0.25 * spark));
  light(ctx, -56, 52, 97, tint.rim, alpha * 0.48);
  if (pose.waiting > 0.01) {
    ctx.save();
    ctx.scale(1, 0.28);
    light(ctx, 0, pose.sweep / 0.28, 132, "#ffffff", alpha * pose.waiting * 0.8);
    ctx.restore();
  }
  lens(ctx, alpha, spark, tint);
  ctx.restore();
}
