# Context lifecycle and coordination diagnostics

The browser harness separates a trajectory's **working stack** from its immutable transcript. `checkpoint` is an explicit operation for milestones or transitions; the host does not summarize automatically.

```json op=browser:checkpoint
{
  "memory": "Task 26: parser implemented and tested. The next step is UI integration. Evidence: test/parser.test.ts.",
  "commitments": ["Deliver parser API to Sol", "Answer request 6123 after validation"],
  "reset": true
}
```

The trajectory's model calls `checkpoint` with its own concise, self-contained memory and commitments. `reset` defaults to `true`; `false` records a version without trimming the working stack. Include unresolved human requests, active dependencies, claims, relevant files and evidence pointers in the memory. This is not a substitute for task state, messages, observations or claims: those are independent durable records and are unaffected by a context reset. The host does not infer that any commitment is fulfilled by checkpointing.

On reset, the host keeps the system prompt, a user-role checkpoint summary and the current assistant tool batch; every event arriving after the checkpoint is appended normally. This ensures pending tool results still have their original calls. The checkpoint is a versioned context edit with a `context_checkpoint` note containing the exact memory, commitments and reset choice. Its dropped entries and prior versions remain queryable. An invalid or oversized checkpoint is refused, and a checkpoint that the provider rejects uses the existing known-good-version rollback mechanism. The full transcript, prior dispatched records, forks and workspace state remain unchanged. `context.json` remains editable. The explicit checkpoint operation is available to the model, not external scripts.

A checkpoint is useful when the expected future carrying cost of old context exceeds the cost of summarizing and invalidating a cached prefix. It is not necessary on every turn. To recover omitted evidence, query `transcript` and `tool_calls` using `introspect`; previous notes are in `stack_versions`. For example:

```sql
SELECT id, base_seq, note, created_at
FROM stack_versions
WHERE note LIKE 'context_checkpoint %'
ORDER BY id;
```

## Inference records and readings

Before each inference the host materializes the working stack from its record, injects the accepted workspace context and records the dispatched request hash. The browser's “What the model saw” inspector rebuilds this exact recorded stack and verifies its hash; it is not a stored raw provider-wire request. A mismatch is refused rather than shown as exact. Later edits do not change the historical inference's recorded context.

Each request opens its last message with one `[host]` line of readings: inference number, current model, context size and window, tokens and cost so far, UTC clock, trajectory/run elapsed time, deadlines and the host Bash admission budget (and focused-task age, if applicable). The line is a snapshot, not an instruction. Only the newest host-supplied reading is current. New readings remain in the editable stack, preserving earlier request prefixes unless the stack is edited; agents may remove or summarize old snapshots without changing the durable inference record or preventing new readings. Earlier inferences recorded before readings became persistent keep their original reconstruction. Use `introspect` on the `inference_readings` SQL view for each inference's recorded model, effort, tokens, cost and duration. See [task accounting](task-accounting.md) for spend scopes and deadlines.

## Diagnostics

`stats({trajectory?: string})` returns recorded run counts, peer and watcher wake runs, no-tool runs, their known cost, cumulative model usage, and task status, child completion, state revision counts and unanswered task requests. Omitting the trajectory returns all trajectories. The structured operation result has `trajectories` and `tasks` fields, and is also accessible through the workspace operations API.

`coordination_runs` is an additive durable SQLite table with host ID, trajectory ID, start/end transcript sequence, eligible waking message IDs, times and an aborted marker. A run may have multiple simultaneous wake causes. A peer wake refers to a message or task notice from another trajectory; a watcher wake refers to a watcher line or command-related fact. Quiet messages consumed during a run do not themselves count as idle wake causes. Explicit selective waits can also lead to host facts without an ordinary waking peer delivery. Run attribution begins on upgraded hosts; old transcripts contribute to cumulative usage but are not retroactively classified. A run interrupted before settling is recorded as interrupted (including recovery on the next host); it does not count as a no-tool run. `run_completions` stores structured outcomes and results keyed by `coordination_runs.id`; the passive `runs` operation exposes this history and a cursor. Earlier runs without structured outcomes are not retroactively classified. An absent cost is not a measured zero; the reported sums are known recorded costs only.

No-tool wake counts are **diagnostic signals, not a measure of wasted thinking**. A reply-only run can be a valid terminal answer. Conversely, a run that calls a tool may still be unproductive. Inspect the wake IDs and transcript before optimizing. Prefer quiet FYIs, durable state transitions and selective waits over wakeful acknowledgements and polling. Send a single actionable handoff to active dependents when they need it. Task closure counts describe explicit milestone records, not automatic quality or completion estimates.

## Model choice file

`<state>/trajectories/<id>/model.json` is a separate editable file read at the next turn boundary (before the session chooses the model for the next inference). It must be a JSON object with **both** `model` (string) and `effort` (string or null). For example, substitute a usable model from the current host's listing:

```json
{"model":"provider/id","effort":null}
```

```json
{"model":"provider/id","effort":"low"}
```

Efforts are `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; the host uses the nearest supported level. Null inherits the host's default, not `off`. Effort strings are trimmed and case-normalized; an empty trimmed effort also selects the default. Model names resolve against the host's usable models by case-insensitive full name or unique suffix; prefer the exact `provider/id`. An empty model string selects the host default. `<state>/models.tsv` has tab-separated columns `model`, `context_window`, `input_price`, `output_price`, with prices in USD per million tokens (blank when unavailable). The listing reflects available credentials, not the entire Pi catalog.

A valid file edit is canonicalized and an adoption fact is recorded. Malformed JSON, missing fields, wrong types, unknown models or effort choices cause the file to be rewritten to the previous choice and a rejection fact recorded. The browser's model settings control can also change the target; its omitted fields select host defaults rather than patching the previous choice. An in-flight inference is not retroactively changed. See the [CLI configuration](cli-reference.md) for the host default.

## Rewind a conversation

In a live agent's conversation, open a complete message's menu and choose **Rewind to here**. Confirm the operation to restore the stack through that message and resume inference on the same trajectory. A running turn is interrupted; a held agent is released, and any active select wait is cancelled. Task admission limits still apply. The target must be an agent's own complete user, delivered message or final assistant message, not an inherited fork entry or an incomplete tool batch.

A rewind is a durable stack version standing for the current transcript head, containing the historical prefix through the chosen entry. It is recorded as an `edit` with a `context_rewind` note naming the cut. Newly delivered messages are appended normally; previously delivered messages are not replayed. The record retains the discarded tail and prior inference stacks for inspection. A provider refusal cannot roll back across an explicit human rewind.

This is a context operation, not workspace time travel. Files, task state, delivered mail, completed tool effects and other agents are unchanged. In-flight tools of an interrupted turn can be cancelled; previously launched background work and terminals can continue.
