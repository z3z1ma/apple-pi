import { dirname, join, relative, sep } from "node:path";
import type {
  AttributionCandidate,
  AttributionEvidence,
  AttributionRecommendation,
} from "./core/workspace-attribution.ts";

// Rank context to ask, not proof of authorship. An exact citation is weaker than a possible edit;
// a name string, even from Git blame, is not authenticated workspace identity.
const evidenceOrder: Record<AttributionEvidence["kind"], number> = {
  "revision-link": 3,
  "write-command": 1,
  "path-link": 4,
  "path-command": 5,
  "git-name": 6,
};
function strength(item: AttributionEvidence) {
  if (item.assertsAuthorship) return item.kind === "revision-link" ? 0 : 2;
  return evidenceOrder[item.kind];
}
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const newestFirst = (a: string | undefined, b: string | undefined) => compareText(b ?? "", a ?? "");
export function compareEvidence(a: AttributionEvidence, b: AttributionEvidence) {
  return strength(a) - strength(b) || newestFirst(a.recordedAt, b.recordedAt) || compareText(a.ref, b.ref);
}
const best = (c: AttributionCandidate) => c.evidence[0]!;
const diversity = (c: AttributionCandidate) => new Set(c.evidence.map((e) => e.kind)).size;
export function compareCandidates(a: AttributionCandidate, b: AttributionCandidate) {
  return (
    strength(best(a)) - strength(best(b)) ||
    diversity(b) - diversity(a) ||
    newestFirst(best(a).recordedAt, best(b).recordedAt) ||
    Number(a.retired) - Number(b.retired) ||
    compareText(a.agentId, b.agentId)
  );
}
export function recommendCandidate(candidates: AttributionCandidate[]): AttributionRecommendation | null {
  const top = candidates[0];
  if (!top) return null;
  const evidence = best(top);
  const ambiguous = candidates.slice(1).some((other) => strength(best(other)) === strength(evidence));
  const tie = ambiguous
    ? " Several agents share the strongest evidence tier; supporting evidence, recorded recency, and a stable tie-break choose one."
    : "";
  return {
    agentId: top.agentId,
    agentName: top.agentName,
    kind: "evidence",
    reason: `${evidence.reason} Suggested context to ask, not a verified author.${tie}`,
    ambiguous,
  };
}

type FallbackAgent = { id: string; name: string; cwd: string; recent: string; directoryMention: boolean };
function within(directory: string, path: string) {
  const sub = relative(directory, path);
  return !sub || (!sub.startsWith(`..${sep}`) && sub !== "..");
}
// Only workspace-local non-retired agents with meaningful committed activity qualify. A same-folder
// command mention may help find useful context when the precise file received no recorded evidence.
function proximity(agent: FallbackAgent, root: string, file: string) {
  const directory = dirname(join(root, file));
  if (agent.cwd === root) return 1;
  return within(agent.cwd, directory) ? agent.cwd.length + 1 : 0;
}
function compareFallback(a: FallbackAgent, b: FallbackAgent, root: string, file: string) {
  return (
    Number(b.directoryMention) - Number(a.directoryMention) ||
    proximity(b, root, file) - proximity(a, root, file) ||
    newestFirst(a.recent, b.recent) ||
    compareText(a.id, b.id)
  );
}
export function recommendFallback(
  agents: FallbackAgent[],
  root: string,
  file: string,
): AttributionRecommendation | null {
  const eligible = agents.filter((a) => within(root, a.cwd)).sort((a, b) => compareFallback(a, b, root, file));
  const top = eligible[0];
  if (!top) return null;
  const ambiguous = eligible
    .slice(1)
    .some(
      (a) => a.directoryMention === top.directoryMention && proximity(a, root, file) === proximity(top, root, file),
    );
  const context = top.directoryMention
    ? "a recorded mention of the file's directory"
    : "recent committed workspace activity";
  return {
    agentId: top.id,
    agentName: top.name,
    kind: "fallback",
    ambiguous,
    reason: `No file authorship evidence matched. Suggested ${top.name} for ${context}${ambiguous ? ", with related context and recency breaking ties" : ""}; this is a contextual fallback, not an author match.`,
  };
}
