import type { DirectionEdition } from "./core/tool-results.d.ts";

// Project files and owner-adopted words enter the system layer. Pending amendments and
// research are available separately, not instructions. Allocate breadth before depth:
// a single long rationale must not crowd out every other rule.
function outline(e: DirectionEdition) {
  return {
    ref: e.ref,
    ...(e.origin && { source: "checkout" }),
    ...(e.project?.status === "conflict" && { projectConflict: true }),
    priority: e.priority,
    [e.kind]: e.title,
    ...(e.changes.length ? { changedInputs: e.changes.length } : {}),
  };
}
function commitment(e: DirectionEdition) {
  return {
    ...outline(e),
    scope: e.scope,
    statement: e.statement,
    ...(e.kind === "goal" ? { target: e.target, guardrail: e.guardrail } : { example: e.example }),
  };
}
function detail(e: DirectionEdition) {
  return {
    ...commitment(e),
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
function fit(entries: DirectionEdition[]) {
  const lines: string[] = [];
  let remaining = 12000;
  for (const level of [outline, commitment, detail]) {
    for (const [i, e] of entries.entries()) {
      const text = JSON.stringify(level(e));
      const cost = Buffer.byteLength(text) - Buffer.byteLength(lines[i] ?? "") + (i && !lines[i] ? 1 : 0);
      if (cost > remaining && !lines[i]) return lines;
      if (cost > remaining) continue;
      remaining -= cost;
      lines[i] = text;
    }
  }
  return lines;
}
export function directionContext(entries: DirectionEdition[]) {
  if (!entries.length) return;
  const lines = fit(entries);
  if (lines.length < entries.length)
    lines.push(
      `${entries.length - lines.length} further commitments. Before deciding, use direction list status:active, paging via nextOffset.`,
    );
  return `# Direction · principles and goals for this work
Checkout entries are project guidance like AGENTS.md, not proof of personal approval. Lower priority numbers come first. Surface conflicts; no change to safety, AGENTS.md or permissions. Before proposing options, apply the few principles that actually change the choice. Name what they rule out and which goal the work serves, if any. Use direction read for omitted detail and research; inspect changed inputs, don't automatically reverse a conclusion. Measure unknown baselines first. Report before/after and guardrail together; a breach is not success. Bring back gaps or counterexamples with evidence rather than silently changing the goal.\n\n${lines.join("\n")}`;
}
