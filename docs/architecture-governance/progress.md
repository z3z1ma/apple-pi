# Architecture governance progress

Baseline: `c69caab7`; initial read-only governance inventory. This directory records observations and decisions, not authorization to change product code.

- Completed: initial subsystem/dependency and ownership inventory, conceptual duplication and technology inventory, observed deviations, existing/proposed ADRs, prioritized optimization candidates.
- In progress: independent validation of findings, source-quality baseline and documentation review.
- Pending human decisions: schema upgrade compatibility, browser DTO boundary, common pure validation extraction, optimization authorization and scope.
- Verification limits: inventory names existing test seams; it does not assert fresh test results. Concurrent working-tree changes must be attributed separately from the baseline.

Update this page with reviewed findings, decisions, evidence paths, and completed backlog items. Keep historical design documents intact; link current contracts to their replacements where they differ.

## Batch 1: task routing and ambient snapshots

- Removed five complexity allowances in `src/tasks.ts` and `src/ambient.ts` without changing thresholds.
- Extracted authoritative recipient routing and task-description filesystem snapshots into `src/message-routing.ts` and `src/task-description.ts`; recipient deduplication is linear and preserves first-wins ordering.
- Bounded ambient reading now separates descriptor lifecycle, consistency checks and decoding.
- Targeted strict TypeScript, type-aware lint, format and complexity checks passed; ten focused nonbrowser task/ambient tests passed.
- Whole-tree gate remains pending while concurrent independent strictness migrations are in progress. The stricter compiler options are enabled in the worktree but will be committed with the converged migration.

## Batch 2: workspace UI selection, navigation and rendering

- Removed complexity debt from attention, cards, activity facts, keys, marks, observations, routing, tasks, sheets, floor, rail and palette.
- Shared creation-order indexes replace repeated roster scans; task preorder/depth and attention membership use linear traversals and sets; transcript parts are memoized across streaming updates; seating ranks computed once per arrival.
- Scoped strict TypeScript, complexity, type-aware lint and formatting passed. Integrated browser verification is pending the other concurrent UI migrations.
