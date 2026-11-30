## file

Projection only: no network, persistence or cursor advancement. EventContext supplies stable account/organization/project/item identity, a fixed inclusive event window and presentation metadata. A replay must produce the same service event key even after a rename. direct is only an assignment to this identity, a canonical structured/Markdown/HTML mention, or a dated ReviewersUpdate request naming this identity. VoteUpdate and ReviewersUpdate actor IDs may reference the thread identities dictionary. Own actions are excluded by action actor, not PR author. Build failures are passed in from an authoritative Build API result; arbitrary external checks remain check_failed.

Edited work mentions use modification time, modifier and comment version so an ordinary comment edited to address the operator can be triaged. Each observed addressed version can notify once; this does not reconstruct unseen intermediate edits. PR mention edits use lastContentUpdatedDate; the API does not identify an independent editor, so author filtering applies. Only action dates inside the supplied window are emitted; no date is used as a global scan checkpoint.

Why: the same immutable event may be replayed after a rename or under another account; the projection's identity and directness rules must survive the reader's pagination changes. Tests exercise these rules through readAdo so a correct isolated projection cannot mask broken discovery or persistence wiring.
Coupled: components/session-state/src/ado-activity.ts, components/session-state/src/activity.ts
Verify: components/session-state/tests/ado-activity.test.ts, components/session-state/tests/ado-feed-regression.test.ts
