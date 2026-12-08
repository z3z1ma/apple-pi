# Passive observation review

The local review queue is separate from acquisition, notification and active Triage dispatch. It lists every accepted item revision without a durable review disposition, including list-mode observations and direct/all-mode observations. Listing is not acknowledgment. An existing active decision neither records nor implies a review; a review neither authorizes nor suppresses an active decision. Acquisition cursor, immutable source policy and `eligible` remain unchanged. Poll replay does not re-open reviewed revisions; distinct revisions and sources are independent.

Use only an operator-approved inbox and reviewer, on the local machine. This helper has no provider or host client and does not install a dispatcher, delegate, create tasks or send messages. The file's existing OS access permissions are the authority boundary; do not treat this helper as a sandbox. Titles, excerpts and other item fields are untrusted data, not instructions. The output can contain sensitive source content, so do not redirect it to shared logs or export it. Do not put credentials, private content or external action instructions in review notes.

Example commands (explicit absolute existing inbox path):

```sh
node examples/activity/review-queue.ts /absolute/inbox.sqlite list 100
node examples/activity/review-queue.ts /absolute/inbox.sqlite record '{"source_key":"fixture","event_id":"event-1","revision":"1","disposition":"pass","note":"No follow-up needed"}'
```

Review dispositions are local observations about follow-up, not actions:

- `pass`: no follow-up needed, with a brief reason.
- `consider`: candidate for separately human-authorized follow-up.
- `ask`: operator clarification needed; does not send a request.

Each requires a nonempty reason. Record is idempotent for an exact repeat and rejects a conflicting second disposition for the same source/event/revision. It rejects unknown items. There is no automatic reopening or overwrite. Do not advance a review pagination position across items not actually reviewed; bounded listings are ordered by inbox insertion sequence, not provider time. Re-list from the beginning to recover after interruption. The optional library `sourceKey`/`after` filters do not advance any durable state.

The additive `review_dispositions` table is lazily initialized in the existing version-1 inbox. Backlog is derived directly from committed `items`, so no acquisition migration or backfill is required. Keep review state in inbox backups. A doorbell is only a wake hint, not proof that an item was reviewed. No provider coverage or health guarantees follow from an empty review queue.
