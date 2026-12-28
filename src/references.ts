// The reference grammar: task:<id>, decision:<id>, run:<id>, trajectory:<name>, entry:<trajectory>/<id>, message:<id>, observation:<id>, link:<id>, file:<absolute
// path>, concept:<name>, human, or a URL or provider ID such as jira:PI-7. These may end with @<revision> and #<fragment>.
// Shared state uses state:<scope>/<encoded-key>[@revision], with no fragments.

import { parseStateRef, scopePattern } from "./core/state-ref.ts";
import { customReferencePattern, type ReferenceRule } from "./core/reference-rules.ts";
import { developerPattern } from "./core/developer-work.ts";
import { workObject } from "./core/work-object.ts";
import { isHumanName } from "./core/trajectory-name.ts";

// What one end of a link parses to. key is what follows "<kind>:" without revision and fragment, except that an entry's
// key is the entry id; agent is the trajectory a trajectory or entry reference names.

export interface Reference {
  ref: string;
  kind: string;
  key: string;
  agent: string | null;
  revision: string | null;
  fragment: string | null;
}

// Store shorthand as its explicit address. Keep written URLs, including the
// exact cited subtarget or query, and local and unknown references intact.
export function expandReference(value: string, rules?: readonly ReferenceRule[]) {
  if (/^(?:https?|git):/i.test(value.trimStart())) return value;
  return workObject(value, rules)?.url ?? value;
}

// Some evidence fields accept free text too. Only expand known shorthand;
// unlike routed citations these inputs do not resolve peer addresses.
export function expandReferences(refs: string[], rules?: readonly ReferenceRule[]) {
  return refs.map((ref) => expandReference(ref, rules));
}

// Resolve only the origin. Paths (including @scope), revision bytes, and
// fragments aren't addresses, and must survive routing unchanged.
export function canonicalReference(
  value: string,
  address: (value: string) => string,
  rules?: readonly ReferenceRule[],
) {
  const match = /^((?:file|entry|run|observation|task|trajectory):)([^@/#\s]+@[^@/#\s]+\/.*)$/i.exec(value.trim());
  return match ? match[1]! + address(match[2]!) : expandReference(value, rules);
}

// Lexical parsing, independent of the runtime's agent lookup and canonical identity.
export function parseReference(written: string): Omit<Reference, "agent"> {
  const ref = written.trim();
  if (isHumanName(ref)) return { ref: "human", kind: "human", key: "human", revision: null, fragment: null };
  const [, scheme, body] = /^([a-z][\w+.-]*):(.+)$/i.exec(ref) ?? [];
  if (!scheme || !body)
    throw new Error(`${ref} is not a reference: <kind>:<id>, such as task:3, file:/abs/path or jira:PI-7, or human.`);
  const kind = scheme.toLowerCase();
  if (kind === "state" && !parseStateRef(ref))
    throw new Error(`Expected state:scope/encoded-key[@revision], got ${ref}.`);
  const [rest, fragment = null] = splitAt(body, body.indexOf("#"));
  const [key, revision] = revisionOf(rest);
  return { ref, kind, key, revision, fragment };
}

// A reference as stored: human in lower case, and an agent's name as the agent holds it now.
export function reference(
  written: string,
  agentNamed: (name: string, entry?: string) => { id: string; name: string },
): Reference {
  const parsed = parseReference(written);
  const { kind, key, revision, fragment } = parsed;
  // A qualified reference belongs to another namespace even when its name
  // happens to exist locally. Never alias it to a local trajectory/entry.
  if (kind === "entry" ? key.split("/").length > 2 : kind !== "trajectory" || key.includes("/"))
    return { ...parsed, agent: null };
  return agentReference(kind, key, revision, fragment, agentNamed);
}

function revisionOf(rest: string): [string, string | null] {
  // An @ followed by a path, as in node_modules/@scope/name, or in a URL, does not start a revision.
  const at = rest.startsWith("//") ? -1 : rest.lastIndexOf("@");
  const [key, revision = null] = at > 0 && !rest.includes("/", at) ? splitAt(rest, at) : [rest];
  return [key, revision];
}

function agentReference(
  kind: string,
  key: string,
  revision: string | null,
  fragment: string | null,
  agentNamed: (name: string, entry?: string) => { id: string; name: string },
): Reference {
  const [name, entry] = agentReferenceKey(key);
  const agent = agentNamed(name, kind === "entry" ? entry : undefined);
  const stored = formatAgentReference(kind, name === agent.id ? agent.id : agent.name, entry, revision, fragment);
  return { ref: stored, kind, key: entry ?? agent.name, agent: agent.id, revision, fragment };
}

// Both runtimes resolve the name independently and then serialize the same reference syntax.
export const agentReferenceKey = (key: string) => splitAt(key, key.indexOf("/"));
export function formatAgentReference(
  kind: string,
  name: string,
  entry: string | undefined,
  revision: string | null,
  fragment: string | null,
) {
  return `${kind}:${name}${entry === undefined ? "" : `/${entry}`}${revision === null ? "" : `@${revision}`}${fragment === null ? "" : `#${fragment}`}`;
}

const splitAt = (text: string, i: number): [string, string?] =>
  i < 0 ? [text] : [text.slice(0, i), text.slice(i + 1)];

// The exact references written in a text, each once, in order: the host's kinds and URLs. A reference ends at whitespace,
// a quote or bracket, and does not take the punctuation that ends a sentence.
// Match complete candidates; parseStateRef checks canonical escaping and bounds.
export const stateToken = String.raw`(?<![\w/])state:${scopePattern}/[\w%./-]+(?:@[1-9]\d*)?(?<!\.)(?=\.*(?:$|[\s\x60'"<>()[\]{},;:!?]))`;
const otherRefs =
  /(?<![\w/])(?<!state:)(?:(?:task|decision|elicitation|consultation|run|message|observation|link):(?:[^/\s`'"<>()[\]]+\/)?\d+(?:[@#][^\s`"'<>()[\]]+)?|(?:trajectory|entry|concept|git):[^\s`"'<>()[\]]+|file:[^/\s`"'<>()[\]]*\/[^\s`"'<>()[\]]+|[a-z][\w+.-]*:\/\/[^\s`"'<>()[\]]+)/gi;
const written = new RegExp(`${stateToken}|${otherRefs.source}|(${developerPattern.source})`, "gi");
const withShorthand = new RegExp(`${written.source}|${customReferencePattern.source}`, "gi");
export function referencesIn(text: string, rules?: readonly ReferenceRule[]) {
  const found = new Set<string>();
  for (const match of text.matchAll(rules?.length ? withShorthand : written)) {
    const ref = match[0].replace(/[.,;:!?]+$/, "");
    if (match[1] || !ref.includes(":") || /^git:(?!\/\/)/i.test(ref)) {
      if (!workObject(ref, rules)) continue;
    } else if (/^state:/i.test(ref) && !parseStateRef(ref)) continue;
    found.add(ref);
  }
  return [...found];
}

// The exact references attached to a message, one per line after its words. The entry send form
// omits the leading blank line when sending only a reference; ordinary delivery preserves the body's spacing.
export function withReferences(words: string, refs: readonly string[], omitEmptyBody = false) {
  if (!refs.length) return words;
  const prefix = omitEmptyBody && !words ? "" : `${words}\n\n`;
  return `${prefix}References:\n${refs.map((ref) => `- ${ref}`).join("\n")}`;
}

// A sent message ends with the exact references the human attached, one per line under "References:".
export function splitRefs(text: string) {
  const block = /(?:^|\n\n)References:\n((?:- \S+(?:\n|$))+)$/.exec(text);
  if (!block?.[1]) return { words: text, refs: [] as string[] };
  return {
    words: text.slice(0, block.index).trimEnd(),
    refs: block[1]
      .trim()
      .split("\n")
      .map((line) => line.slice(2)),
  };
}
