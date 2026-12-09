# Optimization task pool

Status: task 18 bounded consolidation and verification; additional work requires an evidence-backed decision. Priority is risk-first, not line-count-first. Each change requires focused behavioral checks and the source quality gate; baseline debt must not grow to conceal regressions. See [decisions](decisions.md) and [map](map.md).

| ID / priority | Scope and evidence | Bounded deliverable / acceptance |
|---|---|---|
| AG-01 / P0 | `src/store.ts` upgrade branches vs `docs/spec.md` | Done: bounded compatibility, atomic migration, exact historical fixtures, refusal, copy-only restore; 19/19 scoped tests. |
| AG-02 / P0 | `src/ui/api.ts` token storage vs `docs/spec.md` | Done: documented existing identity contract; `test/ui-subscriptions.test.ts` verifies client 401 cleanup and callback, existing identity tests verify bearer lifetime. No auth behavior change. |
| AG-03 / P1 | `src/stack.ts`, `extensions/context.ts` | Done: `stack-validation.ts` shares field checks/token estimation only; 3 parity, 7 native, 4 host tests passed. |
| AG-04 / P1 | `src/ui/api.ts`, `src/changes.ts`, `src/server.ts` | Done: `browser-contract.ts` owns state/stream shape, shared delta codec unchanged; 10/10 contract and state/browser/scale tests. |
| AG-05 / P1 | `src/host.ts`, `src/store.ts`, complexity baseline | Done in task 17: all 234 baseline allowances eliminated at unchanged limits. Task 18 targeted lifecycle/metadata pilots below; no broad rewrite. |
| AG-06 / P2 | `src/ui/main.tsx`, `src/ui/views/frame.tsx` stylesheet lists | Done: `ui/component-styles.ts` canonical ordered component styles; compiled app/frame CSS byte-identical. |
| AG-07 / P2 | `src/instruments/catalog.ts`, `validate.ts`, `ui/views/registry.tsx` | Done: exhaustive renderer registry and canonical instrument action semantics; 28/28 validation/parts/forms tests. |
| AG-08 / P2 | `src/ui/drawing/*`, `package.json` build entries | Done: `scripts/build-ui.mjs` canonical build, 254 output files byte-identical, packaged fallback preserved, 10/10 drawing/charts/pages. Eager JS closure 2.02 MB raw, conceptual gzip 557 KB; further bundle optimization deferred absent measured bottleneck. |
| AG-09 / P2 | `examples/activity/*` and `extensions/*` architecture boundaries | Done: `scripts/check-architecture.mjs`, 22 fixtures, 155 files checked; integrated `npm run quality`. No merging stores. |
| AG-10 / P1 | Reference syntax duplicated in `src/references.ts`, `extensions/records.ts`, `ui/words.tsx`, `ui/evidence.tsx` | Host/native lexical and formatting consolidation implemented (`test/domain.test.ts` and existing link/record tests, 16 passing reported); UI selection grammar deliberately separate. Review scoped paths in UI only with compatibility fixtures. No history rewrite. |
| AG-11 / P1 | Draft schema and key duplicated in `ui/composer.tsx` and `ui/palette.tsx` | Implemented: `ui/drafts.ts`, `test/drafts.test.ts` 1/1, `composer`, `chrome`, `places` 17/17. Preserved tab/place ownership and keys. Malformed draft recovery remains deliberately separate from AG-12. |
| AG-12 / P2 | Repeated unchecked JSON preference reads (`attention`, `layout`, `record-model`, `rail`, `palette`) | Done for JSON presentation preferences: `ui/preferences.ts` validates shapes and defaults invalid data without writing on read; 27/27 scoped unit/browser tests. Draft/auth storage excluded; malformed draft recovery deferred. |

Additional task 18 pilots: startup configuration and bind cleanup (`startup-config.ts`, `main.ts`, `server.ts`, 5/5 main cases); task description metadata read failures retain last observed state (`task-description.ts`, 2/2 focused tests); exact POSIX quoting helper (`core/shell-quote.ts`, 2/2 unit cases). None add product features or change ownership. See ADR-009.

Future work: retain the quality/boundary gates and compatibility tests. Defer broader DTO, bundle, UI grammar or persistence migrations without a demonstrable maintenance or runtime improvement.

Additional completed resilience work: persistent crash classification on failed startup; in-memory extension observation retention on unknown I/O; abort-aware browser subscription reconnect and handoff, including failed replacements preserving active source holds. See progress and ADR-010.
