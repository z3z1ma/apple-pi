## file

These fixtures use only an injected connector, never the operator's Microsoft account. Route responses by method: a catch-all chat-list response also answers mention searches with chat rows, creating an unrelated invalid-message failure on retry. The mixed-message test checks the desk's classification, excerpts, links and conversation identities. An unlisted chat is not proof of a non-DM: the test repairs discovery and resumes the returned cursor to verify that the message was retained. Timestamp-cursor coverage is an upgrade boundary, not a requirement for the new cursor's internal shape.
Why: replay is safe only because the activity store deduplicates message ids; excluding all messages at a timestamp would also exclude a previously unseen message at that boundary.
Coupled: components/session-state/src/teams-activity.ts, components/session-state/tests/teams-progress.test.ts
Verify: components/session-state/tests/teams-activity.test.ts
