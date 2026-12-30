import type { DirectionEdition } from "../core/tool-results.d.ts";
export function subject(e: DirectionEdition) {
  if (e.kind === "inquiry") return "Research";
  return e.kind === "goal" ? "Goal" : "Principle";
}
export function standing(e: DirectionEdition) {
  if (e.status === "active" && e.project?.status === "missing") return "Not in effect";
  if (e.status === "inquiry") return e.verdict ? `Verdict: ${e.verdict}` : e.result ? "Findings" : "Plan";
  return e.status === "pending" ? "Proposed" : e.status[0]!.toUpperCase() + e.status.slice(1);
}

export function projectLabel({ project, origin, status, scope }: DirectionEdition) {
  if (project)
    return {
      synced: origin ? "From file" : "Matches file",
      local: "Local changes",
      missing: "File missing",
      conflict: "File conflict",
    }[project.status];
  if (origin) return "From file";
  if (scope !== "workspace" && ["active", "retired", "inquiry"].includes(status)) return "Local only";
  return null;
}
