## file

Migration56 adds nullable sessions.origin, the JSON origin fact (culture, place, pronouns) a current bridge reports from the session-title entry. Existing people stay null: their names came from mixed lists and have no recorded culture, so none is guessed. Migration55 adds schedules.task, task_snoozes and task_notices for task check-ins and the stuck-work digest. Keep both in historical-schema.ts's rewind list.

Migration54 adds incorporated (default zero for new rows), closing_generation and incarnation interactive metadata. It marks every pre-existing sessions row incorporated, including sleeping roots, reports and pre-migration admissions. It creates no closing intent and never classifies an existing incarnation's old quit as a new close. Keep all physical columns in historical-schema.ts's rewind list. Existing bridges remain admitted; missing interactive metadata does not authorize uncertain quit-based dissolution.
Coupled: components/session-state/src/organization-lifetime.ts, components/session-state/src/bridge.ts
Verify: components/session-state/tests/organization-lifetime.test.ts, components/session-state/tests/event-index.test.ts

Migration53 adds nullable review_attempts.fork_offset. Existing worker attempts retain null: their inherited-history boundary is unknown and their logs are withheld rather than guessed. A new fork bridge reports the offset of its identity-bound transcript marker. Keep the physical column in historical-schema.ts's rewind list; earlier migrations stay unchanged.
Coupled: components/session-state/src/program-fork.ts, components/session-state/src/protocol.ts, components/session-state/src/review-read.ts
Verify: components/session-state/tests/event-index.test.ts, components/session-state/tests/review-workers.test.ts

Reviewer metadata is a forward-only review_attempts addition: historical attempts default to temp (all launches before worker pools were temps). New worker records retain the original person/name independently from the disposable attempt person; fork_file is its read-only source, not a cleanup target. The historical-schema rewind helper removes both physical columns before replaying earlier versions.
Verify: components/session-state/tests/review-workers.test.ts, components/session-state/tests/event-index.test.ts

Migration array index i advances user_version i to i + 1; shipped entries stay immutable and schema changes append a new entry. Transcript `at` records entry time, while `observed_at` records first runtime indexing. Bound command incarnations remain separate from delivery incarnations: bound mail cannot wait for a replacement process. Role title and nullable manages snapshots let query-only views render without loading the role catalog. Program creation ancestry is separate from reporting ancestry. Historical subagent attention cleanup reflects the parent receiving the result rather than operator attention.
Why: these persisted meanings cannot be inferred from today's column names or reconstructed from current process and catalog state.

Focus spans are written by work_focus triggers so every focus mutation participates. Reconstructed spans come from runtime startup replay of earlier work changes, not original observation. The legacy task opening backfill uses first recorded assignment, and archived_at means closure time independently of bundle movement.
Why: historical reconstruction and current writer facts have different provenance; filesystem location is not task lifecycle time.

Communication capability adds metadata/following and commands.result to the existing stores. Legacy participant cursors, explicit invitation flags and conversation kinds remain recorded facts; existing channel rows receive structural type/scope, while topic scope is recorded on creation. Result persistence is the existing command journal's original effect/page, not another outbox or memory store. The query capability check reads this migration marker, and new versioned command kinds fail on an older daemon.
Coupled: components/session-state/src/communication.ts, components/session-state/src/runtime.ts
Verify: components/session-state/tests/communication-core.test.ts

Forward migrations preserve recorded provenance. The link-origin migration leaves existing links' organization null rather than deriving a historical origin from today's tree; the links reader uses surviving evidence for legacy resolution and explicitly reports unknown ownership when none remains. New links write their organization with their endpoints and recorder in one insert.
Why: a discarded temporary peer can leave artifact-only links with no surviving ownership evidence. Guessing an origin during migration would turn missing history into authorization.
Migration tests reconstruct a particular historical physical schema and pin its actual user_version (24 before task lifecycle columns, 26 before link origins), rather than subtracting from the latest version.
Why: adding a migration otherwise advances the fixture's claimed version without changing its tables, silently skipping the backfill the test intends to exercise.
The participation migration (physical version27 to28) seeds surviving participant rows at their known `joined_at` and records the tracking boundary. It does not infer deleted memberships or relabel subject-only mail as escalations.
Why: earlier channel departures deleted their participation rows. Surviving joins provide partial evidence before the boundary, not a complete audience history; readers disclose that limit.
The peer-caller migration (physical version28 to29) preserves surviving `program_peers.created_by` as `program_peer_observed` at migration observation time, never as a birth or zero baseline. Older discarded identities can remain known-temporary without recoverable caller history. Existing transfers stay authoritative and caller events are not overwritten on replay. An observed mapping after prior discarded/unknown identity is still retained as an observation, but cannot establish that identity's earlier lifetime caller. Reader first-fact precedence keeps such ambiguity unknown without inventing eras or treating a missing provisional row as proof of original cleanup.
Why: startup cleanup can erase the last authoritative caller row. Guessing a birth or zero baseline would import historical spend, while using today's reporting manager would change immutable accounting ownership.
The hire-date migration adds nullable `sessions.hired_at` and writes no rows. Existing people, including those with an already applied start, stay null.
Why: a start command that looks like a hire is not proof of when that person was hired. Filling the column from old commands would invent dates the operator chose not to guess.
The specialization migration adds a nullable column without backfilling existing identities. Only first creation supplies the value, including its absence; later reconnect/call-in and failed launch retries keep that original record.
Coupled: components/session-state/src/runtime.ts
Verify: components/session-state/tests/hire-date.test.ts, components/session-state/tests/specialization.test.ts

The Azure DevOps policy row is a later insert into `external_policies` (`explicit`, ignore bots), not a new column, so the historical rewind list is unchanged. Existing databases get the row on upgrade; `insert or ignore` keeps a replay from failing.
Why: the table already exists from the earlier migration, and a second insert of the same provider would abort the upgrade.

The event-type index changes journal lookup cost, not recorded facts or sequence order. Type-filtered membership and lifecycle readers otherwise scan unrelated retained tool/private-event payloads. Keep chronological ordering explicit when querying several types: the index groups by type before sequence.
Why: measuring a prospective observer against current-sized state exposed repeated full event scans even with almost no open waits. This is an index over the existing authority, not a new current-state cache or observation ledger.
The focused index migration fixture rewinds a complete current schema to physical version29 through historical-schema.ts; it checks retained event payloads/sequence and repeat-upgrade safety, not SQLite planner wording or a latency budget. Keep later physical columns, including reviewer/fork_file, in that rewind helper before replaying their migrations.
Why: an events-only fixture no longer supplies tables needed by later migrations, while merely lowering user_version on a current schema creates duplicate columns rather than a historical upgrade. Whole-database cost trials provide the separate performance boundary.
Coupled: components/session-state/src/program-peers.ts, components/session-state/src/runtime.ts, components/session-state/src/links.ts, components/session-state/src/threads.ts
Verify: components/session-state/tests/peer-history.test.ts, components/session-state/tests/links.test.ts, components/session-state/tests/work.test.ts, components/session-state/tests/participation.test.ts, components/session-state/tests/event-index.test.ts
