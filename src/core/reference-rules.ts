import { RE2JS } from "re2js";
import { z } from "zod";

const field = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\p{Cc}\p{Cf}]*$/u, "Use a single line of visible text.")
    .trim();
const definition = z.strictObject({
  name: field(64).min(1),
  example: field(128).min(1),
  pattern: field(256).min(1),
  url: field(512).min(1),
  description: field(512),
});
export type ReferenceRule = z.infer<typeof definition>;

// Don't turn ordinary words, paths, schemes or parts of longer keys into links.
const token = /(?=[A-Za-z]{1,127}[\d_-])[A-Za-z][\w-]{1,127}/;
export const shorthandToken = new RegExp(`^${token.source}$`);
export const customReferencePattern = new RegExp(
  String.raw`(?<=^|[\s('"“‘[{])${token.source}(?=[.,;:!?]*(?:$|[\s)'"”’\]}]))`,
  "g",
);

// Only the inside of a named capture is variable. Everything else is a
// literal so a URL can reproduce its shorthand without a second template.
function shorthand(pattern: string) {
  const prefix = /^[A-Za-z][\w-]*/.exec(pattern)?.[0];
  if (!prefix) throw new Error("Start the pattern with a literal prefix, like INC-.");
  const groups = Array.from(pattern.matchAll(/\(\?<([A-Za-z]\w*)>[^()]+\)([\w-]*)/g));
  if (!groups.length || groups.length > 4 || prefix + groups.map((g) => g[0]).join("") !== pattern)
    throw new Error(
      "Use 1–4 named captures like (?<number>[0-9]+), without nested groups. Use letters, digits, _ or - outside captures.",
    );
  const re = RE2JS.compile(pattern);
  if (re.programSize() > 512 || re.groupCount() !== groups.length) throw new Error("Simplify the capture patterns.");
  return { prefix, re, groups };
}

function address(url: string, names: string[]) {
  const host = /^https:\/\/([a-z0-9.-]+)\//.exec(url)?.[1];
  if (
    !host ||
    URL.parse(url)?.hostname !== host ||
    !host.includes(".") ||
    host.split(".").some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  )
    throw new Error("Use a fixed HTTPS domain, like https://incidents.example.com/…");
  const parts = url.split("/");
  const indexes = names.map((name) => parts.indexOf(`{${name}}`));
  if (
    indexes.includes(-1) ||
    parts.slice(3).some((part, i) => !indexes.includes(i + 3) && (!/^[\w.~-]+$/.test(part) || /^\.{1,2}$/.test(part)))
  )
    throw new Error(
      "Use each capture exactly once as a whole path segment, like /incidents/{number}. Omit queries and fragments.",
    );
  return { parts, indexes };
}

function compile(rule: ReferenceRule) {
  const { prefix, re, groups } = shorthand(rule.pattern);
  const { parts, indexes } = address(
    rule.url,
    groups.map((g) => g[1]!),
  );
  function forward(label: string) {
    if (!label.startsWith(prefix) || !shorthandToken.test(label)) return null;
    const match = re.matcher(label);
    if (!match.matches()) return null;
    const path = parts.slice();
    for (const [i, index] of indexes.entries()) {
      const value = match.group(i + 1);
      if (!value) return null;
      // A nonempty slice of the token is already a URL-safe segment.
      path[index] = value;
    }
    const id = path.join("/");
    return { kind: "custom" as const, name: rule.name, label, id, url: id };
  }
  function reverse(url: string) {
    const path = url.split("/");
    if (path.length !== parts.length || path.some((part, i) => part !== parts[i] && !indexes.includes(i))) return null;
    const label = prefix + groups.map((group, i) => path[indexes[i]!]! + group[2]).join("");
    const object = forward(label);
    return object?.id === url ? object : null;
  }
  if (!shorthandToken.test(rule.example))
    throw new Error("Use a key starting with a letter and containing at least one digit, - or _.");
  if (!forward(rule.example))
    throw new Error(`“${rule.example}” must match the entire pattern, with no empty captures.`);
  return { forward, reverse };
}

type Compiled = ReturnType<typeof compile>;
// Settings snapshots are immutable; never retain rules after a revision is gone.
const cache = new WeakMap<readonly ReferenceRule[], Compiled[]>();
function compiled(rules: readonly ReferenceRule[]) {
  let result = cache.get(rules);
  if (!result) {
    result = rules.map(compile);
    cache.set(rules, result);
  }
  return result;
}

export function parseRules(input: unknown) {
  if (!Array.isArray(input) || input.length > 64) throw new Error("Provide up to 64 reference definitions.");
  const names = new Set<string>();
  const rules = input.map((item, i) => {
    const result = definition.safeParse(item);
    if (!result.success) {
      const issue = result.error.issues[0]!;
      throw new Error(`Reference ${i + 1} ${issue.path.join(".")}: ${issue.message}`);
    }
    const name = result.data.name.toLowerCase();
    if (names.has(name)) throw new Error(`“${result.data.name}” is already in use. Choose a distinct name.`);
    names.add(name);
    return result.data;
  });
  compiled(rules);
  return rules;
}

// Require uniqueness on BOTH sides. Even a shorthand recognized by just
// one definition is unsafe if its URL could denote another object.
export function customReference(value: string, rules: readonly ReferenceRule[]) {
  const url = value.startsWith("https://");
  if (url ? value.length > 640 : !shorthandToken.test(value)) return null;
  const all = compiled(rules);
  let found = null;
  for (const rule of all) {
    const object = url ? rule.reverse(value) : rule.forward(value);
    if (!object) continue;
    if (found || all.some((other) => other !== rule && (url ? other.forward(object.label) : other.reverse(object.id))))
      return "ambiguous" as const;
    found = object;
  }
  return found;
}
