// Channel mentions are visible addresses, not an invitation to scan arbitrary
// mail for recipients. Match SQLite NOCASE names; pin the resolved IDs on send.
type Agent = { id: string; name: string };
const key = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const tokens =
  /^ {0,3}(`{3,}|~{3,})(.*)$|^(?: {4}|\t| {0,3}>).*|`+|(?<![^\s([{])@([\p{L}\p{N}_.-]+)(?=$|[\s,;:!?\])}])/gmu;

function nextFence(open: string, mark: string, rest: string) {
  if (!open) return mark;
  return mark.startsWith(open) && !rest.trim() ? "" : open;
}

function resolve(byName: Map<string, Agent>, name: string) {
  const raw = key(name);
  return byName.get(raw) ?? byName.get(raw.replace(/\.$/, ""));
}

export function channelMentions(text: string, agents: readonly Agent[]) {
  const mentions: (Agent & { start: number; end: number })[] = [];

  const byName = new Map(agents.map((agent) => [key(agent.name), agent]));
  let fence = "",
    inline = "";
  for (const match of text.matchAll(tokens)) {
    const [token, mark, rest, name] = match;
    if (mark) {
      fence = nextFence(fence, mark, rest!);
      inline = "";
    } else if (fence) continue;
    else if (token.startsWith("`")) inline = inline === token ? "" : inline || token;
    else if (!inline && name) {
      const agent = resolve(byName, name);
      if (agent)
        mentions.push({ id: agent.id, name: agent.name, start: match.index, end: match.index + 1 + agent.name.length });
    }
  }
  return mentions;
}
