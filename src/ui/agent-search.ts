import type { TrajectoryInfo } from "./api.ts";
import { session } from "./identity.ts";

// A fork inherits a transcript, not its parent's relationship with this viewer.
// Never use activity, a pin, or another person's message as evidence of contact.
function category(agent: TrajectoryInfo, sent: number) {
  if (!sent) return 2;
  return agent.started_by || agent.parent_seq !== null || agent.starterRetired ? 1 : 0;
}
const groups = ["Your agents", "Other conversations", "Other agents"] as const;

function matchKind(name: string, query: string, matched: boolean) {
  if (!query || name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  return matched ? 3 : 4;
}

// Prefer whole runs, then tight ordered matches. Positions index the original
// name by code point so rendering a highlight never splits a surrogate pair.
function nameHit(name: string, query: string) {
  if (!query) return;
  const chars = Array.from(name);
  const needle = Array.from(query);
  const start = name.indexOf(query);
  const positions = new Set<number>();
  let at = start < 0 ? 0 : Array.from(name.slice(0, start)).length;
  for (const c of needle) {
    at = chars.indexOf(c, at);
    if (at < 0) return;
    positions.add(at++);
  }
  const gap = at - positions.values().next().value! - positions.size;
  return { positions, score: -gap * 4 - at };
}

export function searchAgents(agents: readonly TrajectoryInfo[], text: string, root?: string) {
  const viewer = session()?.person.id ?? "solo";
  const query = text.trim().toLowerCase();
  const candidates = agents.filter((agent) => {
    if (agent.sideThread) return false;
    if (agent.lastSent?.[viewer]) return true;
    const name = agent.name.toLowerCase();
    return name === query || (query.length >= 4 && name.startsWith(query));
  });
  return rankedAgents(candidates, query, viewer, root);
}

// Nucleus is a map of the visible roster, not a recipient suggestion list.
// A task search must include teammates even before the viewer writes to them.
export function searchRoster(agents: readonly TrajectoryInfo[], text: string) {
  return rankedAgents(
    agents.filter((a) => !a.sideThread),
    text.trim().toLowerCase(),
    session()?.person.id ?? "solo",
  );
}

function rankedAgents(candidates: readonly TrajectoryInfo[], query: string, viewer: string, root?: string) {
  return candidates
    .flatMap((agent) => {
      const name = agent.name.toLowerCase();
      const hit = nameHit(name, query);
      if (query && !hit && !purposeMatches(agent, query)) return [];
      const sent = agent.lastSent?.[viewer] ?? 0;
      const tier = category(agent, sent);
      return [
        {
          agent,
          sent,
          tier,
          group: groups[tier],
          positions: hit?.positions ?? new Set<number>(),
          score: hit?.score ?? 0,
          kind: matchKind(name, query, !!hit),
          local: Number(root === agent.cwd),
        },
      ];
    })
    .sort(
      (a, b) =>
        a.kind - b.kind ||
        a.tier - b.tier ||
        b.score - a.score ||
        b.local - a.local ||
        b.sent - a.sent ||
        a.agent.name.localeCompare(b.agent.name),
    );
}

function purposeMatches(agent: TrajectoryInfo, query: string) {
  return agent.purpose?.toLowerCase().includes(query);
}
