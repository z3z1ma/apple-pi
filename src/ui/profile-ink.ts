export function random(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 1000) / 1000;
  };
}

// Hues in creation order: blue, violet, magenta, berry, cyan, slate and petrol families, apart from each other in OKLab
// in both themes and from saffron (needs you), green (live) and red (Stop). Dark is lighter.
// [lightness light, lightness dark, chroma light, chroma dark, hue]
const HUES = [
  [0.44, 0.69, 0.23, 0.16, 264],
  [0.48, 0.7, 0.2, 0.177, 336],
  [0.56, 0.78, 0.09, 0.098, 205],
  [0.37, 0.65, 0.13, 0.14, 2],
  [0.42, 0.68, 0.16, 0.15, 300],
  [0.42, 0.66, 0.09, 0.095, 236],
  [0.62, 0.81, 0.12, 0.094, 272],
  [0.7, 0.82, 0.12, 0.11, 336],
  [0.3, 0.61, 0.08, 0.093, 200],
  [0.72, 0.84, 0.09, 0.083, 236],
] as const;

export const tints = HUES.length;

// The nth hue: an agent's by creation order, or a chart's nth series when no agent is charted.
export function tint(n: number) {
  const [l, ld, c, cd, h] = HUES[n % HUES.length] ?? HUES[0]!;
  return `light-dark(oklch(${l} ${c} ${h}), oklch(${ld} ${cd} ${h}))`;
}

// Use the same fallback for a shared address or an agent absent from the roster.
export function profileIndex(seed: string, creation?: number) {
  return creation !== undefined && creation >= 0 ? creation % tints : Math.floor(random(seed)() * tints);
}

// Canvas gradients cannot resolve light-dark(). Keep the exact profile pigment
// for the rim and vary only lightness and chroma across its glass and highlights.
export function pigment(slot: number, day: boolean) {
  const [l, ld, c, cd, h] = HUES[slot] ?? HUES[0];
  const tone = (lightness: number, chroma: number, alpha?: number) =>
    `oklch(${lightness} ${chroma} ${h}${alpha === undefined ? "" : ` / ${alpha}`})`;
  return {
    rim: day ? tone(l, c) : tone(ld, cd),
    light: tone(0.94, 0.055),
    base: tone(day ? 0.38 : 0.52, day ? c : cd),
    tone,
  };
}
