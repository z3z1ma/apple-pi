# Architecture decision record

These records distinguish observed existing decisions from proposed changes. Proposed entries require review; none authorize implementation.

## ADR-001 — Preserve independent runtime ownership (existing)

Context: the standalone host and native Pi extension expose related concepts through different owners. Decision: keep SDK-owned native lifecycle/history independent of host SQLite and HTTP; preserve one authoritative standalone host. Evidence: `docs/plugin-capabilities.md`, `extensions/apple-pi.ts`, `src/main.ts`, `src/host.ts`. Consequence: some semantic duplication is legitimate; only share pure behavior with compatible contracts. Reject importing the full host into native Pi merely for reuse.

## ADR-002 — Durable history differs from working context (existing)

Context: edits must not rewrite the historical record or lose later entries. Decision: retain accepted stack revisions and replay tails; editable files are inputs, not canonical history. Evidence: `src/context.ts`, `src/stack.ts`, `extensions/context.ts`, `docs/spec.md`, `docs/plugin-spec.md`. Consequence: test malformed edits, fork boundaries, rollback and recovery before extracting common code. Never unify host and native persistence solely for convenience.

## ADR-003 — Shared operation contracts and explicit authority (existing)

Decision: host operations are defined once using `src/operations.ts` and available to SDK tools and authenticated HTTP callers, with caller attribution; instrument schemas and renderer remain a separate boundary. Human choices/proposals must preserve authority. Consequence: retain operation validation and caller semantics through any schema or routing refactor. Evidence: `test/operations.test.ts`, `test/proposals.test.ts`, `test/view-forms.test.ts`.

## ADR-004 — Lockstep browser wire contract (executive choice)

The host and bundled browser assets are one release unit. Keep inferred host/store types where useful; no independent public API/version-negotiation scheme is required. Preserve serializable payloads and whole-state/delta reconstruction across internal refactors. Evidence: `package.json` build, `src/server.ts`, `src/ui/api.ts`, `src/changes.ts`, `test/long-run.test.ts`. An explicit DTO may be justified by a concrete boundary problem, not by hypothetical independent deployment. AG-04 implemented a focused explicit `src/browser-contract.ts` state/stream boundary with contract tests; no wider migration program.

## ADR-005 — Bounded schema evolution (executive choice)

Do not introduce a breaking migration. Preserve existing additive upgrades for the three explicitly known legacy IDs, plus the current schema and initialization of empty databases. Refuse unknown schemas. Restore opens a copied checkpoint database through the same `openDatabase` gate (`src/store.ts:restoreDatabase`); this does not promise arbitrary cross-version or reverse compatibility. Evidence: `test/sqlite-runtime.test.ts` and `test/fixtures/schema/` cover historical DDL, atomic upgrade, refusal, reopen and copied checkpoint recovery; `test/state.test.ts` covers refusal. Compatibility beyond the known IDs still needs explicit evidence. No rollback/downgrade guarantee or new support window is implied.

## ADR-006 — Share only tested pure semantics (implemented principle)

`src/stack-validation.ts` extracts common field checks and token estimation, with a parity corpus; native branch and host sequence/revision handling remain independent. `ui/component-styles.ts` extracts a common ordered stylesheet entry with byte-identical compiled CSS. Avoid a generic services layer, wholesale Zod/TypeBox replacement or shared task repository without proven need. Future extractions require equivalent behavior and measurable maintenance value.

## ADR-007 — One syntax contract, separate reference resolution (partially implemented)

`reference` and `nativeReference` now share pure lexical grammar and formatting while identity resolution differs deliberately. Browser evidence and chip parsing retain a narrower file grammar pending compatibility evidence. Establish shared fixtures for paths containing `@`, scheme URLs, revision/fragment parsing, canonicalization and UI line/view fragments. Share only lossless pure syntax after parity; keep host trajectory IDs, native session IDs, target lookup and browser presentation separate. No automatic rewrite of recorded references. AG-10.

## ADR-008 — Browser-local draft contract (implemented in task 18)

Composer is the write owner of unsent per-place drafts; palette is a read projection. Both consume one draft definition and storage API (`src/ui/drafts.ts`). Preserve existing key format, lifecycle and restore behavior; no server persistence or global UI state migration. Treat malformed preferences and malformed drafts differently: `ui/preferences.ts` validates JSON shapes and returns caller-owned defaults for invalid presentation preferences, without rewriting storage on read. Subsequent preference writes follow normal behavior. No draft or authentication decoder change; malformed draft recovery must preserve user input. AG-11 and AG-12.

## ADR-009 — Validate configuration before opening a host; preserve observed metadata (implemented)

Startup has an explicit configuration reader (`src/startup-config.ts`); validate port and configured public origin before opening/restoring durable state. Binding failures reject startup and release the host rather than leaving it running. This does not change identity or public-origin authority. Task metadata snapshots distinguish absent files from transient I/O failures: absence clears, transient failure retains last observed revision, timestamp, line count and metadata, reporting the problem separately. Evidence: `test/main.test.ts`, task metadata pilot. Canonical exact POSIX argument quoting is shared as a pure helper, not a new command execution layer.

## ADR-010 — Enforce dependency and build ownership (implemented)

Runtime import policy is checked by `scripts/check-architecture.mjs` in the quality gate. Browser, pure contracts, SDK contracts, native extension, host, engine and separately deployable recipes retain distinct responsibilities; explicit contract type imports differ from runtime imports. Build options and emitted asset names are owned by `scripts/build-ui.mjs`; preserve application/frame isolation and lazy drawing assets. The measured output was byte-identical. No further asset optimization without actual load or runtime bottleneck evidence.

## ADR-010 — Preserve authoritative state through transient observation failure (implemented)

Distinguish lack of evidence from evidence of removal. Task and extension discovery retain last observed metadata in memory on unexpected I/O, clear it on confirmed absence or ineligibility, and launch services only with a currently observable matching executable revision. Failed host startup remains a crash for restart approval. Browser subscriptions retry transient transport failure, retain established source holds through replacement, and end on abort or identity refusal. Presentation preferences use caller defaults on malformed data without read-time writes. Durable records, unsent drafts and credentials are excluded from preference recovery. Tests: `extension-observation`, `main`, `tasks`, `ui-subscriptions`, `preferences`.
