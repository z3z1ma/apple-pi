# Activity inbox finite-state model — evidence and mapping

**Synthetic model only.** No active provider or real data, no host deployment. `scripts/ActivityInbox.tla` models a single dispatcher and one durable intent/effect protocol spanning inbox and a separate host. It intentionally uses a small finite graph, not a proof of the TypeScript implementation or of arbitrary deployments.

## Running the checks

From the repository root (Java and existing local `.engines/tla2tools.jar` required):

```sh
(cd scripts
 for cfg in ActivityInbox.cfg ActivityInboxFaults.cfg ActivityInbox-{cursor,ack,retry,authority,stale,soleWake}.cfg; do
   d=$(mktemp -d)
   java -cp ../.engines/tla2tools.jar tlc2.TLC -metadir "$d" -workers 2 -config "$cfg" ActivityInbox.tla
   rc=$?
   rm -rf "$d"
   printf '%s exit=%s\n' "$cfg" "$rc"
 done)
```

Expected exit codes: 0 for primary checks, 12 for invariant violations, 13 for action/temporal violations. Inspect the named property and trace, not just the code. Deadlock checking disabled intentionally: terminal and operator-review states may stutter. For any liveness claim read the fairness assumptions below.

## Checked result

Local TLC2 Version 2.19 of 08 August 2024 (rev 5a47802), OpenJDK 21.0.4, two workers, 2026-12-07 20:10:24–31 local clock. Spec SHA-256 `b4fd09d68bd4e6b4022f049bfeb95b023753a3df2987606c17636efb23395e4c`. Run on working tree, before integration commit; no other engine claim. Results below are directly from CLI output. Generated-state counts and first shortest trace can vary by worker ordering.

| Config | Exit/verdict | Generated / distinct / queued | Evidence |
|---|---|---|---|
| `ActivityInbox.cfg` | 0 no error | 208967 / 26680 / 0 | Exhaustive finite safety graph, depth 25, TLC reports 00s |
| `ActivityInboxFaults.cfg` | 0 no error | 19011 / 6222 / 0 | Exhaustive finite graph, depth 23, temporal properties checked, 00s |
| `ActivityInbox-cursor.cfg` | 12 AcceptedDurable | 10 / 10 / 5 | Fetch; mutated Commit advances cursor without durable item |
| `ActivityInbox-ack.cfg` | 12 Evidence | 81 / 34 / 19 | Fetch; Commit; mutated Scan marks linked without observed effect |
| `ActivityInbox-retry.cfg` | 12 UniqueCreate | 6824 / 1372 / 497 | Fetch; Commit; Scan; Intent; Send; HostEffect; Lost resets to intent; Send; HostEffect increments count to 2 |
| `ActivityInbox-authority.cfg` | 13 DispatchAuthorized | 1208 / 306 / 153 | Prepare; crash/deny; mutated Send bypasses CanDispatch |
| `ActivityInbox-stale.cfg` | 13 FreshIntent | 1567 / 396 / 194 | Scan; Crash keeps stale read; Restart; mutated Intent accepts stale read |
| `ActivityInbox-soleWake.cfg` | 13 temporal properties | 8275 / 3635 / 0 | Commit; Drop; more commits coalesce; Scan; Intent; Send; HostEffect; Reply; Finish; stuttering with pending stored events and wake=false, CanDispatch=true |

The last six checks are **negative controls** deliberately broken by `Mutation`, not protocol failures in `Mutation="none"`. FaultBudget=0 denotes unbounded fault repetition *in the finite safety graph*; FaultBudget=1 means at most one fault (including policy change), with fairness added. The soleWake mutation changes commit to set a one-shot wake, disables repeat Ring and requires a wake for Scan: it demonstrates failure of durable backlog progress when notifications alone govern scans, even with fair scheduling of enabled scans.

## Abstraction and action-to-code mapping

All paths below are relative to `examples/activity/`. This is a review mapping, **not** a machine-checked refinement. SQLite transaction actions denote commit rather than SQL statement order; host calls are deliberately not atomic with inbox writes.

| Model action | Runtime correspondence / boundary |
|---|---|
| Fetch | `poll.ts:poll` awaits `adapter.readPage` (transient), snapshots cursor version; model bounds fetched page per source. |
| Commit, Rollback | `inbox.ts:Inbox.commitPage`: validates page, `transaction`/BEGIN IMMEDIATE, CAS version check, unique revision insertion or byte/field conflict rejection, cursor update, COMMIT; roll back transaction on error. A stale CAS yields no change. Duplicate replay without new identities is abstracted as stuttering; actual replay/CAS not proven here. |
| Ring, Drop | `poll.ts:poll` fresh eligible count and `remind` startup/periodic pending query, stdout hook `afterCommit`; bell can coalesce or disappear without changing durable state. Model ignores reminder time and service statistics. |
| Scan | `inbox.ts:listPending`, `triage.ts:Triage.pending`; non-destructive query, latter excludes intents. `triage-cli.ts` `pending` is a projection. |
| Intent | `Triage.propose` transaction validates stored eligible item, policy version, reservation, source+conversation mapping, task budget; `triage_intents` row. `triage-cli.ts` requires unfinished intents reconciled before proposing. |
| Send | `Triage.effect` inserts prepared effect; checks observed evidence first; `authorized` samples source and host owner policy; conditional SQL UPDATE prepared→attempted before `invoke`. Model phase `calling` includes the durable attempt marker (even if invocation never happens). |
| HostEffect, LateEffect | `HostPort.call('create_task', ...)`, host may execute after transport timeout. Runtime separately records task row and task directory/body; partial rows need review. Model effect is a single count and does not model partial host writes. LateEffect may happen after review, not only after loss. |
| Reply, Lost, Reconcile | `Triage.effect` invokes then observes host state; reply is not evidence by itself. `Triage.reconcile` catches transport errors, sets uncertain state; an attempted effect absent from lookup is not retried. A positive matching observation advances to observed; ambiguous/missing evidence yields uncertain/blocked. Model `review` is a conservative human-review outcome. |
| Finish | `Triage.reconcile` writes mapping after create observation, checks link evidence and optional worker-message evidence, inserts decision and final intent atomically. `observed` abstracts all required effects; `linked` abstracts final task/link. `blocked` is **not** final, only visible review. |
| DecideLocal | Pass with explicit reason, or draft/answer local artifact created and observed by `Triage.reconcile`. Model collapses this evidence into one local transition, not a proof about file writes or authorization of local artifacts. |
| Crash, Restart | Actual process exit leaves SQLite durable rows; any `attempted` effect may be unknown. `triage-cli.ts reconcile` inspects unfinished intents; no durable acknowledgment on pending query. Model drops transient reads and preserves policy. |
| Policy | Source mode/version and host owner hold/retirement checks in `Triage.authorized` and `propose`. Authority has no event-text input in model. Actual invocation is not atomic with host authorization query, so check-to-call races remain; no proof of instantaneous Stop fencing. |

## What the properties actually cover

Two sources, three revision identities, two work keys: e1/e2 belong to s1/k1, e3 to s2/k2. Each source has a fixed prefix of singleton pages; overlapping fetches across sources are allowed. `AcceptedDurable` checks stored prefix; sets preserve identity by construction. `Evidence` checks no disposition without durable source item, and requires an observed effect for linked items. `UniqueCreate` checks at most one automatic create per key (effect count can reach 2 in mutant). `DispatchAuthorized` and `FreshIntent` check transition guards, not merely final states. TypeOK checks finite domains. Model does not represent arbitrary event strings, page sizes, duplicate/conflicting revisions, concurrent same-source writers, CAS version overflow, opaque cursor behavior, retention, or multiple worker identities. Those require code tests.

FairSpec assumes fair restart, progress on local decisions/intents/finish, host calls/effect observation and strongly fair scans of each eligible event. Progress requires eventually continuously running, unpaused, authorized. It only asserts each committed eligible revision eventually becomes final local/linked or explicit blocked; no requirement to ingest all possible source pages. Repeated lost notifications do not gate scanning in the primary model. Review is nonterminal with respect to external evidence: a late host effect may occur after review, but no second create is allowed. A human can intervene outside model; runtime may later observe and reconcile, unlike conservative absorbing review in this model.

**Important liveness gap:** CLI refuses new proposals while *any* unfinished intent exists; runtime may have unrelated pending work blocked by a permanent uncertain intent. Model permits scanning those unrelated work keys and hence its per-item progress result does not establish runtime per-item progress in that situation. Runtime re-notification may also wake for such unrelated pending items; measure idle behavior separately. Conditional progress is not a production SLA.

One dispatcher is assumed, not proven. Model conflates create/link/send into one observed effect, abstracts policy as Boolean flags, assumes a fresh read after restart, and does not model leases or authorization revocation during a host call. Runtime owner binding/conditional SQL attempt cannot by themselves establish every cross-database race is safe. No mutation transition for external providers is present, so this model cannot establish isolation or sandboxing of a real model/provider process. No proof of exactly-once host operation, atomic checkpoint across databases, semantic judgment correctness, security of credentials, or provider activation readiness. Formal results are one component of G1; G2–G6 and independent review remain separate.
