# Context lifecycle and coordination diagnostics

The browser harness separates a trajectory's **working stack** from its immutable transcript. `context_checkpoint` is an explicit operation for milestones or transitions; the host does not summarize automatically.

```json
{
  "memory": "Task 26: parser implemented and tested. The next step is UI integration. Evidence: test/parser.test.ts.",
  "commitments": ["Deliver parser API to Sol", "Answer request 6123 after validation"],
  "reset": true
}
```

The trajectory's model calls `context_checkpoint` with its own concise, self-contained memory and commitments. `reset` defaults to `true`; `false` records a version without trimming the working stack. Include unresolved human requests, active dependencies, claims, relevant files and evidence pointers in the memory. This is not a substitute for task state, messages, observations or claims: those are independent durable records and are unaffected by a context reset. The host does not infer that any commitment is fulfilled by checkpointing.

On reset, the host keeps the system prompt, a user-role checkpoint summary and the current assistant tool batch; every event arriving after the checkpoint is appended normally. This ensures pending tool results still have their original calls. The checkpoint is a versioned context edit with a `context_checkpoint` note containing the exact memory, commitments and reset choice. Its dropped entries and prior versions remain queryable. An invalid or oversized checkpoint is refused, and a checkpoint that the provider rejects uses the existing known-good-version rollback mechanism. The full transcript, prior dispatched records, forks and workspace state remain unchanged. `context.json` remains editable. The explicit checkpoint operation is available to the model, not external scripts.

A checkpoint is useful when the expected future carrying cost of old context exceeds the cost of summarizing and invalidating a cached prefix. It is not necessary on every turn. To recover omitted evidence, query `transcript` and `tool_calls` using `introspect`; previous notes are in `stack_versions`. For example:

```sql
SELECT id, base_seq, note, created_at
FROM stack_versions
WHERE note LIKE 'context_checkpoint %'
ORDER BY id;
```

## Diagnostics

`diagnostics({trajectory?: string})` returns recorded run counts, peer and watcher wake runs, no-tool runs, their known cost, cumulative model usage, and task status, child completion, state revision counts and unanswered task requests. Omitting the trajectory returns all trajectories. The structured operation result has `trajectories` and `tasks` fields, and is also accessible through the workspace operations API.

`coordination_runs` is an additive durable SQLite table with host ID, trajectory ID, start/end transcript sequence, eligible waking message IDs, times and an aborted marker. A run may have multiple simultaneous wake causes. A peer wake refers to a message or task notice from another trajectory; a watcher wake refers to a watcher line or command-related fact. Quiet messages consumed during a run do not themselves count as idle wake causes. Explicit selective waits can also lead to host facts without an ordinary waking peer delivery. Run attribution begins on upgraded hosts; old transcripts contribute to cumulative usage but are not retroactively classified. A run interrupted before settling is recorded as interrupted (including recovery on the next host); it does not count as a no-tool run. `run_completions` stores structured outcomes and results keyed by `coordination_runs.id`; the passive `completions` operation exposes this history and a cursor. Earlier runs without structured outcomes are not retroactively classified. An absent cost is not a measured zero; the reported sums are known recorded costs only.

No-tool wake counts are **diagnostic signals, not a measure of wasted thinking**. A reply-only run can be a valid terminal answer. Conversely, a run that calls a tool may still be unproductive. Inspect the wake IDs and transcript before optimizing. Prefer quiet FYIs, durable state transitions and selective waits over wakeful acknowledgements and polling. Send a single actionable handoff to active dependents when they need it. Task closure counts describe explicit milestone records, not automatic quality or completion estimates.
