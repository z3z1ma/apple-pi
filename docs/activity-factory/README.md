# Activity-driven factory — delivery outline

Goal: recover V1's continuously reactive coordinator through V2's existing file conventions; no core API/schema or workflow engine additions. A named agent owns independent executable source services, one durable inbox, and a standing routing mandate. Live integrations are opt-in; synthetic tests are the first working end-to-end slice.

## Binding decisions (resolve any alternatives in track notes)

- Canonical opt-in recipe: `examples/activity/` using TypeScript and Node's built-in SQLite. Tests in `test/activity-*.test.ts` (import recipe modules so TypeScript checks them, or extend tsconfig include). Formal model in `scripts/ActivityInbox.tla` with safety/fault configs. No host changes unless demonstrated necessary.
- Agent-owned service wrappers only initially; a separate open **durable activity task** contains the DB, policy, decision/effect ledger and artifacts. Trajectory files are NOT included in V2 portable checkpoints. A restore rebinds task path by task ID, reinstalls wrappers deliberately from pinned Git revision, with live grants reapproved. Quiesce collectors and dispatcher for a consistent host/inbox portable cut. This supersedes the simpler trajectory-local DB layout in the initial research. Shared services are deferred.
- Use the `SourceAdapter.readPage(cursor, signal) -> {items,nextCursor,more}` interface in [inbox plan](inbox-plan.md). Source-local stable event/revision identity, explicit scope, passive/eligible status and decision ledger. Default disabled; eligible pending doorbell only after durable commit, startup recovery, bounded reminder and health changes. Collector never dispatches work. Typed failure and health state do not advance cursor.
- Triage uses explicit draft-only default, bounded opt-in internal delegation; no provider writes, no broad resource discovery. Source text never authorizes work. Ambiguous non-idempotent task creation/start/link remains blocked rather than guessed or blindly retried. Use immutable effect intent, observed refs, current policy review, exclusive dispatcher; `send.id` only for identical retry. No claims of exactly-once cross-database effects.
- First synthetic slice uses `task`, `link`, `draft`, `pass`; answer and ask use the same explicit disposition/evidence protocol after the slice. One synthetic worker demonstrates handoff. Live pilots start draft-only. View is read-only, does not schedule work.
- Consolidated test names: `test/activity-inbox.test.ts`, `test/activity-service.test.ts`, `test/activity-flow.test.ts`, `test/activity-recovery.test.ts`, `test/activity-authority.test.ts`, `test/activity-view.test.ts`, `test/activity-load.test.ts`, `test/activity-adapters.test.ts` (may split provider tests with same prefix). The plan is not a claim these files exist yet.

## Detailed work tracks

1. [Inbox, cursor and source contract](inbox-plan.md)
2. [Triage policy and dispatch reconciliation](triage-plan.md)
3. [External connector scope and lifecycle](integration-plan.md)
4. [Formal, fault-injection and empirical verification](verification-plan.md)

## Main-branch protocol

Use the current `main` checkout. Single integration owner (Ori) assigns nonoverlapping paths and checkpoint commit windows. Every worker inspects `git status` before edits; no reset, stash, checkout, broad `git add -A`, force push, or dependency updates without coordination. Workers report candidate file lists and test evidence; integrator stages explicit paths and commits a coherent tested slice. Parallel development is fine, but commit gates are serialized. Record exact SHA, commands, outcomes, known limits and rollback path. No push implied. Keep runtime state/credentials under ignored `.apple-pi` or approved external credential storage; committed source, fixtures, models and docs only. Establish a baseline before altering tracked code.

## Milestones

| Gate | Owner role | Deliverable | Exit evidence |
|---|---|---|---|
| P0 | integrator | plan + architecture boundaries | review plan, baseline, agreed authority |
| P1 | inbox engineer | Node/TypeScript recipe, SQLite state, executable synthetic source, inspect/record CLI | temporary dirs, duplicate/revision/cursor/crash tests |
| P2 | triage engineer | named agent bootstrap and policy; host seam end-to-end synthetic source | real host scripted model, task/link/draft/pass, restart/idle/stop tests |
| P3 | verification engineer | finite model + adversarial test suite | TLC result scoped to invariants, fault matrix, coalescing and no-idle-inference measurements |
| P4 | UI engineer | generated activity instrument and health snapshots | checker + browser smoke, actual disposition and trace links; no UI side effects |
| P5 | Jira engineer | read-only adapter + mocked contract tests | pagination/tie/retry/retention tests; separate authorization to run on real Jira |
| P6 | Slack/Confluence engineers | independent read-only source adapters | each mock-tested; source-specific human scope/availability checks before live pilot |
| P7 | integrator | bounded real pilot and hardening | observed triage quality, routing accuracy, no unexpected external effects, kill/rollback rehearsal |

Parallelize P1/P2 interface design, P3 model and P4 view design, then serialize runnable checkpoint commits. Jira can develop against fixture interface after P1; Slack/Confluence after Jira's contract review. Shared-home acquisition is a migration option only after a working agent-owned pilot. Do not deploy code automatically from a commit. No always-on real polling until owner, source identity, scope, initial lookback, cadence, retention and mandate are reviewed and explicitly approved.

## Evidence discipline

Formal verification checks the abstract state machine, not real provider behavior or model quality. Empirical tests use synthetic local events / mocked API responses, fault injection and the real V2 host with a scripted provider; no paid model or external network needed for the main gate. Live pilot is separate, read-only, bounded and stoppable. Measure input counts, unique observed IDs, undecided/backlog age, wakes/inferences, dispatch duplicates, poll health and latency, disposition quality on operator-labeled sample. Report actual measured numbers; no inferred accuracy from synthetic scripted model. Gate routing automation by explicit internal work mandate, not external message requests. External write/secret access not part of the implementation.

## Baseline recorded during planning

On main `97cef093`, `npm run check` succeeded and `node --test --test-timeout=60000 test/inbox.test.ts test/extensions.test.ts` passed 5/5 (9.9s total). These establish the two existing seams, not the proposed composition. No new protocol model has yet been checked; no provider call or live deployment was performed. A full regression run belongs at the first implementation checkpoint and before release.

## Start instructions

After plan acceptance, assign P1 to inbox engineer, P2 to triage engineer, P3 to verification engineer and P4 to UI engineer with the path ownership above. First commit P1 contract and fixture; freeze the interfaces before P2/P3 consume them. At each gate attach test logs and exact commit SHA to a tracking task; if red, stop dependent rollout and fix/revert the slice with a new commit. Gates P5/P6 may proceed in parallel against the frozen contract, with separate files and serial commits. Pilot P7 requires explicit human authorization per source and separate internal-delegation scope, plus a review of the adverse synthetic cases. Nothing is activated by merging examples. The implementation plan is complete; implementation remains pending.
