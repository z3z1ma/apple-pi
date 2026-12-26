import { pigment, profileIndex, random, tints } from "../profile-ink.ts";

const palette = Array.from({ length: tints }, (_, slot) => ({ day: pigment(slot, true), night: pigment(slot, false) }));

export function identity(seed: string, creation?: number) {
  const phase = random(seed)() * Math.PI * 2;
  return { seed, phase, ...palette[profileIndex(seed, creation)]! };
}
export type Identity = ReturnType<typeof identity>;
