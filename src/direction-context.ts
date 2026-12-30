import type { DirectionEdition } from "./core/tool-results.d.ts";

// Include the whole commitment. Evidence, history and research are available
// through the exact reference, not injected as instructions.
function commitment(e: DirectionEdition) {
  return {
    ref: e.ref,
    ...(e.origin && { source: "checkout" }),
    ...(e.project?.status === "conflict" && { projectConflict: true }),
    priority: e.priority,
    [e.kind]: e.title,
    ...(e.changes.length ? { changedInputs: e.changes.length } : {}),
    scope: e.scope,
    statement: e.statement,
    ...(e.kind === "goal" ? { target: e.target, guardrail: e.guardrail } : { example: e.example }),
    metric: e.metric,
    baseline: e.baseline,
    milestone: e.milestone,
    method: e.method,
    parent: e.parent,
    reasons: e.reasons.map(({ why, revisit, refs }) => ({
      why,
      revisit,
      ...(e.changes.some(({ input }) => refs?.includes(input)) && { inputChanged: true }),
    })),
  };
}
export function directionContext(entries: DirectionEdition[]) {
  if (!entries.length) return;
  const lines = entries.map((entry) => JSON.stringify(commitment(entry)));
  return `# Direction · principles and goals for this work
Checkout entries are project guidance like AGENTS.md, not proof of personal approval. Lower priority numbers come first. Surface conflicts; no change to safety, AGENTS.md or permissions. Before proposing options, apply the few principles that actually change the choice. Name what they rule out and which goal the work serves, if any. Use direction read for evidence, history and research; inspect changed inputs, don't automatically reverse a conclusion. Measure unknown baselines first. Report before/after and guardrail together; a breach is not success. Bring back gaps or counterexamples with evidence rather than silently changing the goal.\n\n${lines.join("\n")}`;
}
