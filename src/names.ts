import { readdirSync, readFileSync } from "node:fs";
import { delimiter } from "node:path";

import { resourceFile } from "./layout.ts";

// The names the host gives first, in order.
export const LISTED = readFileSync(resourceFile("names.txt"), "utf8").split(/\r?\n/).filter(Boolean);

// After the listed names, names built from syllables of a consonant and a vowel with an optional final consonant: all of
// two syllables, then all of three, and so on. A syllable shares neither its consonant nor its vowel with the one before.
const CONSONANTS = "bdfgklmnprstvz";
const VOWELS = "aeiou";
const FINALS = ["", "n", "l", "r"];
const FIRST = BigInt(CONSONANTS.length * VOWELS.length);
const NEXT = BigInt((CONSONANTS.length - 1) * (VOWELS.length - 1));
const ENDS = BigInt(FINALS.length);

// How many built names have this many syllables.
export const builtCount = (syllables: number) => FIRST * ENDS * NEXT ** BigInt(syllables - 1);

// The digit-th letter of letters other than the one at skip.
const other = (letters: string, digit: number, skip: number) => letters.charAt(digit < skip ? digit : digit + 1);

// The built word at an index below builtCount(syllables): the first syllable is its lowest digit, so neighbouring indexes
// begin differently.
function builtWord(index: bigint, syllables: number) {
  const digit = (base: bigint) => {
    const d = Number(index % base);
    index /= base;
    return d;
  };
  const first = digit(FIRST);
  let [c, v] = [Math.floor(first / VOWELS.length), first % VOWELS.length];
  const end = FINALS[digit(ENDS)]!; // digit(ENDS) is in the range of FINALS.
  let word = CONSONANTS.charAt(c) + VOWELS.charAt(v);
  for (let i = 1; i < syllables; i++) {
    const next = digit(NEXT);
    const [nc, nv] = [Math.floor(next / (VOWELS.length - 1)), next % (VOWELS.length - 1)];
    [c, v] = [CONSONANTS.indexOf(other(CONSONANTS, nc, c)), VOWELS.indexOf(other(VOWELS, nv, v))];
    word += CONSONANTS.charAt(c) + VOWELS.charAt(v);
  }
  return word + end;
}

// Built words that are shell or developer tool names, or vulgar in a major language.
const UNFIT = new Set(
  "bite baka boke dago date deno dune dupa figa file gamoto kaka kaki kako kanake kibana kike kuso make malaka mamada mise mono more nano nazi node paki pede pene pipi pito popo pulumi pupu puta pute puto rake rename salope sudo suka teta time tofu vale vite".split(
    " ",
  ),
);
const listed = new Set(LISTED.map((name) => name.toLowerCase()));
let commands: Set<string> | undefined;
const onPath = (word: string) =>
  (commands ??= new Set(
    (process.env.PATH ?? "").split(delimiter).flatMap((dir) => {
      try {
        return readdirSync(dir).map((name) => name.toLowerCase());
      } catch {
        return [];
      }
    }),
  )).has(word);

// Built names of one length are visited by a fixed stride coprime to their count, from the stride itself rather than
// from index 0, so consecutive names differ early.
function stride(count: bigint) {
  const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
  let step = (count * 618n) / 1000n;
  while (gcd(step, count) !== 1n) step++;
  return step;
}

// The name at a position of the host's name sequence, or null where the built name there is unfit.
export function nameAt(position: number) {
  if (position < LISTED.length) return LISTED[position];
  let rest = BigInt(position - LISTED.length);
  let syllables = 2;
  for (; rest >= builtCount(syllables); syllables++) rest -= builtCount(syllables);
  const count = builtCount(syllables);
  const word = builtWord(((rest + 1n) * stride(count)) % count, syllables);
  if (listed.has(word) || UNFIT.has(word) || onPath(word)) return null;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

const positions = new Map(LISTED.map((name, i) => [name.toLowerCase(), i]));
// A listed name's position, without regard to case; null for any other name.
export const listedPosition = (name: string) => positions.get(name.toLowerCase()) ?? null;
