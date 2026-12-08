# Synthetic factory checkpoint

Main implementation at `42da62cf` (before this evidence document), pushed to origin. P1 inbox/service, P2 scripted real-host triage/worker, P3 finite formal model, and P4 snapshot instrument implemented as opt-in examples. No core changes or provider calls. No real workspace service installed.

- `npm run check`: pass.
- Focused new tests: inbox/service 5/5, triage flow/recovery 7/7, view 4/4. Prior host seam tests 5/5; expanded task/link/checkpoint/operation baseline 26/26.
- `npm test`: 309 tests, 307 passed, 1 skipped, 1 failed, 184.2 s. Sole failure was existing timeline browser test failing before assertion during Chrome launch: dyld missing Chrome Framework in macOS code-sign clone. Isolated `node --test --test-timeout=60000 test/timeline.test.ts` immediately afterward: 6/6 pass. Full run was not green; no product code changed to conceal this failure.
- TLC: see [model evidence](model-evidence.md) for state counts, negative controls, and abstraction boundaries.

The initial tracer proves scripted orchestration, not real model judgment or production source completeness. The helper is single-dispatcher, draft-only with at most one approved existing worker, and conservative on unknown host results. No live provider activation, fresh worker spawn, automatic scope changes, or external writes. Remaining planned gates include extended soak/burst/fault schedules, actual model evaluation, offline provider adapter tests, and a human-scoped read-only pilot. Do not treat this checkpoint as release acceptance.
