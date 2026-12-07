# Native peer lifecycle: finite-state design check

Optional specification check for `docs/plugin-spec.md`, not an implementation or a proof about Pi SDK internals. Model: [PluginLifecycle.tla](PluginLifecycle.tla). The module and config filenames use TLA+'s module naming convention.

## Decision

A pending wake is a condition derived from the per-peer inbox, not an independent one-shot event that can disappear. In the simplest policy a running peer settles its current run before accepting the next queued wake into a new run. A send arriving at settlement is no different from one arriving before it: the queue remains nonempty and the scheduler must reevaluate admission. A notification can accelerate that reevaluation but is not itself the source of truth.

The registry must reserve a run slot and remove/claim incoming work as one logically atomic operation before awaiting SDK work. Release the slot on settlement (including rejection/error), not on the first final-looking event. An explicit stop transitions the recipient to `stopping` before any asynchronous teardown; a group shutdown closes admission for all peers before awaiting teardown. Stopping peers reject new sends; no new run can start after shutdown admission closes. A stop request is not yet a stopped peer: reaching `stopped` requires cancellation/settlement of active SDK work. Pending or interrupted inputs receive an explicit not-completed disposition; never mark them executed or automatically replay them. Keep the accepted receipt distinct from the provider outcome and from actual completion of requested work.

This is an in-process design: no persistent scheduler, cross-process lock, automatic restart, or delivery guarantee across process death is needed for the stated v1 scope. The implementation must nevertheless ensure that a successful admission has an inspectable record and that a failed send is not acknowledged as accepted. The model treats the admission and its bookkeeping atomically and does not establish how to accomplish that with native session files.

## Abstraction

- Fixed finite peer identities start idle; dynamic creation, fork, human foreground prompts and lifecycle of the foreground session are outside this model. Each message id is unique and is sent at most once to one recipient (multi-recipient delivery can be considered separate receipts). Inbox order is deliberately unconstrained. No quiet/non-waking messages are modeled.
- `Send` enqueues while sender and recipient are live. `Start` claims one queued wake for an idle recipient and transitions it to `running`. `Finish` settles that run and accounts for the id in `done`. A successful settlement means this wake had a run, not that the model complied with its contents; provider failure is also a settlement in this abstraction.
- `RequestStop` closes one peer to new work; `RequestShutdown` closes the group to new work. `Stop` abstracts completion of teardown; outstanding inputs are recorded in `dropped`. A dropped active input may already have caused effects before cancellation, so it is not safe to retry automatically.
- Weak fairness assumes continuously enabled start, finish and stop actions eventually happen. This abstracts cooperative scheduling and eventually settling/aborting SDK runs; it does **not** prove either assumption, bound latency, or ensure a running tool can be killed. A finite number of unique message ids also excludes starvation by an unbounded stream; an implementation should use FIFO or another documented fair policy.

## Checked claims

Safety invariants:

- `TypeOK`: state domains are valid.
- `OneActiveRun`: at most one active run per peer; idle/stopped peers have no active run.
- `MessageConservation`: each admitted id is in exactly one inbox, one active run, or one terminal disposition (`done` or `dropped`); never silently disappears or appears twice.
- `StoppedEmpty`: stopped peers own neither an active run nor pending wake.
- `ClosedAdmission`: after group shutdown begins, all peers are stopping/stopped, so no sends or starts are admitted.

Temporal properties, under the stated fairness assumptions:

- `NoLostWake`: if a live idle peer has queued work, it eventually leaves idle (by starting or explicitly stopping).
- `MessageEventuallyResolved`: every accepted id eventually receives a terminal disposition.
- `StopQuiescence`: an explicitly stopping peer eventually reaches stopped.
- `ShutdownQuiescence`: if group shutdown starts, all peers eventually become stopped and empty.

No guarantee of shutdown initiation is needed. Stuttering forever at a legitimately idle or fully stopped state is allowed. TLC deadlock checking is disabled intentionally (`-deadlock` CLI flag), not counted as a passed claim; pending-work liveness is instead checked by the temporal properties.

## Exhaustive runs

TLC2 2.19, 08 August 2024, rev `5a47802`; breadth-first search, one worker, Java 21.0.4. Both configurations completed exploration of the full reachable finite graph and reported `Model checking completed. No error has been found.` Neither is a simulation nor a truncated depth-bound search.

| Config | Peers | Unique message IDs total | States generated | Distinct reachable states | Depth reported | Temporal branches | Verdict |
|---|---:|---:|---:|---:|---:|---:|---|
| [PluginLifecycle.cfg](PluginLifecycle.cfg) | 2 | 3 | 4,696 | 1,646 | 14 | 8 | All 5 safety and 4 temporal checks pass |
| [PluginLifecycleThreePeers.cfg](PluginLifecycleThreePeers.cfg) | 3 | 4 | 277,431 | 61,950 | 19 | 11 | All 5 safety and 4 temporal checks pass |

Zero states left on queue in both. TLC's optimistic estimates of a missed state due to fingerprint collision were respectively `2.7E-13` and `7.2E-10`. These results establish the listed properties only for the finite model/configurations and the modeled fairness; they are not a proof of an unbounded implementation or of exactly-once external effects.

Reproduce from repository root (using the existing local TLC jar):

```sh
for cfg in docs/research/PluginLifecycle{,ThreePeers}.cfg; do
  metadir=$(mktemp -d)
  java -XX:+UseParallelGC -cp .engines/tla2tools.jar tlc2.TLC \
    -metadir "$metadir" -workers 1 -config "$cfg" -deadlock \
    docs/research/PluginLifecycle.tla
  result=$?
  rm -r "$metadir"
  test "$result" -eq 0 || exit "$result"
done
```

## Follow-up implementation tests (not covered by TLC)

Use controlled completion barriers in the real SDK faux-provider tests to enqueue immediately before, during and after settlement; verify all accepted inputs resolve and maximum concurrent runs for each peer is one. Force a prompt rejection, and verify the slot is released and later queued input is eligible. Begin stop while a run and queued input exist, attempt another send, and verify refusal and accounting of pending/interrupted input. A delayed cancellation must hold `stopping` until the actual run settles. Test reload/quit with delayed cleanup, and ensure admission closes before disposing sessions; do not assert unconditional shutdown liveness for a hung external command. Native foreground input remains an SDK integration issue: its interaction with peer delivery must respect the same one-active-run rule, rather than assuming registry state alone excludes native prompts.
