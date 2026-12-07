import { readdirSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";

// The names the host gives first, in order.
export const LISTED = readFileSync(join(import.meta.dirname, "names.txt"), "utf8").split("\n").filter(Boolean);

// After the listed names, names built from consonant-vowel syllables: all of two syllables, then all of three, and so on.
const CONSONANTS = "bdfgklmnprstvz";
const VOWELS = "aeiou";
export const SYLLABLES = [...CONSONANTS].flatMap((consonant) => [...VOWELS].map((vowel) => consonant + vowel));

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

// Built names of one length are visited by a fixed stride coprime to their count, so consecutive names differ early.
function stride(count: bigint) {
  const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
  let step = (count * 618n) / 1000n;
  while (gcd(step, count) !== 1n) step++;
  return step;
}

// The name at a position of the host's name sequence, or null where the built name there is unfit.
export function nameAt(position: number) {
  if (position < LISTED.length) return LISTED[position];
  const base = BigInt(SYLLABLES.length);
  let rest = BigInt(position - LISTED.length);
  let length = 2;
  let count = base ** 2n;
  for (; rest >= count; length++, count *= base) rest -= count;
  let index = (rest * stride(count)) % count;
  let word = "";
  for (let i = 0; i < length; i++, index /= base) word = SYLLABLES[Number(index % base)] + word;
  if (listed.has(word) || UNFIT.has(word) || onPath(word)) return null;
  return word[0].toUpperCase() + word.slice(1);
}
