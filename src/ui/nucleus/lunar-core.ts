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

// Retain the blue glass at rest. As work starts, borrow only the hue of
// the wire, preserving each original stop's dark/light range and opacity.
function glassHue(rim: string, heat: number) {
  const rgb = [1, 3, 5].map((i) => parseInt(rim.slice(i, i + 2), 16));
  const low = Math.min(...rgb);
  const span = Math.max(1, Math.max(...rgb) - low);
  const amount = Math.min(1, heat / 0.68);
  return (blue: string) => {
    const min = parseInt(blue.slice(1, 3), 16);
    const range = parseInt(blue.slice(5, 7), 16) - min;
    const channels = rgb.map((c, i) => {
      const original = parseInt(blue.slice(1 + i * 2, 3 + i * 2), 16);
      const target = min + range * ((c - low) / span);
      return Math.round(original + amount * (target - original))
        .toString(16)
        .padStart(2, "0");
    });
    return "#" + channels.join("") + blue.slice(7);
  };
}

function lens(ctx: Pen, alpha: number, spark: number, hue: ReturnType<typeof glassHue>) {
  const edge = ctx.createRadialGradient(0, 0, 66, 0, 0, 100);
  edge.addColorStop(0, hue("#5094c900"));
  edge.addColorStop(0.62, hue("#31639d44"));
  edge.addColorStop(0.8, hue("#104f927a"));
  edge.addColorStop(0.91, hue("#a7efffc9"));
  edge.addColorStop(0.96, "#ffffffed");
  edge.addColorStop(1, hue("#4075a9"));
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
  ctx.fillStyle = hue("#e3ffffdc");
  ctx.beginPath();
  ctx.moveTo(-24, 89);
  ctx.bezierCurveTo(28, 105, 88, 65, 92, 8);
  ctx.bezierCurveTo(78, 66, 28, 90, -24, 89);
  ctx.fill();
  light(ctx, 51, 72, 39, hue("#baffff"), alpha * (0.69 + spark * 0.3));
  light(ctx, -64, -63, 29, "#ffffff", alpha);
}

export function lunar(ctx: Pen, tint: Tint, pose: Pose, heat: number) {
  const hue = glassHue(tint.rim, heat);
  const { alpha, yaw, pitch, spark } = pose;
  const body = ctx.createRadialGradient(-29, -39, 3, -6, -10, 107);
  body.addColorStop(0, "#ffffff");
  body.addColorStop(0.44, hue("#edfaff"));
  body.addColorStop(0.73, hue("#b3dcf6"));
  body.addColorStop(0.95, hue("#578dc7"));
  body.addColorStop(1, hue("#3465ac"));
  ctx.globalAlpha = alpha;
  disc(ctx, 100, body);
  ctx.clip();
  ctx.save();
  ctx.rotate(yaw * 0.31);
  ctx.globalAlpha = alpha * (0.46 + 0.36 * pose.detail);
  mineral ??= relief();
  ctx.drawImage(mineral, -107, -107 + pitch * 4, 214, 214);
  ctx.restore();
  light(ctx, 54, 51, 120, tint.base, alpha * (0.36 + 0.25 * spark));
  light(ctx, -56, 52, 97, tint.rim, alpha * 0.48);
  if (pose.waiting > 0.01) {
    ctx.save();
    ctx.scale(1, 0.28);
    light(ctx, 0, pose.sweep / 0.28, 132, "#ffffff", alpha * pose.waiting * 0.8);
    ctx.restore();
  }
  lens(ctx, alpha, spark, hue);
}
