# DeepSeek Harness (dsh): lessons for running Apple Pi for a month

Lens: what keeps a harness correct, cheap and recoverable over a long time, and what dsh learned by getting it wrong.

All dsh paths are relative to the clone root `/private/tmp/claude-502/s/605852170980/scratchpad/research/deepseek/repo/`. Apple Pi paths are relative to `/Users/alexanderbut/code_projects/personal/apple-pi-v2/`. I read the clone as data only. I did not run anything in it.

How sure I am: I read the docs named in the brief, and package READMEs and source where the docs were vague. I did not run dsh's benchmarks. The numbers below are dsh's own claims. Some notes about Apple Pi are inferences from reading its code, not from running it. Those are marked "unproven".

---

## 1. Context over a long session

### What dsh does

**The log and the surface are separate.** Every event is appended once and never rewritten. The model sees the *surface*: only `system/message`, `developer/message`, `user/message`, `assistant/message` and `tool/result` events. An event changes the surface only through `surfaceOp`: `'append'`, or `{op:'replace', startSeq, endSeq}`. A replacing event must list every node it hides in `sourceEventSeqs` (`docs/persistence-catalog.md` "Event envelope", `packages/core/session/src/types.ts`). Compaction, pruning and image offload all work by replacement, so the original stays in the log for replay and inspection.

**Compaction is a log-recorded transaction** (`docs/subsystems/compaction.md`, `packages/compaction/compaction-basic/README.md`).

- The order is `compaction/start`, then the summary model call, then `compaction/summary`, then the replacing `user/message`, then `compaction/end`. The lock is released last on purpose. A crash leaves an orphaned `start` that can be detected, not an `end` that falsely says it finished.
- Trigger: `floor(min(W×0.8, W−O−B))`, with B = 65,536 headroom tokens. Retention keeps the newest 16% of `W−O` word for word.
- A context-overflow error has a separate trigger (`context-overflow`) that forces a reduction below the threshold, then retries.
- A model switch measures pressure against the *destination* model before it commits the switch. A failure returns `MODEL_SWITCH_COMPACTION_FAILED` (`docs/upgrade-guide/v0.2.1-alpha.4/model-switch-compaction/guide.md`).
- The summary call replays the system prompt, the tools and the hidden messages byte for byte, so it is a true prefix of the conversation. Only the trailing instruction and the summary output are uncached ("Summarization reuses the provider's warm prefix").
- The summary is sent to the model that wrote the latest answer, not to a newly selected model.

**Tool-result pruning comes before summarizing** (`packages/compaction/compaction-tool-result-pruner/README.md`). It runs only when a trigger qualifies. A result over 8,192 code points becomes head 4,096 + `[... tool result middle pruned ...]` + tail 1,024. One pass always converges. The replacement cites the original. If pruning relieves enough pressure, no summary is made.

**Image offload** (`packages/compaction/compaction-image-offload/README.md`). When a route refuses with `IMAGE_OFFLOAD_REQUIRED` and a count, the oldest images become text placeholders that name a read-only path. The decision is durable. The retry does not use the provider retry budget. Their own known limit: every offload costs one failed attempt, and a temporary small budget offloads images for good.

**Spill** (`docs/subsystems/spill.md`, `packages/spill/spill-policy/README.md`, `packages/spill/spill-local/README.md`).

- A result over `maxInlineTokens` (for example 12,500) keeps an ordered head and tail plus a notice: `(Omitted N bytes. Full formatted result stored at: <path>. Use read with offset/limit, or grep this path to search within it.)`
- The locator is opaque and comes with a retrieval hint.
- Files live in a private 0700 directory per session, with unpredictable names, written exclusively with mode 0600. A one-shot sweep at startup deletes files older than 30 days. Their own known limit: a long-lived process is not swept until it restarts.
- Shell output follows the same rule: `CollectedOutput { text (tail), truncated, spillPath }` (`docs/subsystems/subprocess.md`).

**The system prompt is append-only between compactions** (`packages/core/system-prompt/README.md`). A changed prompt section is appended as a new system message, with an optional notice that it replaces the old one. The head is never rewritten mid-conversation. After a compaction, the next attempt brings the current instructions together at the head.

Runtime context (clock, cwd and similar) is a `<system-reminder>` user message. It is appended only when its contents change, and each later snapshot says it replaces earlier ones (`packages/core/agent-loop/README.md` "Runtime context reminders"; `packages/context/time-context/README.md`).

**Cache stability is a written contract per feature.** Every package README has a "Model Experience" section with three headings: *What the model sees*, *Token effect*, *KV Cache effect*. Examples:

- "Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV Cache entries."
- "Replacing an earlier result invalidates reuse from the first changed token."

Other rules on the same theme:

- Tool schemas stay cached while their set, rendering and order stay the same. A change invalidates from the first changed schema token.
- `request/header` is logged only when the route, capacity or prompt update mode changes (`docs/persistence-catalog.md` `request/context`, `request/header`).
- `harness-dev-context` keeps old paragraphs word for word, old values included, so that an upgrade does not change an old session's prompt bytes (`packages/context/harness-dev-context/README.md`).

**Token accounting** (`docs/subsystems/llm-streaming.md` "TokenUsage", `docs/subsystems/token-meter.md`).

- Usage counts are *disjoint*: `inputTokens` is uncached input only. `cacheReadTokens` and `cacheWriteTokens` are separate. Billed input is the sum of the three. Adapters whose provider folds cache hits into one total subtract them back out.
- The token meter takes the last provider usage as an anchor *only if the canonical request envelope is identical*. It adds a signed surface delta, and otherwise falls back to a character heuristic.
- Every replacement is "shadow-priced": a metering event immediately before it records the heuristic token price of the replaced range (`compaction/prune`, `compaction/summary.shadowedTokenCount`). A pure fold can then subtract it in O(1) without keeping a price per node.
- Their own known limits (`packages/llm/token-meter/README.md`): a cold price cache can scan the whole log; every measurement clones the surface; usage is reusable only for an identical envelope.

**What they measured.** Their benchmarks cover open, resume and list, not context quality:

- `benchmarks/session-open`: 127,400-event sessions, and 10,000 retry events.
- `benchmarks/agent-continuation`: continuation budgets of 900 ms and 297 ms.
- `benchmarks/session-corpus`: 3,000 sessions and 1.5 GB of logs.

I found no measurement of summary quality or of cache-hit rate.

### What would help an Apple Pi agent edit its own stack well (the host states facts; the agent decides)

Apple Pi already does the most important cache thing right. The readings go first in the *last* message and are never resent (`src/host.ts` `readings`, `src/context.ts`). That keeps the prefix stable.

What dsh suggests adding:

1. **State the cache cost of an edit as a fact.** When the host adopts an edit, the fact can say where the edit first differs from the previous stack (message index) and about how many tokens follow that point. Those tokens are what the next request pays for again, uncached. This is dsh's "KV Cache effect" turned into a per-edit fact. The agent decides whether the saving is worth it.
2. **Show cache use per inference.** Readings today give *cumulative* usage. Adding the *previous* inference's split (uncached input, cache read, cache write, as disjoint numbers) lets the agent see what its last edit cost. `inference_readings` already holds it per row.
3. **Edits cite what they replaced.** dsh's `sourceEventSeqs` makes every replacement point back to its originals. Apple Pi's transcript is already the full record, so a spill target exists: the agent can replace a tool result with `entry <id>` and get it back with `introspect`. The host could record, per adopted stack version, which transcript entries the new stack no longer carries. That lets the human's "what the model saw" view and the agent see what was dropped. It also matches dsh's pruner promise: "the complete original result remains in the session log".
4. **The spill notice as a pattern, not a policy.** dsh's notice names the omitted bytes, the path and how to read it (offset/limit, grep). Apple Pi's bash note already says `the full stdout is in <path>`. Adding "grep it or read a line range" costs one clause.
5. **Facts for a model switch.** When the human or the agent changes `model.json` to a model with a smaller window, the host can state the current stack size against the new window before the next inference. Apple Pi's `reconcile` judges *edits* against the chosen model's window (`src/host.ts`). Whether a plain model switch states this is unproven.

What dsh does that Apple Pi should *not* copy here is listed in the final section: host-decided thresholds, automatic summarizing, and per-step time reminders.

---

## 2. Persistence

### What is stored and how

- **Event log per session** (`docs/subsystems/persistence.md`). It is append-only and contiguous from seq 0. A batch's first seq must equal the stored next seq. Committed events are never rewritten. Every event has `type`, `seq`, `time`, `data`, and optional `ignorable`.
- **Two backends.**
  - JSONL: checksummed concatenated Zstandard frames, an `fsync` per append batch, atomic materialization, and torn-tail truncation before the first new append.
  - SQLite (`packages/session/session-persistence-sqlite/README.md`): one row per event `(segment_id, seq)`, with type and time as columns. Large payloads are zstd-compressed when that is smaller (`codec` 0 = JSON text, 1 = zstd, 254 = archived, 255 = unreadable placeholder).
- **Forks share their prefix in SQLite.** A fork writes a new *Segment* whose parent and `base_seq` point into the parent's history. `segment_paths` lists every ancestor with its exclusive cut. A trigger fills it at insert, so "reads and views need no recursion".
- **Derived tables** (`derive.ts`, `derivations.ts`). Each `Derivation` declares one table keyed `(segment_id, seq)`, the event types it reads, and a pure function from an event to a row. Derived tables are written beside events and never read by the provider. A table that is missing, whose stored version differs, or that is new to an old store is *dropped and refilled from events in bounded transactions*. Views: `session_llm_calls` (input, output, cache read, cache write and reasoning tokens per call), `session_tools`, `session_compactions`, `session_summary`.
- **Statistics.** "On a store of 84,000 tool calls, `session_tools` takes 2.3 s before the analysis and 22 ms after it." They run ANALYZE once on first open and refresh the changed tables at each close.
- **Cold archive.** Sessions idle for `coldAfterDays` (30) have their payloads moved to a private zstd level-12 JSONL file. The envelope rows stay, so SQL over envelopes and derived tables still works. The payloads are restored on open. Archiving does not shrink the file. `VACUUM` is explicit and needs all writers stopped. They also kept an internal `compactStorage()` (VACUUM + `wal_checkpoint(TRUNCATE)`).
- **Damage.** `recovery: replace` (the default) moves the damaged database aside and starts empty. `report` refuses. "A lock is never damage."

### How the format evolves

- `SESSION_FORMAT_VERSION` is the only writer constant (`docs/session-format-status.md`). Released formats are immutable. Migrations go one adjacent step at a time (`packages/session/session-format-v0-to-v1` … `v3-to-v4`).
- A migration reads the old file without changing "every source path, byte, and inode".
- SQLite schema upgrades are one step per version, inside the transaction that opens the database, so a failed step leaves the file unchanged. Released SQL scripts are immutable.
- Every persisted type has a SHA-256 fingerprint (`docs/persistence-schema.json`). Any structural change needs a dated change record (`docs/persistence-changes/README.md`) that says `same-version` or `version-bump` with reasons.
- **Unknown-type rule** (`docs/persistence-catalog.md`): "a reader meeting an unrecognized type without this marker MUST refuse to reconstruct the session instead of silently dropping the event … a forgotten marker over-refuses (an inconvenience) rather than silently resuming a gutted session."
- Snapshot fixtures keep every historical generation (`snapshots/session/partial-landlock-child-failure/session.v2.jsonl`, `.v3`, `.v4`).
- A cache or schema change must ship a fixture of the previously shipped on-disk format and prove what happens to it (`packages/session/session-projection-cache/README.md`).

### Crash recovery

- **Three flush barriers** (`packages/session/session-checkpoint-policy/README.md`): before the model request is built, before a top-level tool body runs, and at each step boundary. "Checkpoint failures are fail-closed: a model adapter or top-level tool body does not run until the durable write succeeds."
- **An interrupted turn is kept, not truncated** (`docs/subsystems/persistence.md` "Crash recovery preserves an interrupted turn"). Only the torn fragment of an append that never resolved is discarded.
- **Unanswered calls** (`packages/core/agent-loop/README.md` "Unanswered calls after step failure"). A call that was *recorded as started* gets "Its outcome is unknown", with retries allowed only for read-only or idempotent work. A call *not recorded as started* gets "Retry it if it is still needed". They do not retry automatically. Side-effecting tools should pass `callId` on as an idempotency key.
- **Jobs.** A missing `job/settled` "remains incomplete … consumers must not invent a finish timestamp". `producerReported` is false for forced teardown and "does not independently certify resource release" (`docs/subsystems/jobs.md`).
- **SSH.** "The client reports unconfirmed outcomes honestly and never reconnects to replay a possibly executed action" (`docs/subsystems/ssh.md`).
- **Delivery.** "Uncertainty produces duplicates, never a sequence gap" (`docs/deepseek-llm-api-wire-extensions.md` "Acceptance watermark"). Schedule delivery is stated as at-least-once (`packages/schedule/schedule/README.md`).

### Concurrent writers and partial writes

- One writer per session (`SessionAlreadyOwnedError`). Readers see only a validated contiguous prefix, never a torn tail. A read never moves backward.
- In SQLite, batches queued together share one transaction with one savepoint each. A failure local to a batch rejects only that batch.
- "An unknown commit or rollback result makes the provider unusable until restart."
- An automatic write failure keeps its pending batch and pauses automatic writes.
- A cheap `revision` token from `stat` lets caches skip re-reading a log that has not changed.

### Querying history

- The SQL views above, plus an optional FTS5 index in a *separate derived database* (`packages/session-query/session-query-sqlite/README.md`).
- Defensive rule: "Cold reads are the last resort … a missing or stale row produces an explicit outcome instead of silently switching onto the slow path" (`docs/defensive-patterns/conversation-and-session.md`).
- Listing reads headers and cached projections only, "so a cache or Session-format upgrade never turns startup into a body scan" (`docs/subsystems/persistence.md`).

### Rules Apple Pi's one SQLite database should also hold

| Rule (dsh source) | Apple Pi today | Action |
|---|---|---|
| Append-only, contiguous seq, never rewrite (`persistence.md`) | `entries` PK `(trajectory_id, seq)`; history append-only | Holds |
| Request durable before dispatch (`session-checkpoint-policy`) | `inferences` row with `request_sha256` before sending | Holds |
| Unknown outcome, never rerun (`agent-loop` README) | "Interrupted: … Its outcome is unknown; it was not run again." (`src/host.ts`) | Holds. Could add the started/not-started split: a `commands` row exists or not. |
| Refuse what you cannot read; do not guess (`persistence-catalog.md` "ignorable") | Whole-DB refusal by schema hash (`src/store.ts`, `schemaId`) | Holds coarsely |
| Derived data is rebuildable, not migrated (`derive.ts`) | `usage` and `inference_readings` views compute `json_extract` sums on every read | **Adopt** (rank 1) |
| Ancestry by a closure table, not recursion (`segment_paths`) | `transcript` view is a recursive CTE, joined twice in `tool_calls` | **Adopt** (rank 3) |
| Keep planner statistics (`ANALYZE`; 2.3 s → 22 ms) | No `ANALYZE` / `PRAGMA optimize` found in `src/` | **Adopt** (rank 4) |
| Fail closed after an unknown write result | Unproven what the host does after an SQLite write throws mid-run | **Check**; add a test |
| Damage: report, do not silently start empty | Not seen | Prefer `report` semantics: the record is the product |
| Back up with a consistent snapshot | `VACUUM INTO` in `src/checkpoint.ts`, `src/store.ts` | Holds |
| No silent slow path (`conversation-and-session.md`) | `transcript_bytes` check rewrites the file when it differs (`src/context.ts`) | Holds; it is explicit |
| Completion facts: never invent an end time (`jobs.md`) | `checkpoint.ts` names "Interrupted or unknown prior work" | Holds |

---

## 3. Postmortems

The four postmortems in `docs/postmortem/`:

| # | What broke | Root cause | Rule they drew |
|---|---|---|---|
| 0001 `0001-acp-default-export-drops-inject.md` | ACP server crashed on the first `session/new`, then on `session/load`. It had 178 green tests and 100% coverage. | (1) A stray `export default apply` made the Loader discard `inject`. (2) An optional service read through `ctx.x` failed an ancestor-only lookup across a shadow boundary. Tests mounted the plugin by hand and called methods outside any plugin context. The only test of the real path was key-gated, and it passed on a stale build. | Test the real entry path with no key in CI. Coverage proves lines ran, not that the feature works. Trust the trace, not the theory. |
| 0002 `0002-js-expression-disabled-filesystem-tools.md` | Filesystem tools were always disabled. Snapshot refresh recorded the `UNKNOWN_TOOL` failures as the expected output. | `!!js` is evaluated only under plugin `config`. A `disabled:` expression object was truthy. The snapshot framework treated any deterministic transcript as correct. | A value that is accepted is not necessarily evaluated there: verify which fields are interpolated. A snapshot refresh is fixture production, not review. Reject semantic impossibilities (a missing tool) apart from the expected output. |
| 0003 `0003-web-agent-gui-feedback-loop.md` | An agent changed the GUI. It checked a bare Vite HTTP 200 (a white screen), then a replacement server it started with `&` on another port, never the page the user had open. | The agent was not told the canonical URL, process or runtime mode of its own GUI. HTTP 200 was taken as the app being ready. An unmanaged background process bypassed job lifecycle. The first regression test passed because a timeout killed Vite. | Make the current URL and mode model-visible. Readiness, build success and a boot manifest are different facts. Acceptance names the exact origin. A regression test must be able to fail for the reported mechanism. |
| 0004 `0004-landlock-partial-notice-misclassified-child-failures.md` | On older kernels, ordinary child exits (ripgrep's exit 1 for "no match") were reported as `SANDBOX_UNAVAILABLE`. Search also hid that error behind `SEARCH_FAILED`. | Classification was a shared `landlock-run:` prefix plus any nonzero exit. Fakes never emitted a benign notice before a nonzero exit. The real-kernel tests skipped themselves. An adapter replaced a structured error with its own generic one. | Attribution needs a conjunction of independent evidence: "a shared prefix is not a protocol". Exclusions must be exact. Preserve structured failures from the layer below. Use a deterministic fake at the native boundary plus one assembled path. |

### Could Apple Pi have these failures today?

**0001: plausible, in a reduced form.**

- Apple Pi's tests start the host through `test/harness.ts` (`startHost` with a scripted provider), not through `node src/main.ts` as `npm run start` does. The environment checks, model resolution, `restore` and sign-in-link code in `src/main.ts` could break while the suite stays green.
- The browser tests read `dist/`. `npm test` builds first, so a stale build is less likely, but running `node --test test/x.test.ts` directly could use a stale `dist/`.
- **Test:** spawn `node src/main.ts` in a temporary state directory as a subprocess. With no key it must exit naming the variable. With `restore` on a fixture checkpoint it must start and serve `/`. Then try `APPLE_PI_MODEL` set to an ambiguous ending.

**0002: plausible.**

- Two analogs: (a) a field in `model.json` or `context.json` that the host accepts but ignores; (b) fixture runs where a tool error is accepted as the expected result.
- **Tests:** every unknown or ignored field in `model.json` must produce a "rejected" host fact, not silence. A scripted-provider run must assert that no tool result is an error unless the scenario says so.

**0003: plausible, and the most likely of the four.**

- Agents in Apple Pi will work on web apps, and likely on Apple Pi itself.
- The system prompt names the host's hostname, not its URL or pid. `APPLE_PI_URL` reaches scripts only.
- A process started with `&` inside a foreground command keeps the env marker, so Stop still reaches it (`src/shell.ts`). That part is covered.
- An agent can still check "it works" with HTTP 200 against a second server it started.
- **Tests:** (a) assert a process started with `cmd &` from a foreground `bash` call is killed by Stop (likely there already; check `test/stop.test.ts`); (b) assert the host's own URL and pid are readable by the agent (env or `hosts` row) if the owner wants it stated.

**0004: plausible in two places.**

- `src/verify.ts` turns engine stdout into a verdict. An informational line could be read as a verdict.
- The host's decision to roll back an edit uses Pi's `isRetryableAssistantError`, which classifies by error *text* ("exceeded your current quota", per `docs/pi-sdk-notes.md`). dsh's rule: "Consumers route on the code, never provider text."
- **Tests:** (a) a fake engine per verify engine that prints a benign line resembling a failure, then exits nonzero for an ordinary reason; assert the verdict and its meaning. (b) A table test of recorded real provider error bodies (quota 429, plain 429, 529 overload, 5xx, context overflow, 400 refusal), each driven through the scripted provider; assert rollback or no rollback and the host fact text.

---

## 4. Defensive patterns

Sources: `docs/defensive-patterns/general.md`, `conversation-and-session.md`, `remote-and-api.md`, `package-surface.md`, `client-components.md`. The five habits behind them (README): make correctness explicit, keep one source of truth, extend through the registered seam, keep the change equal to its review, require evidence.

| Pattern (file) | Adopt? | Where in Apple Pi |
|---|---|---|
| Report orthogonal outcomes independently (`timedOut`, `signal`, `exitCode` separately) (general) | **Yes** | `src/bash.ts`: `end.state` is exclusive. A timed-out command that trapped SIGTERM and exited 0 loses its exit code. Same for `src/verify.ts` results. |
| Honor public contracts on both sides (normalize thrown vs in-band failures at the boundary) (general) | **Yes** | `src/host.ts` `onSessionEvent`: one place should classify a provider failure into one recorded form. |
| Async state is not synchronous state; handle "nothing to wait for" (general) | **Yes** | `agent watch`, `steer_lines`, wake on idle: a waiter whose transition cannot happen must end with a fact. Already partly done (`watchQuery` ends on stop). |
| Timing does not carry correctness (no `setTimeout(0)` ordering) (general) | **Yes** | Host turn scheduling (`startTurn`, `deliver(...).catch(() => {})`); the UI in `src/ui/`. |
| Optional inputs state both behaviors (general) | Yes, cheaply | Operation schemas in `src/operations.ts`: each optional parameter says what absence means (the `bash` `timeout` already says "No default"). |
| One value states one fact (unknown vs empty vs absent) (general) | **Yes** | Store columns where NULL means several things: `commands.exit_code`, `inferences.stop_reason`, `trajectories.model` (null = default). Document or split. |
| No new active/current singleton (general) | Yes | UI stores in `src/ui/`. |
| Shared state has one owner (general) | Yes | Already: the host owns everything. |
| Business capability owns itself / registry seams (general, remote-and-api) | **No** | It is a plugin architecture. Apple Pi is one owning host with eleven tools. |
| Changes carry performance evidence (before/after on the changed path; baseline without the hook) (general) | **Yes** | `test/long-run.test.ts`, `test/month.ts`: a change to `src/store.ts` views carries before/after numbers on the month database. |
| Migrations preserve behavior (general) | Partly | Apple Pi has no migrations. Applies to refactors of `src/store.ts`. |
| Dispose must reach quiescence (await exit after kill) (general) | **Yes** | `stopLive`/`halt`/`stop` in `src/host.ts`, `endMarked` in `src/shell.ts`, terminal hangup in `src/pty.ts`. Appears to hold; keep a test. |
| Contain callback exceptions in the dispatcher (general) | **Yes** | State-event fan-out to SSE clients (`src/server.ts`, `src/changes.ts`) and instrument watchers: one bad listener must not stop the others. |
| Scrubbed env and private unpredictable paths for untrusted output (general) | **Partly** | `src/host.ts` `hostEnv = { ...process.env, … }` passes provider keys to every command. Output files in `commands/`. See rank 12. |
| Unlink link-shaped paths, never recursive-delete through a link (general) | **Yes** | Retiring an agent removes its directory (`trajectories.retired_at` "its directory is removed"). Task directories can be agent-named paths. Check that removal never follows a symlink. |
| Projection is the only read path; cold reads are the last resort (conversation-and-session) | Partly | The UI reads state events. "Explicit miss, not a silent slow path" applies to `transcript.jsonl` regeneration. |
| Retention follows one rule: `refCount==0 && inflight==0` (conversation-and-session) | **Yes** | Releasing a settled agent's session (`release`, "owns no command, terminal or stream") is this rule. Keep it as one predicate. |
| Retained excerpts do not keep their source string alive (V8 sliced strings) (conversation-and-session) | **Yes, test** | `src/bash.ts` `streamTail` slices large output; tool results held in live Pi sessions for weeks. Test: drop a large output, force GC, check the heap does not grow with the size. |
| Incremental node computation, batched streaming publication (conversation-and-session) | Yes | `src/changes.ts` (diff events) already. The UI transcript in `src/ui/`. |
| `@Remote` disciplines, package export shapes, React component rules (remote-and-api, package-surface, client-components) | Mostly no | Specific to their framework. Two survive: "existing names are additive" for the `agent` operations, and "caller is read only from the invocation, never from arguments" (Apple Pi already takes the agent from the token). |

---

## 5. Tool execution safety over long unattended runs

| Concern | dsh mechanism (path) | Apple Pi equivalent: a fact, a record or a refusal |
|---|---|---|
| Sandboxing | `SandboxMode` = `read-only`, `workspace-write`, `danger-full-access`; enforcement reported as `full` or `partial`; "Silent unconfined passthrough is never legal" (`docs/subsystems/sandbox.md`). `SAFETY.md`: sandboxing "do[es] not guarantee isolation". | Apple Pi has no sandbox by choice (README "Trust and limits"). Lesson to take: *enforcement is a reported fact*. If Apple Pi ever confines anything, it states `full` or `partial`, never implies it. |
| Permission prompts | Approval service with per-session policy and audit events (`docs/subsystems/approval.md`). | Not adopted. Apple Pi's equivalent is "only the human acts; a view only proposes" (README "Agent-made views"). |
| Credentials | Reference = env-var name. Re-resolve per operation, never cache, so hot updates work. `describe` never exposes the value; it gives a masked preview (`docs/subsystems/credentials.md`). The stored value beats an exported variable (`docs/upgrade-guide/v0.2.1-alpha.2/stored-credentials-precedence/guide.md`). | Record which credential source served each inference (env, `auth.json`), never the value. State a missing or expired credential as a host fact naming the variable (main already does this at start). Re-read per request so a key change needs no restart. |
| Env leakage | Spawned commands drop `*KEY*`, `*SECRET*`, `*TOKEN*` and `*PASSWORD*` (`docs/defensive-patterns/general.md`). The managed `DSH_*` namespace is stripped and re-added explicitly (`docs/subsystems/shell.md`). | Rank 12: scrub provider keys from the agent env, or record that they are present. A key printed by `env` goes to the transcript, the database, and the next provider request. |
| Shell | Fresh `bash -c` per call. Background calls have no executor timeout (`packages/shell/tool-bash/README.md`). Foreground result fields are independent. Stdout tail plus spill path. | Apple Pi matches (`src/shell.ts`, `src/bash.ts`). Gap: orthogonal outcome fields (rank 10). |
| SSH | Never reconnect to replay a possibly executed action. Remote loss gives `failed` with state unknown (`docs/subsystems/ssh.md`). | Same principle as Apple Pi's "not run again". No SSH layer is needed. |
| Runaway processes | Jobs registry with `running`, `stopping`, `completed`, `killed`, `failed`; `job/registered` and `job/settled` durable; `producerReported` (`docs/subsystems/jobs.md`). Known limit: "a silently ineffective cancel … keeps one bucket slot for the rest of the service lifetime" (`packages/jobs/jobs-local/README.md`). | Apple Pi's env-marker kill reaches double forks (`src/shell.ts`). Record when a Stop could *not* confirm quiescence (a process still alive after the kill) as a fact, not silence. |
| Output floods | Bounded ring per job with absolute byte offsets, `gapBefore`, `lossy`; model reads consume, observers read at offsets (`docs/subsystems/jobs.md` "The output ring"). | Apple Pi keeps the full output on disk and a tail in memory (`src/bash.ts`). Gap: disk growth over a month. State disk use (per command and total) as a fact; do not cap. |
| Resource limits | Tool-declared `timeoutMs` only; tools without one are never cut off (`packages/guard/timeout-policy/README.md`). Repeat-call reminder at 3, 5 and 8 identical calls (`packages/guard/repeat-tool-reminder/README.md`). | Apple Pi's load budget is the operator's, shown in readings. A repeat-call *fact* (rank 11) instead of thresholds. |
| Cancellation | One fused deadline signal; first cause wins (`timedOut` vs `aborted`); a timeout is reported only after cancellation settles (timeout-policy). An abort before dispatch gives `ABORTED_BEFORE_DISPATCH` (`packages/core/agent-loop/README.md`). | Apple Pi: `cancelled <reason>`. Keep the first-cause rule. |
| Schedules | Missed intervals during downtime coalesce, not replay. While an agent is busy, occurrences coalesce. A 60 s floor. Stated as at-least-once (`docs/subsystems/schedule.md`). | Apple Pi has no scheduler (agents write watchers with `agent watch`). If one comes: coalesce and say "at least once"; no typed floor. |

---

## 6. Provider handling

What dsh does (`packages/llm/llm-retry/README.md`, `docs/subsystems/llm-streaming.md`):

- **One adapter call is one provider attempt. Library retries are disabled.** Retries happen at durable step boundaries only.
- **Durable before wait.** `llm/retry` (provider, mode, failure, delay) is appended *before* the backoff timer starts. `llm/retry-started` is appended just before the next attempt. "A crash or cancellation never leaves an invisible pending retry."
- **Normal mode** retries `EMPTY_RESPONSE`, `INVALID_TOOL_ARGUMENTS`, `RATE_LIMIT`, `SERVER`, `TIMEOUT` and `TRANSPORT` 5 times, backing off 500 ms→10 s with 10% jitter. **Always mode** retries everything without a limit. Their own known limit: always mode "retries permanent failures" (auth, quota) until cancelled.
- **`Retry-After`** replaces the local backoff when it fits the policy bounds.
- **A stream stall is bounded at the transport:** `streamIdleTimeoutMs`, 5-minute default, armed only while `next()` is pending. Its expiry maps to `TIMEOUT`; an earlier caller abort stays `ABORTED`.
- **One canonical overflow code:** `CONTEXT_WINDOW_EXCEEDED`. Consumers route on the code, never on provider text.
- **An empty completion is a retryable error, not a silent success.**
- **`LlmFailure`** carries `code`, `status`, `providerRetryAfterMs` and `requestId`. The provider request id is kept for diagnostics.
- **Retries are invisible to the model.** Failed partial chunks never enter history.
- **Disjoint usage** (above).
- **Model switches** take effect at the next step. A prepared step and its retries keep their captured selection (`docs/upgrade-guide/v0.2.1-alpha.4/session-model-selection/guide.md`).
- **Wire extensions** (`docs/deepseek-llm-api-wire-extensions.md`): headers for session id, subagent and compaction purpose, so a gateway can attribute cost. Contributions are accepted only after HTTP 2xx. The session-log upload uses a watermark stored in the log itself.

What a month of unattended Apple Pi work needs:

1. **Retries recorded.** Pi retries rate limits, overloads and 5xx inside one run (`docs/pi-sdk-notes.md`: 3 retries, 2 s base). These attempts are not in Apple Pi's record. Pi emits `auto_retry_start` and `auto_retry_end` (`node_modules/@earendil-works/pi-coding-agent/dist/core/agent-session.js`). Record each as a row tied to its inference. Show it in readings ("previous inference: 2 retries, 429") and in the human's timeline. Over a month this tells the owner when a provider degrades.
2. **Stall handling: a decision for the owner.** I did not find a stream idle timeout in Apple Pi or in Pi (unproven either way). A provider that hangs a stream holds the agent `running` indefinitely; only a human Stop ends it. dsh uses 5 minutes. Under the owner's "no typed-in limits" rule, the alternative is to *record* the time of the last stream event and show "running, no bytes for N min" to the human (Needs You). Raise this with the owner. Do not choose a number.
3. **Route errors by code.** The rollback decision in `src/host.ts` uses `isRetryableAssistantError` (text). Add the table test from section 3, 0004.
4. **Keep the provider request id** on the inference row when the provider returns one. It is cheap, and support needs it.
5. **Quota vs rate limit** is already distinguished by Pi. Make the final error fact say which, so an unattended agent tree does not loop on a dead key.
6. **Cost tracking.** Apple Pi stores `cost` per entry and `models.tsv` prices. Gap: the per-inference usage sum (rank 1).

---

## 7. Testing and benchmarks

What dsh tests, and at which seam (`docs/testing.md`, the top-level vitest configs):

- **Unit** (`vitest.config.ts`). Per-file 100% line coverage on `packages/*/*/src`, "necessary, never sufficient". Every registry has an HMR-safety test. Permanent contract-regression specs (`packages/core/agent-loop/tests/contract-regressions.spec.ts`).
- **Snapshot** (`vitest.snapshot.config.ts`, `snapshots/`). This is the core idea.
  - Each scenario is a committed session JSONL. It is the *input* (user turns plus recorded model responses) and the *expected persisted output*.
  - Modes: `replay` (keyless, read-only, parallel), `record` (real API, serial), `refresh` (serial).
  - Replay diffs the *assembled requests* and the persisted log. "Header pins" pin the system prompt and tool schemas (`snapshots/session/*/snapshot.yml`: `header.pin`, `systemPromptSource`, `toolSchemasSource`).
  - Every process starts through the real `dsh` CLI. "Do not add another application entrypoint, hidden CLI mode, or executable scenario driver" (`snapshots/AGENTS.md`).
  - Old fixture generations are kept.
  - After postmortem 0002, refresh rejects `UNKNOWN_TOOL` results.
- **Expected output** (`vitest.expected.config.ts`): keyless assembled CLI and process expectations.
- **Real-API e2e** (`vitest.e2e.config.ts`): self-skips without a key. Smoke tests boot a shipped profile, send one prompt and check the world.
- **Web** (`vitest.web.config.ts`): browser snapshots; ARIA in Chromium and WebKit. **Web stress and perf** (`vitest.web-stress.config.ts`, `vitest.web.perf.config.ts`): opt-in, serial, 10-minute timeouts.
- **Benchmarks** (`vitest.bench.config.ts`, `benchmarks/AGENTS.md`).
  - One directory per *user path*: session-open, session-corpus, agent-continuation, long-session-browser, terminal-io, conversation-fold, historical-image.
  - Timed code runs built under plain Node in fresh child processes. Medians are enforced against reviewed constants; environment variables must not override budgets.
  - Each run reports CPU, platform, Node version and peak RSS. A failed phase re-runs once.
  - A constrained-heap variant (128 MB) and `test:bench:memory 4g|8g`, run in a swapless cgroup.
  - Synthetic inputs only, but *shaped from measured quantiles*: `benchmarks/session-corpus/corpus-shape.ts` holds quantiles of 1,650 real sessions (events p50 = 53, p99 = 7,229, max 84,467; bytes max 48 MB). No content was kept.
- **Testing rules.**
  - "Verify the world, not the self-report": re-read the file externally, and assert untouched files are byte-identical.
  - "A guard only guards if the regression fails it": introduce the regression, watch it go red, revert.
  - "A spec passing only alone has a test defect."
  - Recovery tests separate failures before and after the first chunk, and prove failed chunks leave no message or side effect.

What Apple Pi's suite should gain. It already has strong scale tests: `test/long-run.test.ts` (2,000 agents, 2,000 inferences with hash-checked rebuild, start cost, state-event size) and `test/month.ts`.

1. **A golden request header.** Commit the exact system prompt and the eleven tool schemas plus their token count as a fixture. A diff shows every change to the 560-token surface and to cache identity. dsh: header pins.
2. **Error-body table test** for provider failures (section 3, 0004).
3. **Keyless real-entry smoke** for `src/main.ts` (section 3, 0001).
4. **Measured-shape corpus.** Seed `month.ts` from quantiles measured on a real Apple Pi database (entries per agent, bytes per entry, fork depth, command output size). Seed it from that, not from guessed constants. Run once under a constrained heap (`node --max-old-space-size`) to show memory is bounded by live work, not history.
5. **"Watch it fail" rule** for each regression test in `test/`: revert the fix once and record that the test went red.
6. **Fault tests at the persistence seam:** an SQLite write that throws mid-turn (the host must stop starting turns and say so); a host killed between inference insert and response; a fork at an entry after a background command launched (only the owner gets the result, rank 9).
7. **Heap test for retained slices** (section 4).

---

## Ranked: fifteen ideas with the highest leverage for a month of heavy unattended use

**1. Usage as written columns, with derived tables rebuilt instead of migrated.**

- *dsh:* `packages/session/session-persistence-sqlite/README.md` "Derived tables", `src/derive.ts`, `src/derivations.ts`, view `session_llm_calls`.
- *Apple Pi:* when an assistant entry is inserted, write its input, output, cache-read and cache-write tokens as columns beside `cost` (`src/store.ts` `entries`), or update a per-trajectory totals row in the same transaction. Readings and `usage` then read O(1) instead of summing `json_extract` over every entry at each inference, which is the known limit. Keep derived tables out of the schema hash and refill them from `entries` when they change, so they never force a refused database.
- *Cost:* a few columns or one table, plus one equality test against the `json_extract` sum.
- *Reason not to:* it creates a second copy of a fact, which is correct only if every insert path writes both in one transaction.

**2. Activate an agent from its stack version plus suffix, proven equal by hash.**

- *dsh:* checkpoint rule "old-checkpoint suffix equivalence with full replay" (`docs/defensive-patterns/conversation-and-session.md` "Version"; `packages/session/session-projection/README.md`); budgets in `benchmarks/session-open`.
- *Apple Pi:* `createLive` (`src/host.ts`) loads `store.entries(id)` whole into Pi's `SessionManager`. Seed it instead from the adopted `stack_versions` row plus entries after `base_seq`. The request is already defined that way (`inferences` comment in `src/store.ts`). The existing `request_sha256` check proves the two paths send identical bytes.
- *Cost:* one code path, and one test comparing seeds.
- *Reason not to:* unproven whether Pi's session tree, fork points or leaf logic need the full history; it may break `fork` from an old entry.

**3. A lineage table instead of a recursive view.**

- *dsh:* `segment_paths` filled by trigger, "reads and views need no recursion" (SQLite README "Understand the implementation").
- *Apple Pi:* add `lineage(trajectory_id, ancestor_id, through_seq)`, written once at `forkTrajectory`. Rebuild the `transcript`, `tool_calls` and `inference_messages` views as plain joins. This removes per-query recursion over 2,500 or more agents and makes `introspect` over the transcript predictable. It does not by itself stop forks copying ancestry into `transcript.jsonl`, which needs a separate decision about what that file promises the agent.
- *Cost:* one small table and changed view text.
- *Reason not to:* at today's fork depth (five or fewer) the recursion may be cheap; measure first.

**4. Keep planner statistics.**

- *dsh:* "84,000 tool calls: 2.3 s before the analysis and 22 ms after"; ANALYZE on first open, refresh on close.
- *Apple Pi:* run `PRAGMA optimize` at database open and at host stop (`src/store.ts`), optionally on an interval. The `json_each` and `json_extract` views over a 1 GB month need good statistics.
- *Cost:* one or two lines.
- *Reason not to:* unmeasured on Apple Pi's own queries, and the first analysis of a large database adds start time against the 96 ms start.

**5. Record provider retries and decide stall handling.**

- *dsh:* `packages/llm/llm-retry/README.md` ("durable before wait"); `streamIdleTimeoutMs` (`docs/subsystems/llm-streaming.md` adapter contract).
- *Apple Pi:* store Pi's `auto_retry_start` and `auto_retry_end` events as rows tied to the inference, and show them in readings and the timeline. Record the last stream-event time so the human sees a stalled inference. Whether to *end* a stalled stream is the owner's decision: dsh uses 5 minutes; Apple Pi avoids typed-in limits.
- *Cost:* one table or column and one reading clause.
- *Reason not to:* more readings text for the model, on every request, about events it cannot change.

**6. Route provider errors by code, proven with a table of real bodies.**

- *dsh:* "Consumers route on the code, never provider text"; postmortem 0004.
- *Apple Pi:* the rollback-or-keep decision in `src/host.ts` `onSessionEvent` rests on `isRetryableAssistantError`, which reads text. Add a table test of recorded error bodies per provider; extend it when a new provider is added.
- *Cost:* tests only.
- *Reason not to:* the bodies change as providers change, so the table is maintenance.

**7. Cache-cost facts for stack edits.**

- *dsh:* "Model Experience: Token effect / KV Cache effect" in every package README; append-only system updates (`packages/core/system-prompt/README.md`).
- *Apple Pi:* when adopting an edit, state where it first differs and about how many tokens follow that point. Add the previous inference's disjoint cache-read and uncached input to readings. The agent decides.
- *Cost:* a few words in an existing fact and an existing reading.
- *Reason not to:* cache rules differ by provider (Fireworks, Anthropic, OpenAI), so a single estimate can mislead.

**8. Edits cite what they dropped.**

- *dsh:* `surfaceOp: replace` plus `sourceEventSeqs` (`docs/persistence-catalog.md`); the pruner promise "the complete original result remains in the session log".
- *Apple Pi:* for each adopted `stack_versions` row, record which transcript entry ids the new stack no longer carries. Then "what the model saw" can show what was removed, and an agent can get a dropped result back by id with `introspect`.
- *Cost:* one column or table.
- *Reason not to:* a free-form edit (summaries, reorders) has no exact correspondence to entries, so the record is approximate.

**9. Copied history does not copy execution ownership.**

- *dsh:* `JobRegisteredData.owner` — "copied history does not transfer execution ownership" (`docs/subsystems/jobs.md`); a fork ignores the parent's watermarks (wire-extensions doc).
- *Apple Pi:* test that a fork cut after a background command was launched, or after a pending request, does not receive the parent's command result, steer lines or request answer, and that Stop on the fork does not kill the parent's processes.
- *Cost:* one test.
- *Reason not to:* it may already hold; then the test only guards.

**10. Report command outcomes as independent facts.**

- *dsh:* `ShellRunResult` `timedOut`, `aborted`, `signal`, `exitCode` (`docs/subsystems/shell.md`); general.md "Report orthogonal outcomes independently".
- *Apple Pi:* `src/bash.ts` reports one exclusive `end.state`. Record and state the exit code and signal even when it timed out or was cancelled.
- *Cost:* two columns and a few words.
- *Reason not to:* it rarely matters, and it adds text to every timed-out result.

**11. A repeat-call fact instead of a loop limit.**

- *dsh:* `packages/guard/repeat-tool-reminder/README.md` (3, 5, 8; waits restart the count; advisory only).
- *Apple Pi:* when a call is identical to the previous one or more calls, the host fact or reading says "this is the Nth identical call". It states a fact, not a threshold. An unattended loop then costs fewer tokens before the agent notices.
- *Cost:* one comparison and one clause.
- *Reason not to:* legitimate polling (`agent watch` reruns, test reruns) makes it noise, and dsh needed exclusion lists.

**12. Keep secrets out of the record and keep output files private.**

- *dsh:* general.md "Never hand untrusted output the ambient environment"; `packages/spill/spill-local/README.md` (0700 directory, random names, `wx`/0600).
- *Apple Pi:* `hostEnv` passes `FIREWORKS_API_KEY` and similar to every command (`src/host.ts`). A printed key enters the database, the transcript and the next provider request. Scrub provider key names from agents' commands unless the owner wants them passed. Create `commands/` and task output files owner-only. State total output disk use as a host reading, not a cap.
- *Cost:* a filter on the env and a file mode.
- *Reason not to:* agents legitimately write scripts that call model APIs, and the README already accepts that agents can read `agent/auth.json`.

**13. A golden request header.**

- *dsh:* snapshot header pins (`snapshots/session/*/snapshot.yml` `header.pin`).
- *Apple Pi:* commit the system prompt text and the eleven tool schemas exactly as sent, with their token count. Any change shows up in review as a diff to the 560-token surface and to cache identity.
- *Cost:* one fixture and one test.
- *Reason not to:* churn on every intended prompt edit.

**14. A keyless real-entry smoke and the "watch it fail" rule.**

- *dsh:* postmortem 0001; `docs/testing.md` "Test the real entry path", "A guard only guards if the regression fails it".
- *Apple Pi:* spawn `node src/main.ts` as `npm run start` does: the missing-key exit, `restore` from a fixture checkpoint, ambiguous model names. For each regression test, record once that reverting the fix made it fail.
- *Cost:* one subprocess test and a habit.
- *Reason not to:* a full start needs a provider. Adding a test-only provider hook to `main.ts` is the "hidden mode" dsh forbids.

**15. Benchmarks shaped from measured data, with a constrained-heap run.**

- *dsh:* `benchmarks/session-corpus/corpus-shape.ts` (quantiles of 1,650 real sessions); `benchmarks/AGENTS.md` (fresh processes, medians, reviewed constants, 128 MB heap, cgroup memory runs).
- *Apple Pi:* measure quantiles from a real Apple Pi database (entries per agent, bytes per entry, fork depth, output size) and drive `test/month.ts` from them. Run `test/long-run.test.ts` once under `--max-old-space-size` to show memory follows live work.
- *Cost:* one measuring script and one run mode.
- *Reason not to:* it needs a real month of use to measure, and the owner's rule forbids budgets without that evidence.

**Considered but not ranked:**

- Cold archiving of long-idle agents' payloads (SQLite README "Archiving idle Sessions") and explicit `VACUUM`. At 1 GB per month this is premature, but it is the path if "even bigger" means 10+ GB.
- Fail-closed after an unknown SQLite write result. This needs a check of current behavior first (section 2).

---

## What Apple Pi should deliberately NOT take

- **The plugin architecture** (Cordis, capability seams, registries, `@Remote` services, `package-surface.md`). Two postmortems (0001, 0002) are bugs of the plugin loader itself. Apple Pi's one owning host is the simpler design.
- **Host-decided compaction and pruning.** That covers the thresholds (`thresholdRatio` 0.8, retain 16%, headroom 65,536, pruner 8,192/4,096/1,024) and automatic summarizing. These are typed-in limits and host judgment. Apple Pi's agent edits its own stack. Take the *facts* (cache cost, sizes, what was dropped), not the policy.
- **Other typed-in limits:** spill `maxInlineTokens` 12,500, repeat reminders at 3, 5 and 8, the 60 s schedule floor, the 30-day sweep, `listConcurrency` 3. Each is a constant without evidence in Apple Pi's setting.
- **Unlimited "always" retries.** Their own limit says it retries permanent failures (auth, quota) forever. For an unattended month that is a spend leak.
- **Per-step time reminders** (`packages/context/time-context/README.md`): "each reading accumulates until compaction shadows it". Apple Pi's readings are already outside the stack and are not resent.
- **Format versioning bureaucracy:** writer constants, adjacent migration chains, type fingerprints, dated bilingual change records, finalization checkpoints. Apple Pi is greenfield with no consumers and refuses old databases by design. The one transferable piece is cheap: keep derived data out of the refusal (rank 1).
- **Two persistence backends** (JSONL and SQLite, with import between them). Apple Pi has one database. `transcript.jsonl` is generated from it, which is the right direction.
- **Sandbox modes and approval prompts.** Apple Pi chose same-user trust and says so. dsh's own `SAFETY.md` says its sandbox "do[es] not guarantee isolation". A half sandbox would add surface and false comfort.
- **Uploading the session log to the provider** (`dsh_session_log`, `docs/deepseek-llm-api-wire-extensions.md`) and stable anonymous user ids (`packages/identity/anonymous-user-id`). These are telemetry for one vendor, not correctness.
- **A 100% per-file line-coverage gate.** dsh itself says coverage "proves lines ran, not that the feature works". Apple Pi's journey and scale tests are worth more per line.
- **Documentation at their scale** (generated catalogs, two languages, a "Model Experience" section in every package). Take the three questions (what the model sees, token effect, cache effect) as a review checklist for each host fact. Do not take the apparatus.
