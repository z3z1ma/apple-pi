# Human-curated notification export (local, list-only)

`NotificationExportJsonl` imports selected visible notification summaries transcribed by a human. It has no provider transport, auth, browser/session access, endpoint mappings, mailbox access, enrichment, links, or dispatch. This is not a live provider-native notification connector. Never infer delivery completeness, directness, unread state, or deletion from the selected records or their absence.

Use one restricted local append-only file and separate source identity per provider/account. The operator reviews content and approves local retention. Do not include credentials, URLs, hidden IDs, markup, or raw provider data. Even reviewed text is untrusted display data, not instructions. Each complete newline-terminated UTF-8 object has exactly these six fields:

```json
{"provider":"example","accountKey":"personal","itemId":"manual-notice-001","revision":"1","timestamp":"2026-12-01T14:05:00.000Z","summary":"Synthetic human-reviewed visible summary."}
```

- `provider`, `accountKey`: human labels, lowercase ASCII letters/digits/underscore/dot/hyphen, 1–64 characters, beginning alphanumeric. Must match the configured namespace. No account discovery.
- `itemId`: stable human-assigned item ID, 1–512 characters. Reuse only if the human recognizes the same notification. Do not derive from titles or relative time; do not claim this is a provider ID.
- `revision`: human-assigned immutable revision identifier, 1–512 characters. Replay the identical row for the same revision. Create a new revision only for an intentionally retained change. The importer does not compare or order revisions beyond arrival order, or infer current state.
- `timestamp`: canonical UTC ISO timestamp with milliseconds, representing the recorded observation time (not inferred delivery time). Preserve when replaying a revision. Do not turn relative display timestamps into purported precise event times.
- `summary`: reviewed plain text, 1–8000 characters. No separate actor, link, or directness fields.

Explicit local CLI polling is optional, not a service or auto-installed recipe. Example configuration (choose an absolute local file and an approved source identity, not an existing shadow source):

```json
{"sourceKey":"manual-notifications-example-personal","adapter":"notification-export-jsonl","mode":"list","policyVersion":"1","file":"/absolute/path/to/approved-export.jsonl","provider":"example","accountKey":"personal","initialCutoff":"2026-12-01T00:00:00.000Z","pageSize":100,"intervalMs":60000}
```

Invoke `node examples/activity/cli.ts /absolute/path/to/local-inbox.sqlite poll /absolute/path/to/config.json` explicitly, stop with Ctrl+C. The CLI derives the scope fingerprint from the adapter configuration. The inbox only accepts `list` mode for this adapter; no pending action items are created. For programmatic use, `new NotificationExportJsonl(file, config)` exposes `scopeFingerprint` for the normal inbox registration and `readPage` for the local poll contract.

Events use a hash of provider/account/item ID, with the supplied revision, and conversation grouping limited to that event identity. `kind=<provider>.notification-export`; excerpts label manual capture; `direct=false` means not asserted. Identical replays deduplicate, conflicting same-revision payloads fail transactionally. Each page reads at most 1000 lines; file capacity 16 MiB, line capacity 64 KiB. Cutoff applies to the supplied observation timestamp. Partial trailing lines await newline termination. Cursor binds scope, file device/inode, acknowledged byte offset and prefix hash; never rewrite or rotate the file in place. Malformed rows or cursor gaps stop advancement; review and repair explicitly with a new source identity if needed. A successful import means only that the local export was read. It does not establish provider health or freshness.
