import { random } from "../profile-ink.ts";

type Pen = CanvasRenderingContext2D;

// Wind stretches each front into filaments on a shell above the sphere.
// Sample both edges in longitude and latitude once, not per frame.
function front(i: number) {
  const next = random(`cirrus:${i}`);
  const latitude = [-0.7, 0.46, -0.32, 0.72, -0.51, 0.24][i]!;
  const length = 1.28 + next() * 0.93;
  const drift = 0.28 + next() * 0.16;
  const strands = Array.from({ length: 20 }, (_, k) => {
    const offset = (next() - 0.5) * 0.17;
    const start = next() * 0.56;
    const span = (1 - start) * (0.42 + next() * 0.58);
    const shear = (next() - 0.5) * 0.12;
    const height = 1.07 + next() * 0.032;
    const width = k % 4 === 0 ? 0.048 : 0.008 + 0.016 * next();
    return Array.from({ length: 34 }, (_, j) => {
      const u = Math.min(j, 33 - j) / 16;
      const t = start + span * u;
      const lon = length * t;
      const curl = Math.sin(5 * t + i) * 0.062 + 0.014 * Math.sin(14 * t + i);
      const lat = latitude + curl + offset + shear * t + (j < 17 ? width : -width) * Math.sin(Math.PI * u);
      const rho = height * Math.cos(lat);
      return {
        x: rho * Math.sin(lon),
        y: height * Math.sin(lat),
        z: rho * Math.cos(lon),
        horizon: -Math.sqrt(height * height - 1),
      };
    });
  });
  return { strands, drift, phase: i * 2.4 };
}

let fronts: ReturnType<typeof front>[] | undefined;
const tilt = 0.36,
  c = Math.cos(tilt),
  s = Math.sin(tilt);

type Strand = ReturnType<typeof front>["strands"][number];

// Clip each filament against the limb in depth. Interpolate the crossing
// rather than dropping whole segments as they go behind the planet.
function project(strand: Strand, a: number, b: number, vapor: Path2D, shadow: Path2D) {
  let px = 0,
    py = 0,
    previous = 0;
  let started = false,
    first = true,
    shade = true;
  function point(x: number, y: number) {
    if (started) vapor.lineTo(x, y);
    else vapor.moveTo(x, y);
    started = true;
  }
  for (const p of strand) {
    const x = a * p.x + b * p.z;
    const depth = a * p.z - b * p.x;
    const y = c * p.y - s * depth;
    const z = s * p.y + c * depth;
    const visible = z - p.horizon;
    if (!first && Math.sign(visible) !== Math.sign(previous)) {
      const t = previous / (previous - visible);
      point(px + t * (x - px), py + t * (y - py));
    }
    if (visible >= 0) point(x, y);
    px = x;
    py = y;
    previous = visible;
    first = false;
    // First intersection of a sun ray with the unit sphere.
    const dot = 0.8 * z - 0.36 * x - 0.48 * y;
    const disc = dot * dot - p.horizon * p.horizon;
    if (dot <= 0 || disc < 0) continue;
    const d = dot - Math.sqrt(disc);
    if (z < 0.8 * d) continue;
    const sx = x + 0.36 * d,
      sy = y + 0.48 * d;
    if (shade) shadow.moveTo(sx, sy);
    else shadow.lineTo(sx, sy);
    shade = false;
  }
}

export function clouds(ctx: Pen, r: number, time: number, alpha: number) {
  const vapor = Array.from({ length: 5 }, () => new Path2D()),
    shadow = new Path2D();
  fronts ??= Array.from({ length: 6 }, (_, i) => front(i));
  for (const bank of fronts) {
    const yaw = bank.phase + time * bank.drift;
    const a = Math.cos(yaw),
      b = Math.sin(yaw);
    for (const [i, strand] of bank.strands.entries()) {
      if (r < 40 && i % 4 !== 0) continue;
      project(strand, a, b, vapor[i % 5]!, shadow);
    }
  }
  ctx.save();
  ctx.scale(r, r);
  ctx.rotate(-0.4);
  ctx.fillStyle = "#143d72";
  ctx.globalAlpha = alpha * 0.095;
  ctx.fill(shadow);
  ctx.fillStyle = "#ffffff";
  ctx.globalAlpha = alpha * (r < 40 ? 0.42 : 0.235);
  for (const layer of vapor) ctx.fill(layer);
  ctx.restore();
}
