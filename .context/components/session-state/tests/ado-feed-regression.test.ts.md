## file

These tests assert persisted activity through readAdo and ActivityPoller, not the private cursor schema or projection helpers. The fake service must apply the emitted query's assignment and author/reviewer predicates and honor tuple, offset and continuation parameters. It must not independently advance discovery on each request. Unknown request paths fail instead of returning a successful empty page.
Why: a fixture-owned skip counter previously made a later-page test green even though production replayed the same prefix indefinitely. Unconditionally filtering unassigned records inside the fake would likewise make the v1 assignment-scope test pass if production accidentally removed that predicate. Stored rows, directness, errors and replay counts are the assertions; endpoint traces and event-key spelling are not user outcomes.
Coupled: components/session-state/src/ado-activity.ts, components/session-state/src/activity-poller.ts, components/session-state/src/activity.ts
Verify: components/session-state/tests/ado-feed-regression.test.ts
