import { corner, type Crystal } from "./crystal.ts";
import type { pigment } from "../profile-ink.ts";

type Position = { x: number; y: number; z: number };
type Point = Position & { gleam: number };
type Vertex = Position & { bulge: number; screen: Point };
type Wire = { a: Point; b: Point; seam: boolean };
type Facet = [Point, Point, Point];

function vertex({ x, y, z }: Position, bulge = 0): Vertex {
  return { x, y, z, bulge, screen: { x: 0, y: 0, z: 0, gleam: 0 } };
}

// Split each triangular face into four, sharing a single midpoint on each
// edge. Its small radial offset lets the crystal breathe without losing its cut.
export function mesh(c: Crystal) {
  const vertices = Array.from({ length: 2 * c.sides + 2 }, (_, i) => vertex(corner(c, i)));
  const wires: Wire[] = [],
    facets: Facet[] = [];
  const count = vertices.length;
  const mid = new Map<number, Point>();
  function split(i: number, j: number) {
    const key = Math.min(i, j) * count + Math.max(i, j);
    const found = mid.get(key);
    if (found) return found;
    const a = vertices[i]!,
      b = vertices[j]!;
    const m = vertex({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }, 0.12);
    vertices.push(m);
    mid.set(key, m.screen);
    wires.push({ a: a.screen, b: m.screen, seam: false }, { a: b.screen, b: m.screen, seam: false });
    return m.screen;
  }
  function face(i: number, j: number, k: number) {
    const a = vertices[i]!.screen,
      b = vertices[j]!.screen,
      d = vertices[k]!.screen;
    const ab = split(i, j),
      bd = split(j, k),
      da = split(k, i);
    facets.push([a, ab, da], [b, bd, ab], [d, da, bd], [ab, bd, da]);
    wires.push({ a: ab, b: bd, seam: true }, { a: bd, b: da, seam: true }, { a: da, b: ab, seam: true });
  }
  const ring = (i: number) => 2 + (i % (2 * c.sides));
  for (let i = 0; i < 2 * c.sides; i++) {
    face(i % 2, ring(i), ring(i + 2));
    face(ring(i), ring(i + 1), ring(i + 2));
  }
  return { seed: c.seed, vertices, wires, facets };
}

type Mesh = ReturnType<typeof mesh>;

export type Pose = {
  time: number;
  thought: number;
  yaw: number;
  pitch: number;
  detail: number;
  sweep: number;
  waiting: number;
  spark: number;
  alpha: number;
};

function project(body: Mesh, { yaw, pitch, detail, thought, time }: Pose) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    u = Math.cos(pitch),
    v = Math.sin(pitch);
  // A travelling caustic follows the curvature of the front shell. Sample
  // once per vertex so adjoining facets and their junctions light together.
  const crest = 2.4 * time;
  for (const p of body.vertices) {
    const x = c * p.x + s * p.z,
      z = c * p.z - s * p.x;
    const r = 1 + p.bulge * detail;
    const out = p.screen;
    out.z = (z * u + p.y * v) * r;
    const scale = (99 * r) / (1 - 0.105 * out.z);
    out.x = x * scale;
    out.y = (p.y * u - z * v) * scale;
    const phase = 0.036 * out.y + 0.018 * out.x + 2.1 * out.z;
    out.gleam = thought * Math.max(0, Math.sin(phase + crest)) ** 4;
  }
}

type Context = CanvasRenderingContext2D;
export type Tint = ReturnType<typeof pigment>;

// The profile palette is OKLCH; status lights still use six-digit sRGB.
function fade(color: string, alpha: "73" | "00") {
  return color.startsWith("#") ? color + alpha : `${color.slice(0, -1)} / ${alpha === "73" ? 0.45 : 0})`;
}

// The palette is fixed. Draw a unit glow in local coordinates so moving
// vertices don't parse three CSS colors and allocate a gradient every frame.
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

function glass(ctx: Context, body: Mesh, tint: Tint, alpha: number) {
  ctx.fillStyle = tint.rim;
  for (const [a, b, c] of body.facets) {
    const z = (a.z + b.z + c.z) / 3;
    if (z < 0) continue;
    // Grazing light and one softbox above the left shoulder.
    const key = Math.max(0, 0.32 - (a.x + b.x + c.x + a.y + b.y + c.y) / 480);
    const glint = (a.gleam + b.gleam + c.gleam) / 3;
    ctx.globalAlpha = alpha * Math.min(1, z * 10) * (0.39 * glint + 0.018 + key ** 3 * 0.13 + (1 - z) ** 3 * 0.12);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.fill();
  }
}

function lattice(ctx: Context, body: Mesh, tint: Tint, pose: Pose, weight: number) {
  const wire = ctx.createLinearGradient(-18, -100, 18, 100);
  wire.addColorStop(0, tint.light);
  wire.addColorStop(0.5, tint.rim);
  wire.addColorStop(1, tint.base);
  ctx.lineCap = "round";
  for (const { a, b, seam } of body.wires) {
    const z = (a.z + b.z) / 2;
    const near = Math.max(0, Math.min(1, z * 2.5 + 0.6));
    const alpha = pose.alpha * (0.14 + near * 0.76) * (seam ? 0.75 * pose.detail : 1);
    const band =
      (a.gleam + b.gleam) * 0.5 + pose.waiting * Math.max(0, 1 - Math.abs(pose.sweep - (a.y + b.y) / 2) / 34);
    ctx.lineWidth = weight * (seam ? 0.86 : 1.32);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = wire;
    ctx.globalAlpha = alpha;
    ctx.stroke();
    if (near < 0.2) continue;
    ctx.strokeStyle = band > 0.25 ? tint.light : tint.rim;
    ctx.globalAlpha = alpha * (0.105 + band * 0.34 + pose.spark * 0.12);
    ctx.lineWidth *= 4.2;
    ctx.stroke();
  }
}

function jewels(ctx: Context, body: Mesh, tint: Tint, pose: Pose, weight: number) {
  for (const p of body.vertices) {
    const { x, y, z, gleam } = p.screen;
    const facing = Math.min(1, Math.max(0, z * 2.5 + 0.6));
    const major = !p.bulge;
    const power = major ? 1 : pose.detail * 0.73;
    const band = gleam + pose.waiting * Math.max(0, 1 - Math.abs(pose.sweep - y) / 34);
    const size = weight * (major ? 2.55 : 1.38) * (1 + band * 0.66 + pose.spark * 0.22);
    const opacity = pose.alpha * (0.19 + facing * 0.81) * power;
    const halo = major ? 1 : Math.min(1, band * 2);
    if (halo > 0.01) light(ctx, x, y, size * 5.7, tint.rim, 0.84 * opacity * halo);
    if (gleam > 0.45 && facing > 0) {
      ctx.globalAlpha = opacity * (gleam - 0.45) * 1.6;
      glint(ctx, x, y, size * 3.4);
    }
    ctx.globalAlpha = opacity;
    ctx.fillStyle = major ? "#ffffff" : tint.light;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Four tapered rays, with no hard stroke or rotating indicator.
function glint(ctx: Context, x: number, y: number, size: number) {
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x, y, x + size * 0.72, y);
  ctx.quadraticCurveTo(x, y, x, y + size);
  ctx.quadraticCurveTo(x, y, x - size * 0.72, y);
  ctx.quadraticCurveTo(x, y, x, y - size);
  ctx.fill();
}

export function shell(ctx: Context, body: Mesh, tint: Tint, pose: Pose, radius: number) {
  project(body, pose);
  // Keep the wirework legible when the whole stage has zoomed out.
  const weight = Math.min(1.72, Math.max(0.68, (95 / radius) ** 0.55));
  glass(ctx, body, tint, pose.alpha);
  lattice(ctx, body, tint, pose, weight);
  jewels(ctx, body, tint, pose, weight);
}
