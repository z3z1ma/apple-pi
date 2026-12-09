---
description: Remove unnecessary complexity while preserving the behavior that matters.
---

Inspect the current design, code or plan and identify the essential problem, constraints and externally visible contracts. Map the complexity that is doing necessary work versus complexity introduced by speculation, duplicate state, indirection, accidental coupling or historical residue.

Look for deletions and narrower interfaces before adding another abstraction. Apply the deletion test: if removing a module makes complexity disappear, it was not earning its keep; if the complexity spreads into its callers, it was providing leverage. Favor deep modules with a small set of caller obligations and an implementation that localizes change. Trace real callers and state transitions; count new concepts as a cost. Compare the simplest credible alternative with the current design against behavior, maintainability and migration risk. Do not mistake fewer lines for less complexity.

Propose a small sequence of changes, each with its preserved invariant, concrete simplification, relevant references and a check that would catch regression. Call out complexity worth keeping. Do not perform a refactor without an explicit instruction to implement.
