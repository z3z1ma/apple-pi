# Undertaking

**What would we have to reconsider if this measurement changed?** Keep the measurement, the conclusions that depend on it and the objections to them separately addressable. An agent can pick up one investigation without taking on the whole plan. A human can inspect the same evidence, compare versions and ask the team to change course.

Use this when several lines of work share assumptions or an outcome. For a one-off question, ordinary mail or a single observation may be enough. There’s no setup record, scheduler or required sequence.

## Join an effort

Run from `examples/advanced` in an Apple Pi agent shell. Replace task `42` and the illustrative refs with the ones in your workspace. Calls run **as you**.

```sh
undertake() { apple-pi run use.mjs undertaking "$@"; }
undertake '{"task":42}'
undertake '{"task":42,"action":"inspect","ref":"state:task:42/undertaking/cutover@92"}'
undertake '{"task":42,"action":"open"}'
```

- Default `read` gives the task, attention counts and up to 16 records. It reserves space for intent, unresolved choices, interrupted claims, changed inputs, dissent and available work. It surfaces headlines, **not judgments of truth**. Pass `kind`, `limit` (1–100) or `offset`; `next` is a complete request for another page. Order can change between reads. Long lists show three refs and an omitted count.
- `inspect` takes an exact record ref, including a historical one, or the current revision of a task decision. It returns the full record, its current address (`null` if no valid head) and direct citing work across tasks. Consumer lookup is a separate live query; a consumer’s `current` is meaningful only for state. Use `pi.state({ref})` for other apps’ state, `pi.task({action:"results",id:42})` for task outcomes and `pi.elicit({get:id})` for a decision’s full history.
- `open` writes `instruments/undertaking.html` in an open task. It embeds the shared reader, so don’t copy the raw template. A matching file is reused. If the file differs, preserve it and choose another name with `"page":"review"`. **Brief** groups work by what needs attention. **History** shows the latest 500 publication events. **Team** connects participants and other authors to published work and shows the direct task subtotal. Select evidence to compare versions, trace consumers or draft a request to revisit or preserve a conclusion. Check the audience in the composer (it may include task recipients); only the human sends. The page never takes over claims, changes task state or answers decisions. **Review changes** compares incoming work to the last review in this session, not a persistent read position.

## Follow a change through a plan

This example creates real records. Run it only in a suitable scratch task; supply its number instead of `42`. No actual cutover or replay occurs.

```sh
apple-pi run - 42 <<'TS'
import { main } from './undertaking/app.mjs'
const task = Number(process.argv[2])
const publish = (kind, id, title, extra = {}) => main(pi, {task, action:'publish', kind, id, title, ...extra})
const replay = await publish('experiment', 'replay', 'Clean shutdown preserved order in 32 replays')
const plan = await publish('plan', 'cutover', 'Try a switch without downtime', {refs:[replay.ref]})
await publish('dissent', 'interruption', 'A clean shutdown does not test interruption', {target:plan.ref})
await publish('experiment', 'replay', 'Interrupted writes arrived out of order in 2 of 32 replays', {expected:replay.ref})
console.log(JSON.stringify(await main(pi, {task, action:'inspect', ref:plan.ref}), null, 2))
TS
```

The original plan now has both `dissent` and `changed`. Inspect the old and new inputs before revising it. An objection stays attached to the exact version it challenges; it isn’t silently relabelled as a judgment about a new version.

**Publishing.** Choose a stable `id` (1–80 lowercase letters, digits or hyphens; start with a letter or digit), `kind` and descriptive `title` (≤300 characters). Optional `body` holds the reasoning or limits (≤12,000 characters, subject to the host’s 16 KiB JSON limit). Keep longer material in files and cite it. Kinds are `intent`, `plan`, `finding`, `experiment`, `question`, `resource`, `opportunity` and `dissent`. Publish another plan to propose a different decomposition, or a resource with refs to a reproducer or instrument. A question is an unknown, not a prompt to a human.

- Create by default. To revise, send **all** fields again, the same id and kind, and `expected` equal to the exact ref you inspected. An unchanged replacement can return the same ref. On conflict, inspect before resubmitting. If the response was lost, check the head before retrying.
- `refs` are the inputs you relied on. Cite exact state revisions (for example, `state:task:42/log@81` or `state:workspace/limit@51`) or `decision:N@R`, not moving names. Other host references, including observations and files, are also accepted. Inputs can come from any scope. The app follows explicit state, observation, run, task outcome and decision-revision citations. A version citing its own predecessor carries forward the predecessor’s evidence without requiring both versions to be current.
- `pins` are additional citations deliberately used as history. They don’t track changes along that path. For example, use a pin to retain an older baseline for comparison. A `dissent` also requires a separate `target` (exact state or decision revision), a historical citation, not a dependency. Only its author should revise it. Don’t repeat an input across these fields.
- The app refuses stale tracked evidence. It sends the exact tracked state and question revisions to the host as the transaction’s `expected` array. The entry inside that transaction separately checks the prior revision of the record being written. If more than 128 inputs need guarding, the write fails rather than silently dropping any. Guards don’t check a file’s contents, changing URLs, external effects, a decision’s status or the correctness of evidence. `changed` names a prior input and `now` (null for removal, cancellation or a missing revision); `pending` is not authorization.

## Take one investigation

```sh
undertake '{"task":42,"action":"publish","kind":"opportunity","id":"rollback","title":"Replay a rollback with interrupted writes","body":"Return a minimal trace or report the limits of the test."}'
undertake '{"task":42,"action":"claim","ref":"state:task:42/undertaking/rollback@101"}'
undertake '{"task":42,"action":"finish","ref":"state:task:42/undertaking/rollback@102","refs":["state:task:42/undertaking/trace@103"],"reason":"Reproduced on the third retry."}'
```

Use the **open** ref to claim; only one concurrent claimant can replace it. Use the **claimed** ref to finish with new result refs. If the result itself cites the assignment, put the assignment in `pins` so that finishing won’t immediately invalidate it. Reporting a result isn’t acceptance or proof of success. Revising a finished opportunity reopens it. Leave room for transitions: a new request can carry up to 126 inputs and 12 KiB of JSON.

- To hand back a claim, use `{"task":42,"action":"release","ref":"state:task:42/undertaking/rollback@102","reason":"The failing client is unavailable."}`. A release still works when inputs are stale. Revise the open request before anyone claims it again.
- If the claimant is **held or retired**, another agent may explicitly `recover` with the same fields. Idle, waiting and disconnected do not establish abandonment. Check for partial work first. Recovery checks the owner’s status at read time; a hold may later lift. Only the claim revision is atomically guarded. Old claimants cannot finish a superseded claim through this app. Nothing cancels other processes or fences external side effects.

## Decisions, not simulated approvals

Ask with the host’s `elicit` tool, including `task` and evidence `refs` when appropriate. `read` shows actual task decisions (`kind:"decision"` filter). A question revision identifies what was asked; **only the host’s submitted answer** settles it. Pending and cancelled questions, agent opinions and proposed answers are not approvals. Revisions and cancellations are visible on tracked consumers. A `revisited` update links a successor question without rewriting the earlier answer. Inspect the successor before acting.

## Build a different reading

The data is ordinary shared state under `undertaking/<id>` in the task’s scope (for example, `task:42`). Inspect `state_current`, `state_events`, `work_citations` and `state_revisions` with `introspect`. The app and page share [read.mjs](read.mjs); [write.mjs](write.mjs) implements the conventions. Host `changed_by` identifies the writer. State is shared, not an access-control boundary; direct edits can break conventions. No operation or service runs in the background.

[checks.mjs](checks.mjs) is for scripts that need a rule or a wait, without adopting the rest of the app:

```sh
apple-pi run - 42 <<'TS'
import { inspect, guard } from './undertaking/checks.mjs'
const task = Number(process.argv[2])
const result = await inspect(pi, {task, key:'undertaking/rollback', match:{phase:'finished'}})
if (result.status === 'ready') console.log(guard(result))
else console.log(result)
TS
```

A head alone requires `review`. Use `use:exactRef` to accept a reviewed revision or `match` to require exact values for specified top-level fields. `{pin:exactRef}` opts out of tracking. `guard(...readings)` refuses unavailable, unreviewed, mismatched or changed readings. Spread its `refs` and, for tracked inputs, `expected` into a host `record`, `state` or task close **after** reasoning about those readings; don’t fetch a fresh set to guard an old conclusion. If the host returns `applied:false`, recheck `conflicts` before trying again.

For an advisory threshold, import `vote` and `quorum` from the same module. Each participant calls `await vote(pi, task, proposalRef, 'accept')` or `'object'` on one exact state revision. Wait with `await pi.select({events:[quorum(task, proposalRef, 2)], timeout_ms:60000})` and inspect the wake reason. The query counts distinct attributed agents’ latest acceptances for that revision, not people or independent verification. It can change immediately after waking.
