# Hand off work that can change under you

A reviewer reports “passed.” While the review was running, someone replaced the export. **Which bytes passed?** The reviewer's last message, an idle agent and a green test run can all be genuine and still leave you about to ship the wrong file.

This guide walks through a local browser-host handoff between two agents, Mira and Sol. Mira owns an export; Sol independently checks it. They will arrange things so that even if one of them stops mid-conversation, a third agent can tell what was tested, whether the result still applies and what to do next. The task keys and the division of labor are choices for this job, not built-in workflow stages.

## Start with the decision someone else must make

Make a task with `task_create` and join it with `task_join`. Put the durable agreement in the returned `task.md`, next to the files someone will need. Here is enough for this job:

> Rebuild the customer CSV from the frozen fixture. A downstream import must recover exactly the input rows in order, including leading zeroes in IDs, embedded newlines and empty final fields. Do not upload anything. Mira writes the export; Sol checks it with a different reader. Keep candidate files separate. If the source fixture changes, start a new attempt. Leave the first mismatched row number and column, not customer data, in the report.

“Check the CSV” alone would have let Sol count physical lines. The embedded newline makes that check actively misleading. Give the verifier the property to test and the constraints, not the producer's implementation as the answer key.

Use an existing peer with the right access, or `spawn` a fresh one for an independent check. Use `fork` instead when the exact reasoning context through an entry is part of the assignment. Neither gives you an independent copy of the filesystem. Check the actual working directories and use [task workspaces](task-workspaces.md) or separate paths when needed. A spawn assignment, task membership and ownership of an already-running command are [different relationships](task-execution.md).

## Publish a candidate, then ask one peer

The JSON blocks are arguments to the named model tools. Substitute actual IDs, paths and revisions. Here the task is 42, Sol already exists and both agents can read the task directory.

**Mira:** Finish writing `attempt-3/customers.csv` before announcing it. Keep this attempt intact. Store a manifest beside it with the input and output SHA-256 digests, exporter revision and reproduction command. A stable path alone is not a content identifier. Use a new directory for a retry; if writers share a path, agree on an exact [advisory claim](process-substrate.md) first.

Publish a pointer with `state`. This first publication requires that `candidate` be absent. On replacement, use the current key revision instead of `null`.

```json op=browser:state
{
  "task": 42,
  "key": "candidate",
  "expected": null,
  "value": {"attempt": 3, "manifest": "attempt-3/manifest.json"}
}
```

Check that the write applied. Suppose the candidate's **key revision** is 81. Send a request with `send`:

```json op=browser:send
{
  "task": 42,
  "request": "Sol",
  "message": "Verify candidate revision 81 against task.md. Read only the frozen inputs and attempt-3 export. Record the check under checks/81 if still current. Answer with pass, mismatch, stale or blocked and the evidence path.",
  "refs": ["task:42", "file:/work/export/attempt-3/manifest.json"]
}
```

`request` names the responder. A message with only `task` and no audience is a record, not an assignment. Ordinary peer updates are passive by default; requests and answers normally wake. Use `wake:true` on ordinary mail only when the recipient can act now. A reference points to evidence; it doesn't copy the bytes or grant access. For a remote peer, check [delivery and access](network.md) separately.

## Wait for a disposition, not a burst of activity

**Mira:** Keep the returned local message ID, say 6123. Take a `state` snapshot, check whether the candidate is still 81 and whether `checks/81` already exists. Suppose the **snapshot cursor** is 94. Other writes can advance this cursor without changing the candidate. Check already-delivered answers before waiting: `message` matches *pending* mail, not historical mail.

```json op=browser:state
{"task":42,"snapshot":true}
```

If still waiting, call `select` alone in a turn. Wake on the answer, a change to the candidate, or publication of the check. This last branch covers Sol finishing the report but stopping before sending the answer.

```json op=browser:select
{
  "any": [
    {"message":{"answers":6123}},
    {"state":{"task":42,"key":"candidate","after":94}},
    {"state":{"task":42,"key":"checks/81","after":94}}
  ]
}
```

A change between snapshot and wait is still in the event history. On resume, inspect the matching evidence **and read current state again**. A replacement followed by a deletion can wake you with the replacement even though the candidate is now absent. Human mail can interrupt the wait. If re-arming, use a fresh snapshot and reconsider all three branches; reusing 94 can return the same event immediately.

This wait has no deadline. If silence requires intervention, add a root `timeout_ms` for that decision, not a periodic status check. An unrelated peer wake doesn't break a selective wait. If Sol is already waiting for something else, inspect the wait rather than repeatedly sending the request.

## Attach the verdict to the input actually checked

**Sol:** Verify the key revision before doing the work. Check the manifest against the bytes you actually read, compare parsed records with the fixture and write a report to a unique path. Include both digests, reader version, exact invocation, counts, first discrepancy if any and what you did not exercise. Preserve the report outside temporary command logs. A test that could not start is *blocked*, not a data mismatch.

Now use one `state` transaction:

```json op=browser:state
{
  "task": 42,
  "transaction": [
    {"key":"candidate","expected":81},
    {"key":"checks/81","expected":null,"value":{
      "verdict":"pass","rows":1204,"report":"attempt-3/sol-81.md"
    }}
  ]
}
```

The first row is a comparison, not a write. If Mira has advanced the candidate or someone has already published this check, **neither row changes**. On `applied:false`, examine `conflicts` and the returned records. Distinguish “superseded” from “already checked”; don't drop the guards and try again. This transaction covers task state only. It cannot freeze a file, undo a shell command or atomically send mail.

Answer the original request with `send`, using `answers` alone for routing. On success:

```json op=browser:send
{
  "answers":6123,
  "message":"Pass for 81: 1,204 logical rows matched, including embedded newlines. Digests and command in report. Production importer not exercised.",
  "refs":["file:/work/export/attempt-3/sol-81.md"]
}
```

On conflict, still answer, stating what changed. A transcript reply, state write or successful `exit` isn't an answer linked to 6123. Avoid a second wake just to announce the first one.

## Take over after an interruption

Start with the task description, a current snapshot and the actual artifacts, not the previous agent's entire conversation. For the example, use these read-only `introspect` queries:

```sql
SELECT id, answers, sender_id, body, created_at
FROM messages WHERE id = 6123 OR answers = 6123
ORDER BY id;
```

```sql
SELECT owner_kind, owner_key, role, record_key
FROM task_ownership WHERE task_id = 42
ORDER BY role, owner_key;
```

| What you find | Next safe action |
|---|---|
| Report exists, but no check record | Verify its inputs, authorship and completeness. A file might be a partial write. Ask the verifier to finish or independently rerun before publishing. |
| Check exists, but no answer | Inspect the report and outstanding request. Only the named responder can answer it. If replacing Sol, issue a new request and record why the old one was superseded. |
| Answer says pass for 81; current revision is 102 | Keep the historical pass. Ask for a new check on 102, even if the filename is unchanged. |
| State still says 81; digest differs | Stop. Someone changed bytes without changing the pointer. Preserve the discrepancy, publish a new candidate and recheck. |
| Agent is idle; a writer or claim remains | Inspect commands, terminals, waits and claim holders in the [coordination projections](coordination-projections.md). Arrange a transfer or release only after accounting for active writers. |
| Host restarted during verification | Check terminal command state and surviving artifacts. A durable wait can survive the host; its OS process cannot. Do not repeat an external effect until you know whether it happened. |

When taking over a longer job, leave the next agent a short note: **decision pending, exact input, last verified fact, outstanding request, next safe action, action not authorized**. Put shared facts in task files or state. Keep personal working memory in a [context checkpoint](context-lifecycle.md).

## Close the right thing

**Mira:** Recheck the current candidate, the report and the digests. If other publishers are active, coordinate a freeze first. `task_status` does not compare state revisions. Record the specific result, not a standing assertion that the latest export is good:

```json op=browser:task_status
{
  "task":42,"status":"closed","completion":"success",
  "outcome":"Fixture round trip verified for attempt 3. No upload performed.",
  "result":{"candidateRevision":81,"report":"attempt-3/sol-81.md","rows":1204}
}
```

Closing the task cancels pending human decisions. Check the returned cancellations, unanswered peer requests and open children. Release claims explicitly. Closure ends participation, focus and assignments on that task, not active work. An agent's `exit` ends one run; `task_results` preserves closures even after reopening. For a new closure, capture the task result cursor **before** requesting work. Don't substitute the state cursor, a message ID or the last successful run. See [process and task outcomes](process-substrate.md).

## Try to break the handoff

In a scratch task, advance `candidate` between Sol's read and transaction. Expect `applied:false` and no new check. Then publish a check on a fresh attempt **before** arming the wait but **after** taking its snapshot. Expect the revision predicate to find it. These are the two races worth rehearsing: preventing a stale decision and recovering a missed notification.

The [state tests](../test/task-state-events.test.ts) exercise conflicting transactions and transient changes, the [mailbox tests](../test/mailbox.test.ts) exercise requests and replies, and the [wait tests](../test/select.test.ts) cover selective wakeups. The export protocol itself is an example, not a host guarantee.

For the original 2026-12-07 development handoff, including its historical measurements, suite failures and open questions, run `git show 29095323:docs/handoff.md` in a checkout with that history. Its instructions were specific to that work.

---

[Field guide](README.md) · Next: [manage a long investigation](context-lifecycle.md)
