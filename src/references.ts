// The reference grammar: task:<id>, trajectory:<name>, entry:<trajectory>/<id>, message:<id>, observation:<id>, link:<id>, file:<absolute
// path>, concept:<name>, human, or a URL or provider ID such as jira:PI-7; any of them may end with @<revision> and #<fragment>.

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

// A reference as stored: human in lower case, and an agent's name as the agent holds it now.
export function reference(
  written: string,
  agentNamed: (name: string, entry?: string) => { id: string; name: string },
): Reference {
  const ref = written.trim();
  if (ref.toLowerCase() === "human")
    return { ref: "human", kind: "human", key: "human", agent: null, revision: null, fragment: null };
  const [, scheme, body] = /^([a-z][\w+.-]*):(.+)$/i.exec(ref) ?? [];
  if (!scheme || !body)
    throw new Error(`${ref} is not a reference: <kind>:<id>, such as task:3, file:/abs/path or jira:PI-7, or human.`);
  const kind = scheme.toLowerCase();
  const [rest, fragment = null] = splitAt(body, body.indexOf("#"));
  const [key, revision] = revisionOf(rest);
  if (kind !== "trajectory" && kind !== "entry") return { ref, kind, key, agent: null, revision, fragment };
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
  const [name, entry] = splitAt(key, key.indexOf("/"));
  const agent = agentNamed(name, kind === "entry" ? entry : undefined);
  const stored = `${kind}:${name === agent.id ? agent.id : agent.name}${entry === undefined ? "" : `/${entry}`}${revision === null ? "" : `@${revision}`}${fragment === null ? "" : `#${fragment}`}`;
  return { ref: stored, kind, key: entry ?? agent.name, agent: agent.id, revision, fragment };
}

const splitAt = (text: string, i: number): [string, string?] =>
  i < 0 ? [text] : [text.slice(0, i), text.slice(i + 1)];

// The exact references written in a text, each once, in order: the host's kinds and URLs. A reference ends at whitespace,
// a quote or bracket, and does not take the punctuation that ends a sentence.
const written =
  /(?<![\w/])(?:(?:task|message|observation|link):\d+(?:[@#][^\s`"'<>()[\]]+)?|(?:trajectory|entry|concept):[^\s`"'<>()[\]]+|file:\/[^\s`"'<>()[\]]+|[a-z][\w+.-]*:\/\/[^\s`"'<>()[\]]+)/gi;
export const referencesIn = (text: string) => [
  ...new Set(text.match(written)?.map((ref) => ref.replace(/[.,;:!?]+$/, ""))),
];
