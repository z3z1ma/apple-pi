import { pigment, profileIndex, random, tints } from "../profile-ink.ts";

const palette = Array.from({ length: tints }, (_, slot) => ({ day: pigment(slot, true), night: pigment(slot, false) }));

// A capped antiprism: two staggered rings share a waist between polar tips.
// Draw from the emblem's seed, reserving the first sample for phase and fallback hue.
export function crystal(seed: string, creation?: number) {
  const next = random(seed);
  const phase = next() * Math.PI * 2;
  const sides = 3 + Math.floor(next() * 5);
  const height = 0.82 + next() * 0.32;
  const shoulder = 0.26 + next() * 0.31;
  const taper = (next() - 0.5) * 0.24;
  const twist = (next() - 0.5) * 0.76;
  const width = 1.02 - (height - 0.82) * 0.35;
  return { seed, sides, phase, height, shoulder, taper, twist, width, ...palette[profileIndex(seed, creation)]! };
}
export type Crystal = ReturnType<typeof crystal>;

// Both the distant gem and the subdivided foreground use these same corners.
export function corner(c: Crystal, i: number) {
  const sign = i % 2 ? 1 : -1;
  if (i < 2) return { x: 0, y: c.height * sign, z: 0 };
  const angle = c.phase + ((i - 2 + (sign * c.twist) / 2) * Math.PI) / c.sides;
  const r = c.width * (1 + sign * c.taper);
  return { x: r * Math.cos(angle), y: sign * c.shoulder * c.height, z: r * Math.sin(angle) };
}
