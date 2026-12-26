import { random } from "../profile-ink.ts";
import type { Identity } from "./identity.ts";
const turn = Math.PI * 2;

type Pen = CanvasRenderingContext2D;

function disc(ctx: Pen, radius: number, fill: CanvasGradient | string) {
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, turn);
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

// Use the same terrain coordinates and independent random streams at both
// resolutions. Zooming into a small world reveals detail, not a new world.
export function relief(seed: string, side: number) {
  const next = random(`surface:${seed}`);
  const bands = next() ** 1.5;
  const density = 6 + 16 * next();
  const bend = 1 + 8 * next();
  const scale = 1.5 + next() * 3;
  const tilt = next() - 0.5;
  const grid = Float32Array.from({ length: 4096 }, () => next() - 0.5);
  function noise(x: number, y: number) {
    const i = Math.floor(x),
      j = Math.floor(y);
    const k = i + 64 * j;
    const u = x - i,
      v = y - j;
    return (
      (1 - v) * ((1 - u) * grid[k & 4095]! + u * grid[(k + 1) & 4095]!) +
      v * ((1 - u) * grid[(k + 64) & 4095]! + u * grid[(k + 65) & 4095]!)
    );
  }
  const tile = document.createElement("canvas");
  tile.width = tile.height = side;
  const ctx = tile.getContext("2d")!;
  const image = ctx.createImageData(side, side);
  const { data } = image;
  for (let p = 0; p < side * side; p++) {
    const x = (((p % side) + 0.5) * 2) / side - 1,
      y = ((Math.floor(p / side) + 0.5) * 2) / side - 1;
    // Bend strata around the limb. Layer fine turbulence over the broad
    // folds so that the same fronts read at both map and orbital scales.
    const depth = 1 - x * x - y * y;
    if (depth < -0.03) continue;
    const z = Math.sqrt(Math.max(0, depth));
    const u = x + z * 0.23,
      v = y + z * tilt;
    const fold =
      noise(2 * u, 3 * v) + 0.38 * noise(5 * u, 7 * v) + 0.16 * noise(12 * u, 17 * v) + 0.08 * noise(35 * u, 37 * v);
    const band = density * v + bend * fold;
    const strata = 0.33 * Math.sin(band) + 0.16 * Math.sin(2.1 * band + 0.5) + 0.11 * Math.cos(4 * band);
    const mineral = noise(scale * u + fold, scale * v + fold) + 0.46 * fold;
    const value = bands * strata + (1 - bands) * mineral + 0.21 * noise(13 * u, 15 * v) + 0.15 * (next() - 0.5);
    const k = p * 4;
    data[k] = value > 0 ? 255 : 8;
    data[k + 1] = value > 0 ? 255 : 21;
    data[k + 2] = value > 0 ? 255 : 56;
    data[k + 3] = Math.abs(value) * 225;
  }
  ctx.putImageData(image, 0, 0);
  const impact = random(`basins:${seed}`);
  ctx.translate(side / 2, side / 2);
  ctx.scale(side / 200, side / 200);
  const count = Math.round((1 - bands) * 155);
  for (let i = 0; i < count; i++) {
    const a = impact() * turn;
    const d = 35 + impact() * 59;
    const size = 0.38 + impact() ** 5 * 6;
    ctx.globalAlpha = 0.23 + impact() * 0.47;
    if (size * side > 140) basin(ctx, d * Math.cos(a), d * Math.sin(a), size);
  }
  return { seed, tile };
}

export function planet(
  ctx: CanvasRenderingContext2D,
  r: number,
  identity: Identity,
  alpha: number,
  tiles: Map<string, HTMLCanvasElement>,
  day: boolean,
) {
  const { day: tint, seed, phase } = identity;
  let tile = tiles.get(seed);
  if (!tile) tiles.set(seed, (tile = relief(seed, 80).tile));
  const sun = ctx.createRadialGradient(-0.37 * r, -0.47 * r, 0, -0.18 * r, -0.22 * r, 1.28 * r);
  sun.addColorStop(0, tint.tone(0.96, 0.04));
  sun.addColorStop(0.41, day ? tint.tone(0.76, 0.125) : tint.tone(0.7, 0.15));
  sun.addColorStop(0.66, tint.rim);
  sun.addColorStop(0.86, day ? tint.tone(0.33, 0.1) : tint.tone(0.26, 0.1));
  sun.addColorStop(1, tint.tone(0.56, 0.12));
  ctx.globalAlpha = alpha;
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, turn);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.rotate(phase);
  ctx.drawImage(tile, -r, -r, r * 2, r * 2);
  ctx.restore();
  const dusk = ctx.createRadialGradient(-0.34 * r, -0.43 * r, 0.59 * r, -0.23 * r, -0.34 * r, 1.41 * r);
  dusk.addColorStop(0, "#07143b00");
  dusk.addColorStop(0.78, day ? "#07143b9e" : "#07143bba");
  dusk.addColorStop(1, tint.tone(0.81, 0.105, 0.63));
  ctx.fillStyle = dusk;
  ctx.fill();
  ctx.strokeStyle = tint.rim;
  ctx.lineWidth = 0.7;
  ctx.stroke();
}
