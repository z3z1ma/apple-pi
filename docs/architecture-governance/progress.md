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

## Batch 3: persistence, runtime and native extension contracts

- Extracted score projection into a cohesive module, indexed delivery and lane lookups, removed repeated per-audience preparation and repeated scans. No schema or derived SQL changes.
- Runtime command orchestration and formal verification now separate argument construction, execution, interpretation and cleanup. Native peer admission uses canonical FIFO claiming, shared model/auth acquisition, and safe usage/record projections.
- Scoped strict and complexity diagnostics are zero. Store-focused tests pass apart from two identity cases requiring the not-yet-built application assets; native extension targeted suites pass. Command scaling remains near constant across 100,000 records (2.29 ms vs 2.49 ms in one run, 2.70 vs 2.90 ms in another).

## Batch 4: instrument lifecycle and workspace composition

- Canonical source subscriptions and schema-derived source variants replace duplicated resolution paths. Markdown section boundaries are computed in linear time across six heading levels rather than repeated suffix searches; CSV transitions and source validation have distinct responsibilities.
- Workspace composer separates audience resolution, mention rows, action/send and keyboard behavior while retaining one interaction state owner. Evidence and terminal rendering separate selection, loading, stream lifecycle and presentation; terminal record requests coalesce and screen reads occur at most once per frame.
- Scoped strict, lint and complexity checks pass. All 17 instrument validation tests and two backend instrument cases passed; browser verification pending integrated build.

## Convergence checkpoint

- All 234 original complexity baseline entries eliminated; independent whole-tree report is `{}` at the unchanged limits (complexity 10, depth 3).
- `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` enabled across source, tests, extensions and examples: zero compiler diagnostics versus 1,994 at migration start.
- Remaining batches separated host startup/lineage, service lifecycle and HTTP primitives; chart model/axis/layout, record state and rendering, and activity provider/collection rules. Replaced implementations migrated rather than retained in parallel. Long-workspace test simulation now separates event selection, audience/payload/replies, steps, history and execution while retaining ordering and seeded randomness.
- Focused integration verification: host 23/23; tasks/ambient 12/12; server/identity/proposals 16/16; chart/review 5/5 including 50k rows; consolidated views 48/48; instrument/source suite 50/50; record 2/2. Native and backend suites also passed in their scoped runs. Full integrated regression suite in progress.
- Canonical palette key constraint now inspects executable AST properties, not type declarations. Existing Knip static-cycle and duplication gates remain enforced.
- Main checkout untouched; all batches committed on isolated `architecture/quality-convergence` branch. Open ADRs remain pending product/contract decisions, not grounds for speculative migration.

## Independent review and release verification

- Independent runtime and UI reviews completed. Preserved legacy nullable native record projections and first-match score lookup semantics; added regression coverage for both.
- Integrated runs reached 352/354, then 352/355, then 353/355 passing cases. The last run had one optional real-provider skip and a monitor readiness failure; the monitor test now waits for the actual partial stdout before stopping, and its targeted rerun passes. Earlier draft, palette and PTY failures were corrected with explicit readiness checks preserving original behavior and assertions.
- Final source gate passes with zero debt, strict type errors, dead code, duplicate clones or runtime import cycles. Rust clippy/format and all eight native tests pass; ShellCheck passes. Existing low-severity dependency advisories remain documented in the quality policy.
- Scale observations include 50,000 chart rows rendered in 317 ms with 50 SVG nodes; 69/82 microseconds per entry at 4,000/40,000 entries; approximately 1 MB resident memory growth during fifty bulk retirements. These are measured on the development machine, not universal performance guarantees.
- Product-dependent ADRs remain pending. No breaking migrations were performed. The user requested integration into main after these checks.

## Task 18: canonical contracts and ownership

- Executive choices: preserve existing known-schema additive upgrade support; no breaking migration, no inferred compatibility for unknown schemas. Host/browser assets deploy lockstep, with unchanged serializable payload and delta contract rather than an independently versioned public API. See ADR-004 and ADR-005.
- AG-01: migration reviewer reports 19/19 scoped cases (including 7/7 SQLite runtime) passing, including historical DDL fixtures, independent derived rebuild, reopen, copied checkpoint preservation, refusal and atomic rollback. Current schema hash unchanged. Historical spec annotated.
- AG-02: identity contract reconciled with `src/ui/api.ts`, `src/server.ts`, `src/ui/main.tsx`, `test/identity.test.ts` and `test/browser.test.ts`. Documentation only; no auth behavior changes. Client 401 cleanup lacks a dedicated located regression assertion.
- AG-10: reference syntax duplication verified. Host/native now share lexical parser and formatter; shared trajectory-name syntax and reference-footer formatting also converged. Domain reviewer reports 16 passing tests, types and boundary checks. Intentionally narrower UI selection parser remains separate pending an explicit compatibility corpus.
- AG-11: `src/ui/drafts.ts` now owns the composer draft shape, default, session-storage key, read/save/list codec; composer and palette consume it. Valid draft storage and deletion semantics unchanged. A direct unit test covers exact persisted JSON, legacy partial-record defaults, per-place discovery, unrelated keys and empty deletion. `test/drafts.test.ts` 1/1, `composer`, `chrome`, `places` 17/17 against an isolated fresh build including AG-11; scoped type-aware lint and complexity checks passed.
- AG-12: shared presentation-preference decoder validates established JSON shapes and falls back to caller-owned defaults for malformed/stale records. It does not rewrite on read, and excludes draft/auth storage. `test/preferences.test.ts` includes decoder and browser recovery with a preserved unsent draft; isolated fresh build combined suite 27/27 (`preferences`, `attention`, `chrome`, `reading`, `review`, `drafts`, `composer`). Types, scoped lint and zero-debt complexity passed. No malformed-draft recovery policy adopted.

- AG-03 shared field validation and token estimation: 3 parity, 7 plugin-native, 4 host cases passed. AG-04 explicit lockstep state/stream contract and delta tests, 10/10 combined with state/browser/scale cases. AG-05 remains closed from task 17 (234 allowances eliminated).
- AG-06 shared stylesheet entry: byte-identical app/frame CSS. AG-07 canonical instrument action semantics and renderer coverage: 28/28 validation/parts/forms. AG-08 shared build configuration: exact equality of 254 output files, packaged asset fallback preserved, drawing/charts/pages 10/10. Eager JS closure 2.02 MB raw (557 KB conceptual gzip); no further optimization warranted without measured bottleneck.
- AG-09 runtime architecture gate: 22 fixture cases, 155 files checked; added to `npm run quality`. Startup validates config before opening state and handles bind failure (main 5/5); task metadata pilot retains last observed projection after transient failures (2/2); exact POSIX quoting consolidated (2/2).
- Parent reports full source gate passes after the above batches; integrated fresh verification belongs to the release review.

## Task 18: final resilience and independent verification

- Independent cold review of the canonicalization batches identified failed-startup recovery classification and subscription handoff edge cases. Both fixed with regression tests; no change to identity authorization or persisted schema. Failed bind remains a crash for service restart policy.
- Last-observed extension metadata is retained only for unknown in-memory filesystem observations, not confirmed removal. A service starts only if its current executable revision can be observed. Four new observation tests and existing extension/watch scale tests pass. No persistent observation fallback or periodic rescan introduced.
- Browser subscription reconnect is abort-aware, retains live shared source holds during failed/pending replacement, rejects events for removed registration incarnations, and refreshes directory watches on successful open. Four deterministic subscription tests pass, including the final 401 cleanup/callback evidence. Operations remain one-shot.
- Whole source gate passes with zero complexity debt, strict compiler diagnostics, lint findings, dead code, cycles or clones; import architecture enforced across 156 production/extension/example source files.
- First integrated round: 395/396 pass, one optional real-provider skip, zero failures. Final integrated resilience round: 404/406 pass, one skip, one intermittent scale-navigation timeout. The unmodified scale file subsequently passed 4/4, and the specific case passed repeated standalone and loaded diagnostic runs. No speculative product change or assertion weakening; a separate loaded diagnostic exposed an intermittent composer draft readiness timeout.
- Remaining candidates are deliberately limited to evidence-backed work: independent API versioning, broad UI/reference grammar migration, persistent filesystem observation recovery, and bundle lazy-boundary changes are not justified by current contracts or measured bottlenecks. Malformed drafts need a user-input-preserving recovery design, not the presentation-preference fallback.
