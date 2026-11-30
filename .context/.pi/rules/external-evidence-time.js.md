## file

The rule is a sandbox function body, not a standalone JS module; validate it through the repo-rule loader rather than Biome's module parser. This bounded syntax guard rejects direct `at:` expressions containing `Date.now()` in the external-thread adapter. It deliberately permits the poll's own operational clock outside event timestamps. It does not prove every timestamp's provenance; the cutoff and late-join tests are the behavioral authority.
Why: discovery time backfilled old ADO state changes to late followers in review-fd103176. A timestamp fallback must be a provider date or a conservative observation floor, not the time the poll found it.
Coupled: .pi/rules/policy.json, components/session-state/src/external-threads.ts
Verify: components/session-state/tests/external-threads.test.ts, lint/repo-rules.mjs
