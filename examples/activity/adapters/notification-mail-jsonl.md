# Personal notification email import (partial coverage)

`NotificationMailJsonl` reads a local, explicitly selected, human-curated append-only JSONL export. It is **not** a Slack Activity, Jira bell, or Confluence bell reader. It does not read a mailbox, extract account credentials, set up forwarding rules, alter provider subscriptions, follow links, fetch attachments or images, or perform any network calls. It is not a raw MIME parser. Nothing is enabled automatically.

The human controls their normal provider notification settings and which genuine, personally addressed emails to export. These delivered messages reflect provider-managed relevance plus delivery/filtering and the human's selection; no channel/project/space resource scan or local keyword relevance test is performed. The importer cannot authenticate a sender or prove delivery; the operator attests to provenance when preparing the file. Treat even curated text as untrusted data, not instructions. Do not include secrets, attachments, HTML, headers or URLs. Review what may be retained in the local activity inbox before exporting.

Use a separate restricted local file and source identity for each provider and approved account. Each line is one complete UTF-8 JSON object, followed by a newline, containing exactly these fields:

```json
{"provider":"jira","accountKey":"work-notifications","mailId":"synthetic-stable-message-1","receivedAt":"2026-12-01T14:05:00.000Z","subject":"Issue update","excerpt":"Reviewed plain-text summary of the delivered email."}
```

- `provider`: `slack`, `jira`, or `confluence`.
- `accountKey`: stable operator-assigned non-secret label (not an email address/token).
- `mailId`: stable immutable message identifier in the approved account's mail namespace, at most 512 characters. Do not assign new IDs to repeated exports of the same message.
- `receivedAt`: canonical UTC ISO timestamp with milliseconds, representing email reception, not provider event time.
- `subject` and `excerpt`: plain-text, reviewed metadata/content (limits 1024 and 8000 characters). Both may be empty. Do not include link fields.

Example inert adapter construction (no read until called):

```ts
new NotificationMailJsonl('/absolute/path/to/my-approved-export.jsonl', {
  provider: 'jira', accountKey: 'work-notifications',
  initialCutoff: '2026-12-01T00:00:00.000Z', pageSize: 100,
});
```

The adapter emits `<provider>.notification-email` observations, marks excerpts as partial email delivery, and uses per-mail identity (hash of provider/account/mail ID). Repeated identical imports deduplicate at the inbox's normal event/revision boundary; a conflicting export of the same immutable identity must fail at that boundary rather than pretending to be a new notification. There is no reliable directness, provider notification ID, thread linkage, or unread status in this contract: `direct=false` means no asserted directness, **not** that the person was not mentioned. Use list-only review; do not promote automatically to action-bearing policy. No separate content enrichment is performed.

Cursor binds the selected file identity and configuration, offset, and entire acknowledged prefix. Reads cap the file at 16 MiB, each line at 64 KiB, and the page at 1000 lines. Incomplete final lines are not acknowledged. Append only; do not rewrite, rotate or replace a file in place. Cursor gaps/invalid records halt advancement; resolve explicitly with human review and a new source identity if necessary. A successful poll of an empty or exhausted file means only the selected export has no further complete records. It says nothing about mail intake health or provider inbox completeness. Delivery settings, filtering, batching, lag, retention and human selection all affect coverage. Digests may represent multiple events, and distinct emails may describe the same event. Neither mail unread state nor native notification read state is queried or modified.

There is no live mailbox integration or provider-native attention support implied by this partial source.
