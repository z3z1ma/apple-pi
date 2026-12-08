# Synthetic factory checkpoint

Main implementation at `42da62cf` (before this evidence document), pushed to origin. P1 inbox/service, P2 scripted real-host triage/worker, P3 finite formal model, and P4 snapshot instrument implemented as opt-in examples. No core changes or provider calls. No real workspace service installed.

- `npm run check`: pass.
- Focused new tests: inbox/service 5/5, triage flow/recovery 7/7, view 4/4. Prior host seam tests 5/5; expanded task/link/checkpoint/operation baseline 26/26.
- `npm test`: 309 tests, 307 passed, 1 skipped, 1 failed, 184.2 s. Sole failure was existing timeline browser test failing before assertion during Chrome launch: dyld missing Chrome Framework in macOS code-sign clone. Isolated `node --test --test-timeout=60000 test/timeline.test.ts` immediately afterward: 6/6 pass. Full run was not green; no product code changed to conceal this failure.
- TLC: see [model evidence](model-evidence.md) for state counts, negative controls, and abstraction boundaries.

The initial tracer proves scripted orchestration, not real model judgment or production source completeness. The helper is single-dispatcher, draft-only with at most one approved existing worker, and conservative on unknown host results. No live provider activation, fresh worker spawn, automatic scope changes, or external writes. Remaining planned gates include extended soak/burst/fault schedules, actual model evaluation, offline provider adapter tests, and a human-scoped read-only pilot. Do not treat this checkpoint as release acceptance.

## Offline provider contract checkpoint

Standalone injected-client modules committed/pushed: Slack `30224ffd`, Jira `e4241b34`, Confluence `e0fbba76`. `node --test --test-timeout=60000 test/activity-*.test.ts` passed 29/29 in 3.57s on that cut; `npm run check` passed with all three adapters present. These are semantic read-client contracts, not installed HTTP connectors. The synthetic CLI and inbox source registration intentionally remain local-jsonl only. No transport, credential lookup, live provider validation or external mutation is implemented or exercised.

- Jira: explicit tenant/project IDs, fixed bounded window, lexical issue-ID tie break, overlap replay, validated metadata and optional assignee-based direct signal. Requires transport translating the keyset contract correctly; not a complete audit log.
- Slack: explicit workspace/public channel IDs, exact timestamp identity, bounded fixed window, paginated top-level history, direct explicit mention only. No private channels, replies, edits/deletes or late visibility discovery; scope asserted in response and must be verified by a real transport. Immediate repeated token rejected, longer token cycles not detected.
- Confluence: explicit tenant and spaces, fixed scoped metadata window, continuation and overlap, scope checks, generated provenance URL; no body/detail or historical deletion reconstruction. Actual indexing/API pagination and origin validation remain to be tested with an authorized client.

Independent live activation remains a separate gate. A provider-specific official read client and scoped approval manifest must be reviewed and validated before enabling recurring acquisition. No secrets were read for this checkpoint.

## Injected transport and passive intake checkpoint

At `a46f2a22`, the Jira (`10a0a10b`), Confluence (`15d6796d`) and Slack (`a46f2a22`) official API-shaped read clients have injected transport tests. Jira passive one-shot intake (`0a262e0c`) persists observations in list mode only and does not dispatch or wake. Transport documentation adjacent to each client describes bounded windows, exact scopes, unsupported response denial and provider coverage limits. No live calls or credentials were used. Actual site behavior and account authorization remain unverified.

Integrated `npm run check` passed and `node --test --test-timeout=60000 test/activity-*.test.ts` passed **57/57**, zero failures/skips, 16.52 s. See [load evidence](load-evidence.md) and [judgment evidence](evaluation.md) for the separate experiments. A full repository regression after this cut remains pending. The original full regression was not entirely green (Chrome framework startup failure, isolated rerun passed).

Before a real pilot, obtain explicit resource IDs, approval expiry, data retention/model exposure permission, official read-only account and Jira UTC timezone confirmation. Use a dedicated task-local inbox and one-shot shadow acquisition; review health/coverage without automatic task dispatch. No live service or automatic deployment is installed by this example.

## Live passive source checkpoint

After operator supplied site/project and credential variable names, authenticated read-only preflight succeeded. Account timezone was verified as non-UTC; support committed at `0cee9278` (11 focused tests). The initial 24h one-shot window was denied under the former complete-single-page requirement; a one-hour window committed 10 passive metadata observations. No provider writes or automatic dispatch. Bounded continuation drain subsequently committed at `ad8eb874` and `8a3dc25e`; recurring passive runner at `98abb3e8`. Integrated Jira tests 27/27, typecheck passed. A time-limited host-owned service then resumed that same one-hour source at 60s cadence: four additional commits, five total, ten unique observations, zero errors on that source, zero pending decisions/tasks. Removed wrapper at end of trial. Actual source data and configuration remain local, not committed. The live result confirms basic acquisition/cursor recovery, not full coverage or live judgment.

Full regression at the earlier injected-transport cut: 350 tests, 345 passed, 4 failed, 1 skipped. All four existing browser failures passed sequential isolated reruns (4/4); no core code changed. Full run not green.

## Live Slack browser-session checkpoint

The V1-style browser flow is now implemented: `slack-session-login.ts` captures the signed-in workspace's opaque web token and `d` cookie into a private jar, `slack-browser-transport.ts` uses that jar in a persistent Chrome context, and `slack-session-shadow.ts` performs passive scoped channel acquisition. The existing Slack read client accepts either OAuth bearer auth or this browser session. Offline session/transport tests pass (7 session + 2 transport focused tests; combined Slack suites previously green). No cookie/token values are logged or committed.

Human completed normal browser sign-in for workspace `T4M1PFH5W`; verification through the browser succeeded. First live passive acquisition for approved channel `C0CA9FYH34L` committed **3** observations. A second invocation with the preserved cutoff committed **0** duplicates, cursor advanced, all items remained passive, and no tasks were dispatched. The first repeat attempt with a changed cutoff correctly failed closed as `source_config_changed`; the corrected repeat used the stored cutoff. Actual Slack text remains local and is not included in this evidence. This establishes live browser-session acquisition, not continuous service coverage or triage quality.

## Live reviewed triage checkpoint

A dedicated ordinary `Triage` trajectory reviewed the real passive inboxes under task 8. It created one bounded local draft task (task 9) for the distinct SFTP status-consolidation request, with source evidence links, and did not duplicate existing work. The passive-review queue and opt-in doorbell (`610b03a4`) then woke Triage on the 16 existing observations. It recorded exact revision review dispositions for all 16: 14 `pass`, 2 `consider` (the already-drafted request and one production-lag signal). All four review queues drained; no provider writes, eligibility changes or automatic external effects occurred. Review dispositions are intentionally separate from active dispatch decisions.

After the recurring service, browser transport, review queue and doorbell changes, `node --test --test-timeout=60000 test/activity-*.test.ts` passed **121/121**, zero failures/skips, 20.4 s; `npm run check` passed. Four time-limited recurring services were installed under the Triage trajectory and observed healthy acquisition: Jira 6 commits/10 unique, Slack 3/3, Confluence 2/3, GitHub 2/0 at the recorded sample. Their approval expiry is local and finite; this is not an always-on production deployment. The live review establishes the service → durable inbox → doorbell → agent → reviewed disposition loop. It does not claim autonomous model dispatch safety or complete provider history.
