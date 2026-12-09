---
description: Converge an entire codebase toward a coherent, enforceable architecture through independently verified refactoring batches.
---
Systematically reduce architectural entropy across the codebase. Imagine this is the product's first day, but all its actual requirements, business constraints, external contracts and operational needs are already known. What architecture would we choose now? Use that as a direction for incremental convergence, not as permission for a rewrite.

## Target properties

- **Single source of truth:** every business rule, data definition, configuration, state and design standard has a clear authoritative home. Derived state and caches have explicit ownership and consistency rules.
- **Canonical implementation:** one implementation for equivalent semantics and responsibility. Remove obsolete alternatives, duplicate logic, patches and compatibility layers without real callers or contractual obligations. Keep intentional differences and required compatibility.
- **Deep modules:** following John Ousterhout, hide substantial complexity behind small, stable interfaces. Apply the deletion test: would removing an abstraction eliminate complexity or merely spread it into callers?
- **Cohesion and coupling:** clear responsibility, ownership and dependency direction. Eliminate unjustified cycles, implicit coupling, cross-layer access and unnecessary shared mutable state.
- **Locality of change:** a change to a business concept should affect as few logically unrelated places as possible. Make independent development by agents practical through clear contracts and ownership.
- **Deletion over accumulation:** migrate real callers and retire replaced implementations when safe. Prefer eliminating complexity over layering another abstraction on top.
- **Enforceable architecture:** encode established critical rules in types, lint, AST/dependency checks, behavioral contracts and CI wherever practical. Reserve prose for judgment that cannot be checked mechanically.

## Establish the map

Before editing, inspect the real product behavior, architecture, historical decisions, dependencies, technology stack, tests, deployment and compatibility constraints. Use scoped independent agents for large areas. Maintain a durable architecture and dependency map, state ownership map, inventory of competing implementations and technical approaches, and prioritized pool of evidenced deviations. Keep references to authoritative artifacts rather than duplicating them.

Cover UI/design systems, domain logic, APIs/contracts, state and data flow, persistence/caching, configuration, errors/retries, observability, access control, module boundaries/naming, shared infrastructure, tests and build tooling. Record justified exceptions and unknowns. Rank opportunities by complexity removed, risk, impact on callers and cost of migration; avoid cosmetic uniformity.

## Execute closed-loop batches

Use an isolated Git worktree based on an identified revision, preserving existing work. Maintain a progress file and decision records there, or in the owning task directory. Use separate worktrees or nonoverlapping ownership for concurrent edits; coordinate contracts and integration explicitly.

For each high-value opportunity:

1. Trace actual callers, dependencies, state transitions and contracts. Compare credible alternatives, including deletion or leaving the current design alone. Choose the lowest overall complexity that preserves essential behavior.
2. Establish a behavioral baseline and appropriate regression checks before changing the implementation. Record existing failures rather than attributing them to the refactor.
3. Make a complete, bounded migration. Move callers to the canonical implementation, verify remaining references and delete what has been replaced. For wide changes, use an explicit expand–migrate–contract sequence with a tracked retirement condition; preserve required compatibility throughout.
4. Obtain an independent review of the diff and behavioral evidence. Run focused checks, then the relevant broader verification. Add or strengthen machine-enforceable anti-regression constraints for the settled architectural rule.
5. Record the result, evidence, remaining exceptions and follow-up dependencies. Commit each independently verified batch in the worktree. Rescan the affected architecture and update the pool before selecting the next batch.

Do not leave a new abstraction or standard implementation with its original callers unmigrated and call that convergence. Do not rearrange directories without a concrete benefit, optimize line count at the expense of clarity, or merge different semantics to achieve uniformity.

## Completion and authority

Continue without asking for approval each round for safe, in-scope, behavior-preserving changes. Record product choices, major architectural decisions, breaking migrations and other changes requiring authorization as pending confirmation; continue unrelated safe work. Do not merge or publish the worktree without authorization.

Stop when high-value opportunities have converged, the runtime budget is reached, or no further changes can be made safely. Report the actual architecture against the target properties: authoritative concepts, module contracts, duplicate semantics, dependency exceptions, decoupling, locality, parallel development boundaries and automated guardrails. Supply commits and verification evidence, explicitly identify unverified or deferred items, and account for functionality, data compatibility and external contracts. Do not claim convergence merely because a batch of edits passed its local tests.
