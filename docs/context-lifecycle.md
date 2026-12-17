# Keep a long investigation usable

After a day of debugging, an agent has read three versions of the same file. The oldest one fills most of its context. The newest one fixed the bug. The human's instruction **not to deploy** is a single sentence near the beginning. How do you discard the obsolete code without losing the instruction, or the evidence that explains the fix?

In the browser host, change what the agent carries forward, then verify what changed. You don't need to erase its history or start a new agent. The host never automatically shortens the working stack.

## Choose the record that answers your question

| Question | Look here | What it won't tell you |
|---|---|---|
| What is the agent carrying forward? | `context.json` in its trajectory directory | The exact input of a past inference |
| What happened, even if omitted now? | `transcript` tool or SQL view, `tool_calls`, original messages | Whether the model saw it on a later turn |
| What did the model see on that turn? | **What the model saw** for that inference | Raw provider request bytes or proof the model used a fact |
| Which result should another agent use now? | Task state, files, evidence references and outstanding requests | A private summary isn't a publication channel |
| Which model will be requested next? | `model.json` and the host's adoption or rejection fact | The model that produced an earlier answer |

The host prints the absolute stack path in the agent's instructions. `context.json` and `model.json` live under `<state>/trajectories/<id>/`. The host no longer creates or updates `transcript.jsonl`. Old copies are left untouched and can be stale.

## Search history

Use `transcript` to page through history or read an exact entry. The `transcript` SQL view includes inherited entries through each fork cut; `owner_id` identifies the original writer. Use immutable trajectory IDs for historical queries because names can be reused.

For workspace-wide full-text search, pass this query to `introspect` with a parameter such as `"briefing"`. The contentless FTS5 index matches searchable words in messages, commands and output. Join by SQLite row ID to get each original entry once, rather than a hit for every fork that inherited it. The index excludes system messages and duplicate task deliveries; query the original records for exhaustive inspection.

```sql
SELECT e.trajectory_id, e.seq, e.id, e.role
FROM entry_text AS x JOIN entries AS e ON e.rowid = x.rowid
WHERE entry_text MATCH ?
ORDER BY x.rowid DESC LIMIT 20
```

### Match and transform text with regex

`introspect` supports RE2 patterns on every host. For example, find Git commands and extract the subcommand:

```sql
SELECT id, regexp_extract(command, '^git\s+(\S+)', 1) AS subcommand
FROM commands WHERE command REGEXP '^git\s+' ORDER BY id DESC LIMIT 20
```

- `text REGEXP pattern` searches anywhere in the text. Use `^` and `$` to anchor a match or `(?i)` for case-insensitive matching. Lookaround and pattern backreferences are unsupported.
- `regexp_extract(text, pattern[, group])` returns the first match (group 0 by default), or `NULL` for no match or an unmatched optional group.
- `regexp_replace(text, pattern, replacement)` replaces every match. Use `$0` for the whole match, `$1` for the first capture and `$$` for a literal dollar sign. The result is limited to 8,388,608 UTF-16 code units.

All three return `NULL` for `NULL` arguments. Patterns are limited to 4,096 UTF-16 code units. Bind patterns with `?` to avoid SQL quoting. Regex scans candidate rows; narrow large searches first with indexed filters or FTS5.

## Briefings and reminders

`briefing.md` in the trajectory directory answers a different question from `context.json`: **what does a human catching up need to know?** For substantial work, agents are asked to replace the briefing when the situation changes, including before waiting or finishing. Aim for about 100 words: the goal, what changed and how you know, the next step and anything blocked. A coordinator can summarize its team. For example:

> **Release checks passed.** Vega verified all 12 checks on staging. The release notes are ready.
>
> - **Waiting on you:** choose a release window and approve publication.
> - **Next:** Vega will publish the report. I’ll confirm the rollout and monitor errors.

Use a real request for a decision; writing a briefing doesn't notify anyone. Keep secrets and private reasoning out. This is an ordinary shared file, not an authenticated statement or a versioned log. It survives a local restart but isn't part of a portable database checkpoint. Nucleus renders Markdown as prose without loading images or running views. Use a regular UTF-8 file of at most 8192 bytes; missing, empty, invalid, oversized or symlinked files yield no briefing. Atomic replacement avoids showing partial edits.

At an existing model request, the host may append a maintenance reminder to the agent's `[host]` reading:

- **Briefing:** check for meaningful changes after 10 minutes or 16,000 tokens of estimated context growth since the first sample, last observed valid update or last reminder. A trim lowers the growth baseline.
- **Context:** consider pruning or checkpointing at each 64,000-token boundary and at 50%, 75% and 90% of the model window. Crossing several boundaries at once gives one prompt. A drop of more than 25% from the last nudge re-arms lower thresholds.

The host tracks these thresholds per agent until restart. Reminders don't wake idle agents, create transcript entries, send notifications or automatically rewrite either file. They’re hidden from the normal conversation but preserved in **What the model saw** for accurate reconstruction.

## Make a checkpoint you can resume from

Pick a boundary where the next action has changed: reproduction is complete, a candidate is frozen, a decision has arrived. Before trimming, put shared results somewhere the next person can find them. Then try this test: **If the next turn had only your note and the live workspace, could it tell which action would be a mistake?**

Here is Mira's side of the [export handoff](handoff.md) after asking for verification. This is a `checkpoint` model call, not a shell command or a portable backup.

```json op=browser:checkpoint
{
  "memory": "Task 42, task.md: fixture round trip only; no upload. I own the export. Candidate key revision 81 points to attempt-3/manifest.json. The old line-count test is invalid: a quoted field contains a newline. Sol is checking parsed rows, request 6123. Last snapshot cursor 94. No result verified yet. Read fresh state and check messages before waiting; reject a check for any other candidate.",
  "commitments": [
    "Compare report digests with current input and export before closing 42.",
    "Report the result and untested production importer to the human."
  ],
  "reset": true
}
```

Keep exact decision sources, outstanding request IDs, active claims, in-flight command IDs and the last useful evidence pointers when relevant. “Tests passed” is expensive to recover from if you have forgotten which test, which input or which exception. Don't paste the logs back into the summary. Checkpoint text is recorded durably, not a place for credentials.

- `reset:true` (the default) keeps the system message, inserts a user-role summary labeled as the agent's own memory and retains the current assistant tool batch. Later events append normally. A user-role checkpoint is **not** a new instruction from the human.
- `reset:false` records a version and its note without replacing the older stack. Use it to mark a decision you may need to reconstruct while the raw evidence is still useful. It doesn't free context.
- Both choices record the supplied memory, commitments and reset choice in `stack_versions.note`. Neither resolves a request, releases a claim, updates the task, arms a wait or changes another agent's context. Scripts cannot invoke this tool.

If the same assistant turn calls `checkpoint` and a tool that returns a huge diff, that diff can still appear in the next request. The retained batch keeps results paired with their calls. Finish the noisy work first; checkpoint in a later turn. Confirm the saved version and inspect the next request before assuming the trim worked.

## Understand the cut before editing by hand

A stack version contains messages and a transcript boundary, `base_seq`. The messages **stand for** history through that sequence; they needn't reproduce every entry. The host appends later entries when building a request. This explains three otherwise surprising behaviors:

| Operation | What the new version stands for | Consequence |
|---|---|---|
| Edit the file last published through sequence 90 | Your replacement through 90 | A peer message arriving at 91 during the edit survives. Don't copy it into the replacement too. |
| Reset at sequence 96 | System, summary and current batch through 96 | The result of the checkpoint call itself can arrive later with its call still present. |
| Human rewinds from head 110 to a message at 65 | Historical stack through 65, **based at 110** | Entries 66–110 stay in history but aren't automatically appended again. |

The host also retains dispatch readings. A stack version can already contain old readings; reconstruction interleaves later retained readings with entries. A sequence number is not a stack version ID, an inference ID or an array position.

### Edit only what you need

Use `context.json` when you want to keep the original wording of a decision, remove a large obsolete result or add an image for a capable model. Work from the **current** file, not a saved copy from yesterday. Avoid simultaneous editors. Parse it as JSON, transform complete messages, and replace the file in one rename from the same directory. Don't leave a partial write for the host to read.

A useful first step is an inventory without message contents. In an agent shell, set `STACK` to the absolute `context.json` path supplied by the host. This read-only command prints array position, role, approximate weight in serialized bytes and call IDs. Bytes are not tokens.

```sh runnable
node --input-type=module - "$STACK" <<'JS'
import { readFileSync } from 'node:fs';
const messages = JSON.parse(readFileSync(process.argv[2], 'utf8'));
for (const [i, m] of messages.entries()) {
  const blocks = Array.isArray(m.content) ? m.content : [];
  const calls = blocks.filter(b => b.type === 'toolCall').map(b => b.id);
  console.log(i, m.role, Buffer.byteLength(JSON.stringify(m)), m.toolCallId ?? calls.join(','));
}
JS
```

Keep the leading system message intact. Preserve metadata on retained messages. If an assistant called three tools together, keep the whole exchange or remove the whole exchange, not just the largest result. Never remove a call whose answer is still coming. Prefer an explicit summary over modifying historical tool output to look like evidence it never contained.

The [host validator](../src/stack.ts) checks an array of messages, a leading system role, block shapes, earlier calls for results, and estimated size including the later tail. These are local checks, not a guarantee that a provider accepts every arrangement.

| Role | `content` |
|---|---|
| `system` | String or array of text blocks |
| `user` | String or array of text and image blocks |
| `assistant` | Array of text, thinking or `toolCall` blocks |
| `toolResult` | Array of text or image blocks; message `toolCallId` must match an earlier call |

Text and thinking blocks carry a string `text` or `thinking` respectively. A `toolCall` needs string `id` and `name` plus an `arguments` object. For an image, add a block like this to a user content array, replacing the placeholder with actual base64 data:

```json
{"type":"image","data":"<base64>","mimeType":"image/png"}
```

Look for the host fact, not just a successful shell exit. A valid change creates an `edit` version. Invalid JSON, wrong shapes or excessive estimated size cause rejection and the host republishes the current stack. A provider rejection of an unproven edit can create a `rollback` version from known-good context plus subsequent events. A rate-limit retry need not undo the edit. These paths are exercised in the [stack](../test/stack.test.ts) and [checkpoint tests](../test/context-checkpoint.test.ts).

## Recover a missing fact without restoring the noise

Suppose the next agent doubts why line counting was abandoned. Use `introspect` with `params` bound to `?` in order. First find the relevant versions with the trajectory ID. Notes may include the complete checkpoint, so limit the preview.

```sql
SELECT id, base_seq, origin, substr(note, 1, 200) AS reason, created_at
FROM stack_versions
WHERE trajectory_id = ? AND origin IN ('edit', 'rollback')
ORDER BY id DESC LIMIT 10;
```

For one version ID, map the recorded dropped sequences back to exact evidence. This is an inventory of entries no longer carried as before, not a semantic diff: a summary can retain the conclusion while the original entry is listed as dropped.

```sql
SELECT t.seq, t.owner_id, t.entry_id, t.role, t.source
FROM dropped_entries d
JOIN stack_versions v ON v.id = d.stack_version_id
JOIN transcript t ON t.trajectory_id = v.trajectory_id AND t.seq = d.seq
WHERE v.id = ?
ORDER BY t.seq DESC LIMIT 30;
```

Narrow the search to tool exchanges with the trajectory ID and a sequence range. Retrieve only the relevant entry or inspect its result, then carry forward the conclusion and reference. An absent result is not proof that an external side effect didn't happen.

```sql
SELECT call_seq, call_entry_id, name, result_seq, is_error,
       substr(arguments, 1, 160) AS input_preview
FROM tool_calls
WHERE trajectory_id = ? AND call_seq BETWEEN ? AND ?
ORDER BY call_seq, call_id LIMIT 20;
```

For the original restriction, cite the human message rather than the checkpoint's paraphrase. For current files and permissions, verify again. Even a perfect historical reconstruction can be out of date.

## Inference records and readings

Before dispatch the host builds the stack, incorporates accepted workspace context and prepends a `[host]` line to the last message. It records a hash of the dispatched message array. **What the model saw** reconstructs that inference from its recorded inputs and checks the hash; a mismatch is refused rather than presented as exact. This is not a raw provider-wire capture. `inference_messages` alone does not perform this reconstruction. Later stack edits don't rewrite earlier requests.

Read only the newest host-supplied line as current. It reports inference number, model, context estimate and window, cumulative usage and cost, UTC time, trajectory and run elapsed times, applicable task and deadline information and Bash admission readings. Older lines can remain in the stack to preserve request prefixes. Removing them doesn't alter the durable readings or prevent new ones.

### Was shortening worth it?

Compare nearby inferences on the same model and effort. Use the trajectory ID as the parameter:

```sql
SELECT inference_id, model, effort, context_tokens, input_tokens,
       cache_read_tokens, cache_write_tokens, output_tokens, cost, seconds, stop_reason
FROM inference_readings WHERE trajectory_id = ?
ORDER BY inference_id DESC LIMIT 12;
```

A smaller stack can still cost more on the first turn after a rewrite if a cached prefix was lost. Compare a stretch of similar work, including the summary turn and any turns spent retrieving evidence. If one answer remains and the context fits, leaving it alone may be cheaper. If many turns will carry obsolete outputs or the model keeps choosing an old implementation, trim sooner. Unknown cost is not zero; `seconds` measures dispatch to recorded response, not total task time. See [task accounting](task-accounting.md) for scope.

## Diagnostics

If the context keeps growing while the work stands still, look for unnecessary wakeups before repeatedly summarizing. Call `stats` with `{"trajectory":"Mira"}` or omit the filter for all agents. Its `trajectories` rows include cumulative usage, recorded runs, peer and watcher wakes, no-tool runs and known costs. `tasks` includes status, children and closures, state revisions and unanswered requests. To inspect recent runs for one immutable ID:

```sql
SELECT r.id, r.started_at, r.ended_at, r.wake_ids,
       r.start_seq, r.end_seq, r.aborted, c.outcome
FROM coordination_runs r LEFT JOIN run_completions c ON c.run_id = r.id
WHERE r.trajectory_id = ? ORDER BY r.id DESC LIMIT 10;
```

A run can have several wake causes. Peer mail or task notices and watcher or command events may overlap. Quiet mail consumed during a busy run isn't itself an idle wake; a selective wait can resume on a host fact. Older history can contribute usage without recorded wake attribution. Interrupted runs, including those recovered after restart, aren't classified as completed no-tool runs. Missing historical outcomes aren't inferred. `runs` exposes completion history and a cursor without waking the agent.

A no-tool reply may be the decision everyone needed. Inspect the wake IDs and transcript before changing behavior. If every run just acknowledges progress, publish the progress in task state, keep FYIs passive and wait for the [specific result](process-substrate.md) that changes the next action.

## Model choice file

To change the target for later inferences, edit `model.json`, not `context.json`. Read `<state>/models.tsv` first: `model`, `context_window`, `input_price`, `output_price` are tab-separated, prices in USD per million tokens, blank if unavailable. This is the host's usable listing, not the entire catalog. Check the new window **before** switching to a smaller model.

```json
{"model":"provider/id","effort":null}
```

Both fields are required in the file. Substitute a usable full name, or a case-insensitive unique suffix. An empty model string selects the host default. Efforts are `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`; the host uses the nearest supported level. Effort strings are trimmed and case-normalized. Null or a trimmed empty effort inherits the [host default](cli-reference.md), not necessarily `off`.

The host checks the file at a turn boundary, canonicalizes a valid edit and records adoption. Invalid JSON, missing fields, wrong types or unknown choices restore the previous choice with a rejection fact. The browser's model settings can also set the target; omitted fields there select defaults, not a patch of the previous settings. No setting changes an in-flight request. Verify the actual model and effort in `inference_readings`.

## Rewind a conversation

To retry a line of thought on the same agent, a human can open a complete message's menu, choose **Rewind to here** and confirm. Choose the agent's own complete user message, delivered message or final assistant message, not an inherited fork entry or an incomplete tool batch. To keep both lines of investigation active, fork instead.

**Before confirming, check what has already happened.** If the discarded conversation sent a request, wrote a file or launched a job, the agent may be about to do it twice. Inspect files, mail, active commands and terminals. When duplicate effects would be unsafe, arrange an execution pause before rewinding and supply the missing constraints before resuming.

Rewind interrupts the running turn, releases a hold, cancels an active `select` and schedules continuation subject to task admission. In-flight tools can be cancelled; background work and terminals can continue. Previously delivered mail isn't replayed. Task state, completed effects, other agents and historical evidence remain. The new `edit` version has a `context_rewind` note naming the cut; provider rollback cannot cross it. See the [rewind tests](../test/rewind.test.ts) for the surviving file, cancelled foreground command and paused restart cases, and [context implementation](../src/context.ts) for the version boundaries.

---

[Field guide](README.md) · [Handoff guide](handoff.md)
