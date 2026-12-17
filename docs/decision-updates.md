# Following a decision after it is made

Use `decision_update` when new evidence changes what people should know about an [answered decision](elicitation.md) or a completed historical consultation. This is an agent report, not an amendment to the answer. It does not reopen the question, assign work or send a notification. Send a message separately if someone needs to act.

For example, a trajectory that tested a rollout can report an outcome:

```json op=browser:decision_update
{
  "decision": "decision:3",
  "kind": "outcome",
  "body": "The pilot met its latency target in both regions.",
  "refs": ["observation:18", "entry:Mira/9cc7"]
}
```

Use `implementation` for what shipped, `concern` for a risk or objection, and `outcome` for an observed result. To revisit a decision, first ask the new question, then link the two records:

```json op=browser:decision_update
{
  "decision": "decision:3",
  "kind": "revisited",
  "body": "The cost estimate changed. The new question covers a smaller rollout.",
  "refs": ["message:41"],
  "successor": "decision:7"
}
```

Only `revisited` takes a `successor`, and it requires one. The successor must exist, be different and not be cancelled; it can still be pending. `decision:3` addresses the same record as `elicitation:3`. For a historical consultation, use the consultation reference rather than its linked elicitation. Every update needs a nonblank body (up to 12,000 characters) and 1–32 evidence references (up to 500 characters each). As with `observe`, a reference records a citation, not verification of its contents.

## Reading the record

Open a decision in history to see the updates in recording order, including the reporting trajectory, time and evidence. Expand a successor to check its title and current status. Searching the decision history also matches update text. `GET /api/decisions/elicitation/3` or `GET /api/decisions/consultation/2` includes an `updates` array when reports exist. History rows contain only the update count, not the reports.

The tool returns an `observation:<id>` reference. The host records the observation, its `about` and `cites` links and its decision metadata together. Existing observation and link watches apply. For example, use `introspect` with this query to read a decision's reports:

```sql
SELECT u.kind, a.name, o.created_at, o.body, o.refs, u.successor
FROM decision_updates u
JOIN observations o ON o.id = u.observation_id
JOIN trajectories a ON a.id = o.author_id
WHERE u.decision = 'elicitation:3'
ORDER BY o.id
```
