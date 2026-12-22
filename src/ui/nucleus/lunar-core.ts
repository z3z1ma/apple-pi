import { light, type Pose, type Tint } from "./core-mesh.ts";

type Pen = CanvasRenderingContext2D;
const tau = Math.PI * 2;
let mineral: HTMLCanvasElement | undefined;

function disc(ctx: Pen, radius: number, fill: CanvasGradient | string) {
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, tau);
  ctx.fillStyle = fill;
  ctx.fill();
}

// Foreshorten the small impact basins toward the limb. Light catches the
// inside of the far wall and the outside of the near lip.
function basin(ctx: Pen, x: number, y: number, r: number) {
  ctx.save();
  ctx.translate(x, y);
  const angle = Math.atan2(y, x);
  ctx.rotate(angle);
  ctx.scale(Math.sqrt(1 - (x * x + y * y) / 10000), 1);
  ctx.rotate(-angle);
  const lip = ctx.createLinearGradient(-r, -r, r, r);
  lip.addColorStop(0, "#ffffffcf");
  lip.addColorStop(1, "#396aa460");
  disc(ctx, r, lip);
  const bowl = ctx.createRadialGradient(r * 0.37, r * 0.45, 0, 0, 0, r);
  bowl.addColorStop(0, "#eefaff");
  bowl.addColorStop(0.65, "#95b9d6");
  bowl.addColorStop(1, "#44739c");
  disc(ctx, r * 0.84, bowl);
  ctx.restore();
}

// Build one reusable, transparent relief map. Interpolating the same noise
// at different scales gives broad mineral clouds down to individual grains.
function relief() {
  let seed = 712;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const tile = document.createElement("canvas");
  tile.width = tile.height = 640;
  const ctx = tile.getContext("2d", { willReadFrequently: true })!;
  const noise = document.createElement("canvas");
  noise.width = noise.height = 320;
  const source = noise.getContext("2d")!;
  const pixels = source.createImageData(320, 320);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = random() * 255;
    pixels.data[i + 3] = 255;
  }
  source.putImageData(pixels, 0, 0);
  for (let side = 10; side <= 320; side *= 2) {
    ctx.globalAlpha = 10 / side;
    ctx.drawImage(noise, 0, 0, side, side, 0, 0, 640, 640);
  }
  const map = ctx.getImageData(0, 0, 640, 640);
  const data = map.data;
  for (let i = 0; i < data.length; i += 4) {
    const v = data[i]! - 128 + (random() - 0.5) * 34;
    data[i] = v > 0 ? 255 : 30;
    data[i + 1] = v > 0 ? 255 : 83;
    data[i + 2] = v > 0 ? 255 : 139;
    data[i + 3] = Math.abs(v) * 1.25;
  }
  ctx.putImageData(map, 0, 0);
  ctx.translate(320, 320);
  ctx.scale(3, 3);
  for (let i = 0; i < 260; i++) {
    const a = random() * tau;
    const d = 36 + random() * 59;
    ctx.globalAlpha = 0.23 + random() * 0.52;
    basin(ctx, d * Math.cos(a), d * Math.sin(a), 0.32 + random() ** 6 * 4.6);
  }
  return tile;
}

// Two refracted surfaces seen through a spherical lens. Their crests pass
// in opposite directions; neither the pigment nor the meniscus is outside
// the silhouette. The moon relief remains visible through the shallows.
function current(ctx: Pen, tint: Tint, pose: Pose, front: boolean) {
  const phase = pose.time * (front ? 1.08 : -0.79);
  const drift = 22 * Math.sin(phase + (front ? 0 : 1.8));
  const rise = 9 * Math.cos(phase * 1.43);
  const level = (front ? 56 : 39) + rise;
  const left = (front ? 18 : -23) + drift;
  const right = (front ? -16 : 4) - drift;
  const water = ctx.createLinearGradient(0, -43, 0, 99);
  water.addColorStop(0, tint.rim + "66");
  water.addColorStop(0.41, tint.rim + "94");
  water.addColorStop(0.77, tint.base + "dc");
  water.addColorStop(1, tint.base);
  ctx.beginPath();
  ctx.moveTo(-104, left - 35);
  ctx.bezierCurveTo(-75, left + 42, -42, level + drift, 0, level);
  ctx.bezierCurveTo(40, level - drift, 77, right + 53, 104, right - 43);
  ctx.lineTo(105, 105);
  ctx.lineTo(-105, 105);
  ctx.closePath();
  ctx.fillStyle = water;
  ctx.globalAlpha = pose.alpha * (front ? 0.92 : 0.76);
  ctx.fill();
  const film = ctx.createLinearGradient(-100, 0, 100, 0);
  film.addColorStop(0, tint.rim + "00");
  film.addColorStop(0.35 + drift / 200, "#ffffffcb");
  film.addColorStop(0.65, tint.light + "47");
  film.addColorStop(0.87, "#ffffffdd");
  film.addColorStop(1, tint.rim + "00");
  ctx.strokeStyle = film;
  ctx.lineWidth = front ? 1.5 : 0.85;
  ctx.stroke();
}

function lens(ctx: Pen, tint: Tint, alpha: number, spark: number) {
  const edge = ctx.createRadialGradient(0, 0, 66, 0, 0, 100);
  edge.addColorStop(0, tint.base + "00");
  edge.addColorStop(0.62, tint.base + "55");
  edge.addColorStop(0.8, tint.base + "bb");
  edge.addColorStop(0.91, tint.rim + "de");
  edge.addColorStop(0.96, "#ffffffed");
  edge.addColorStop(1, tint.base);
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
  ctx.fillStyle = tint.light + "df";
  ctx.beginPath();
  ctx.moveTo(-24, 89);
  ctx.bezierCurveTo(28, 105, 88, 65, 92, 8);
  ctx.bezierCurveTo(78, 66, 28, 90, -24, 89);
  ctx.fill();
  light(ctx, 51, 72, 39, tint.light, alpha * (0.69 + spark * 0.3));
  light(ctx, -64, -63, 29, "#ffffff", alpha);
}

export function lunar(ctx: Pen, tint: Tint, pose: Pose) {
  const { alpha, yaw, pitch, spark } = pose;
  const body = ctx.createRadialGradient(-29, -39, 3, -6, -10, 107);
  body.addColorStop(0, "#ffffff");
  body.addColorStop(0.44, "#edfaff");
  body.addColorStop(0.73, tint.light);
  body.addColorStop(0.95, tint.rim);
  body.addColorStop(1, tint.base);
  ctx.globalAlpha = alpha;
  disc(ctx, 100, body);
  ctx.clip();
  ctx.save();
  ctx.rotate(yaw * 0.31);
  ctx.globalAlpha = alpha * (0.46 + 0.36 * pose.detail);
  mineral ??= relief();
  ctx.drawImage(mineral, -107, -107 + pitch * 4, 214, 214);
  ctx.restore();
  current(ctx, tint, pose, false);
  current(ctx, tint, pose, true);
  light(ctx, 54, 51, 120, tint.base, alpha * (0.18 + 0.25 * spark));
  light(ctx, -56, 52, 97, tint.rim, alpha * 0.48);
  if (pose.waiting > 0.01) {
    ctx.save();
    ctx.scale(1, 0.28);
    light(ctx, 0, pose.sweep / 0.28, 132, "#ffffff", alpha * pose.waiting * 0.8);
    ctx.restore();
  }
  lens(ctx, tint, alpha, spark);
}
