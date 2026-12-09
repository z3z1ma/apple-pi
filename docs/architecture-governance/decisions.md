# Architecture decision record

These records distinguish observed existing decisions from proposed changes. Proposed entries require review; none authorize implementation.

## ADR-001 — Preserve independent runtime ownership (existing)

Context: the standalone host and native Pi extension expose related concepts through different owners. Decision: keep SDK-owned native lifecycle/history independent of host SQLite and HTTP; preserve one authoritative standalone host. Evidence: `docs/plugin-capabilities.md`, `extensions/apple-pi.ts`, `src/main.ts`, `src/host.ts`. Consequence: some semantic duplication is legitimate; only share pure behavior with compatible contracts. Reject importing the full host into native Pi merely for reuse.

## ADR-002 — Durable history differs from working context (existing)

Context: edits must not rewrite the historical record or lose later entries. Decision: retain accepted stack revisions and replay tails; editable files are inputs, not canonical history. Evidence: `src/context.ts`, `src/stack.ts`, `extensions/context.ts`, `docs/spec.md`, `docs/plugin-spec.md`. Consequence: test malformed edits, fork boundaries, rollback and recovery before extracting common code. Never unify host and native persistence solely for convenience.

## ADR-003 — Shared operation contracts and explicit authority (existing)

Decision: host operations are defined once using `src/operations.ts` and available to SDK tools and authenticated HTTP callers, with caller attribution; instrument schemas and renderer remain a separate boundary. Human choices/proposals must preserve authority. Consequence: retain operation validation and caller semantics through any schema or routing refactor. Evidence: `test/operations.test.ts`, `test/proposals.test.ts`, `test/view-forms.test.ts`.

## ADR-004 — Derive a stable browser read-model boundary (proposed)

Problem: `ui/api.ts` infers transport DTOs from `Host`, `Store`, and instrument implementation return types. Proposal: identify one existing endpoint/stream contract, introduce explicit shared serializable types and test snapshot/delta equivalence; migrate only that slice first. Alternative: retain inferred types for lockstep deploys if independent evolution is not needed. Pending: decide API compatibility/versioning policy and whether extraction materially improves change isolation.

## ADR-005 — Schema evolution policy (pending)

Problem: historical spec says no migrations, yet `src/store.ts` supports selected prior IDs. Options: supported sequential upgrade chain with fixtures, or explicit bounded supported versions plus export/restore path and clear refusal. Do not assume support for all past builds. Pending: human/product decision on support window, rollback and checkpoint compatibility; verify actual prior DB fixtures before claiming coverage.

## ADR-006 — Share only tested pure semantics (proposed)

Start with a common fixture corpus across host/native context validation; extract only rules that demonstrably agree, leave native session branch and host sequence/revision handling independent. Consider a shared ordered stylesheet entry only if browser/frame cascade tests demonstrate equivalence. Avoid a generic services layer, wholesale Zod/TypeBox replacement or shared task repository without proven need. Pending: compare behavior and maintenance cost before choosing any extraction.
