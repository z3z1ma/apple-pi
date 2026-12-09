---
description: Convert agent guidance into executable constraints and empirically test which remaining text earns its context cost.
---
Audit the repository's agent-facing prose, then run controlled ablations of the guidance that remains. The goal is reliable behavior with the smallest effective instruction surface, not merely fewer Markdown files. Preserve externally required contracts, human-owned policy and documentation with a genuine human audience.

## Inventory and enforcement

Inventory root and nested instructions, skills, prompts, editor rules, architecture/specification documents and other agent-facing material. Record paths, revisions, byte sizes, intended audience, activation conditions and actual inclusion in model requests where measurable. Classify claims individually:

- Restatement of authoritative code, types or cheaply discoverable facts: remove redundant agent guidance or replace it with a precise navigation pointer.
- Mechanically enforceable requirement: implement a targeted type constraint, lint/AST rule, typed API, behavioral test or CI check before removing prose. Demonstrate that the check rejects a representative violation and accepts legitimate behavior.
- Irreducible judgment, rationale or product intent: retain as a candidate only; make it concise and explicitly distinguish it from executable requirements.

Work in isolated Git worktrees. Record changes and verification. Do not edit human-owned instructions such as AGENTS.md or remove explicit policy without approval. Keep authoritative specs and human documentation when they serve a purpose beyond agent steering; reduce their automatic inclusion rather than destroying useful knowledge.

## Pre-register a controlled experiment

After mechanical enforcement is in place, freeze a common code baseline and select one or two representative real tasks with known acceptance outcomes, an objective scoring rubric and independent probe or stress tests. Include a task where guidance might plausibly matter. Before running, record the tasks, rubric, model and effort, resource limits, sampling and exclusion rules, blinding procedure, and a decision rule (for example, on a ten-point scale, prefer the smaller instruction set unless the larger improves median task score by at least two points). Define how failures, ties, inconclusive results and non-negotiable correctness constraints will be handled.

Create three clean experimental conditions with identical executable code, tests, tooling and task input, differing only in the agent guidance being studied:

- A: full candidate instructions and skills.
- B: concise domain-specific guidance only.
- C: minimal root instructions, no extra steering documents or skills.

Hold mandatory safety, authorization and runtime instructions constant. Define how guidance is exposed or withheld, including automatically loaded text and deliberate skill lookup; do not conflate installation with invocation. Use fresh independent trajectories and isolated worktrees for at least three replicates per task per condition, with the same model, effort and budget. Randomize or interleave the run order; do not let agents see other conditions, previous outputs, solution commits or hidden grading tests. Do not reuse a trajectory's reasoning or working stack. If isolation, budget or task equivalence cannot be achieved, record the limitation rather than treating the comparison as controlled.

## Blind grading and decision

Audit the actual dispatched context and transcripts for contamination: record what was automatically included, what was opened or invoked later, and what was never read. Distinguish unavailable evidence from confirmed absence. Record token usage, wall time, cost, completion and test results separately from quality scores.

Provide anonymized diffs and built artifacts under randomized identifiers to a separate judge with the pre-registered rubric; strip condition labels, branch names, SHAs and incidental notes. Run the same automated probes against each output. Keep the identity mapping separate until scoring is complete. Record raw scores, medians, spread, hard failures and uncertainty; a small sample is directional evidence, not proof of universal model behavior.

Apply the pre-registered prune rule. Report which text was opened, whether it improved outcomes enough to justify its cost, and where it hurt or had no demonstrated effect. Do not claim a particular document is useless solely because a large combined condition lost or because nobody opened it in this experiment; isolate consequential individual claims with follow-up ablations when necessary. Remove redundant or empirically unsupported guidance within authorized scope, preserve mandatory rules, and propose approval for human-owned changes. Convert recurring mechanical failures into checks rather than expanding steering prose.

Deliver the inventory, experiment manifest, anonymized scorecard, evidence references, proposed or applied pruning diff, and verification results. Clearly label unresolved questions and any claims that need more trials.
