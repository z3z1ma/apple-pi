# Optimization task pool

Status: candidates, not assigned implementation. Priority is risk-first, not line-count-first. Each change requires focused behavioral checks and the source quality gate; baseline debt must not grow to conceal regressions. See [decisions](decisions.md) and [map](map.md).

| ID / priority | Scope and evidence | Bounded deliverable / acceptance |
|---|---|---|
| AG-01 / P0 | `src/store.ts` upgrade branches vs `docs/spec.md` | Decide ADR-005; fixtures for supported prior schemas, unknown-ID refusal and checkpoint restore; reconcile current docs. |
| AG-02 / P0 | `src/ui/api.ts` token storage vs `docs/spec.md` | Verify actual sign-in/reload/sign-out behavior using `test/browser.test.ts`; clarify current contract and preserve historical note. |
| AG-03 / P1 | `src/stack.ts`, `extensions/context.ts` | Shared table of accepted/rejected message cases; host `stack` and native `plugin-context` tests preserve branch/tail behavior; extract only equal pure rules after ADR-006 review. |
| AG-04 / P1 | `src/ui/api.ts`, `src/changes.ts`, `src/server.ts` | ADR-004 pilot: explicit DTO for one read-model slice, unchanged payload and state-delta reconstruction; `browser`, `state`, `scale` tests. |
| AG-05 / P1 | `src/host.ts`, `src/store.ts`, complexity baseline | Pick one high-complexity lifecycle or record projection function; characterize through stop/recovery/ordering tests, reduce baseline allowance without changing behavior. No broad rewrite. |
| AG-06 / P2 | `src/ui/main.tsx`, `src/ui/views/frame.tsx` stylesheet lists | Audit cascade and frame-only styles; shared ordered entry only if browser/frame rendered appearance and bundle isolation are equivalent (`pages`, `drawing`, `browser`). |
| AG-07 / P2 | `src/instruments/catalog.ts`, `validate.ts`, `ui/views/registry.tsx` | Catalog/renderer coverage audit, retain distinct schema domains; demonstrate every declared component/action contract covered by validator/renderer and `instruments-validate`, `view-parts`, `view-forms` tests. |
| AG-08 / P2 | `src/ui/drawing/*`, `package.json` build entries | Measure main/frame/lazy asset sizes and loading before optimization; preserve Mermaid/Vega/math functionality and HTML sandbox behavior (`drawing`, `charts`, `pages`). |
| AG-09 / P2 | `examples/activity/*` and `extensions/*` architecture boundaries | Document supported imports and ownership; static check only after confirming allowed shared pure modules and recipe deployment needs. No merging separate stores. |

Order: decide AG-01 before any schema refactor. Establish AG-03 case parity before extraction. AG-04 pilot before wider DTO migration. Capture measurements and existing tests before changing AG-05–08. Defer candidates without demonstrable maintenance or runtime improvement.
