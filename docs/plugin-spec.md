# Apple Pi, native Pi edition — specification

> **Historical foundation record.** This describes the original implementation and evidence at that milestone, not the current extension contract. Use the [current native Pi reference](native-reference.md) for setup, tools, commands, lifecycle and checks.

Status: implemented native foundation; [capability expansion](plugin-capabilities.md) supersedes the original minimal-scope endpoint. See [implementation plan and verification](plugin-plan.md) for acceptance results. Target: Pi 1.8.0 (`@earendil-works`), Node 26, local trusted workspace. The existing web harness remains the primary product and is unchanged.

## Purpose

Express the same freehand philosophy inside a normal Pi session, with the fewest extra mechanisms. An agent decides its own method, manages its own working context independently of its durable history, can create and fork independent peers, and can exchange messages with them. It has readings with which to make informed decisions. The human uses the native Pi interface. The extension is not a web-harness client, and no second copy of the full harness should be built.

A successful demonstration is a regular `pi` session in which the human asks a question, the agent independently decides whether to enlist peers, a fresh peer and a fork can work concurrently, either can message the other or the original agent, and a settled recipient can wake. The human sees what happened and can interrupt work. An agent edits its working context and the next request uses it without rewriting its historical record. None of this requires the existing Apple Pi host, SQLite or a browser.

## Design constraints

- Native Pi owns inference, credentials, model selection, session history, basic tools and foreground TUI. Use stable documented SDK interfaces where possible.
- Add only the missing semantics. No required task workflow, roles, orchestration hierarchy, approval workflow, custom view renderer, database, network server, or cross-device support.
- A peer is an agent, not a synchronous delegation call; it may initiate conversation and create other peers. Origin is provenance, not authority. No automatic aggregation of replies or parent waiting.
- Human and agent-authored messages, host observations and provider errors remain distinguishable. Do not pretend a delivered message was typed by the human.
- No tools gain the human's authority or hidden credentials. Agents remain local trusted code execution, not a sandbox. Background agents must not hang on interactive UI requests. Respect Pi's project trust and disclose extension compatibility limitations.
- Default configuration must require no separate host installation or service; the package is explicitly installed or loaded. The plugin can be removed without altering native session history or the existing web harness.

## Minimum surface

| Primitive | Contract | Reduction from web harness |
|---|---|---|
| `start` | Fresh named peer, optional initial message, independently scheduled | Native SDK session, no task or database |
| `fork` | Independent copy of caller's history and accepted context through a documented consistent boundary, optional initial message | Current caller only initially; exact arbitrary historical cuts may wait |
| `send` | Attributed message to one or more known peers, asynchronous; idle recipient wakes, busy recipient receives no later than a new run after settlement (no mid-run steering promised) | No tasks, requests table, global routing or broadcast |
| `peers` (name provisional) | Discover names, states and record paths | Small registry or existing native data, no SQL |
| Pi native tools | Ordinary filesystem and shell work | No custom PTY/process budget/monitor required for v1 |
| Context and readings | Editable per-agent stack and per-inference measurements | Files and hooks, no database or custom transcript UI |

The v1 tool arguments are `start {name?, message?}`, `fork {name?, message?}`, `send {to: string[], message}` and `peers {}`. Separate model/cwd/effort overrides, quiet delivery and caller-supplied envelope IDs are deferred. Unknown recipients, invalid inputs and unsupported options are explicit refusals, never silent success. Do not allocate custom tools for things native Pi already does well. Message delivery does not imply the recipient acted or will reply.

## Scope decisions

- One native foreground session and its live peer group; no cross-Pi-session coordination required. Native branch/resume must not accidentally attach to another live group. Peer files and records remain inspectable after shutdown; automatic restart of peers is not a v1 requirement.
- Native Pi commands/shortcuts still work except where incompatible with owned context; such incompatibilities must be documented, not silently misrepresented.
- Minimal human affordances: identity and readings, peer count/status, peer record path and recent message, send to a peer, explicit stop of background work. Prefer native command/select/notify over custom screens. The human can continue using the ordinary foreground transcript.
- Use the same local filesystem for collaboration; a fork copies conversational state, not filesystem contents or running commands. A fresh peer inherits no conversation. Stable distinct names within the live group.
- No automatic execution on install, resume or reload; only explicitly initiated work or accepted messages wake an agent. No automatic retries of interrupted tool execution.

## Research and decision gates

The companion research notes document the SDK seams and limitations; the integration tests establish behavior under the supported profile. In particular: native session ownership vs SDK peer creation; a legal fork at a tool call boundary; avoiding a lost wake during settlement; preserving accepted context across native history changes; dependency identity when a Pi package is loaded; and deterministic cancellation on reload/quit. A lightweight in-memory registry and queue is acceptable, but every additional persistent store must justify itself against these requirements.

## Test strategy

Use the installed SDK with its faux provider to test actual model requests rather than just tool mocks. Test fresh start, fork divergence, message while idle, message during an active turn and at settlement, simultaneous sends, peer-to-peer addressing and nested origins; validate that no recipient has overlapping runs. Include stop/quit/reload and provider failure; malformed stack, context edit, native resume/fork and history preservation. A local clean Pi install/load/removal test must show the extension works without the web process or assets, and the existing standalone web tests must remain unaffected. Exact cases and expected semantics belong in the implementation plan after the research gates close.

## Selected architecture after peer API review

- Foreground is a normal Pi session with the extension attached. Background peers are independent `createAgentSession` SDK sessions in the same process, with persistent native JSONL managers and explicit inline extension factories. No recursive resource discovery, no second TUI. The group registry is scoped to one foreground session generation; `session_shutdown` closes it on quit/reload/native replacement. The plugin must not reach into private foreground runtime fields.
- v1 fork defaults to the previous complete tool-batch boundary. The tool result names the actual source entry. The accepted context snapshot must correspond to that boundary; never wait for the calling tool's own batch inside its execution. If no such consistent boundary exists, refuse. Child must not rerun copied calls. Original mutable manager, inbox and file are never shared. The child JSONL has a new session ID and parent provenance; copied entry IDs and parent links stay intact, while every copied context revision's `sessionId` is rebound to the child. The parent's mutable `context.json` is not copied: the child reconstructs the accepted revision plus copied tail and publishes its own context envelope and path.
- An accepted message is held in a recipient-specific in-memory mailbox until the native session record confirms its delivery (unique envelope ID). For the simplest v1, a busy target drains at final settlement into a subsequent run; earlier safe-boundary delivery is optional. Recheck at `agent_settled` and on admission, including a send racing native human input. A settled target with waking mail is admitted once. Native foreground `pi.sendMessage` returns void, so it is not a delivery acknowledgment; reconcile via events and native records. Do not blindly retry on ambiguous delivery. Because the foreground API does not expose a delivery promise, a one-shot acknowledgement check reports an unrecorded idle admission as failed or a still-busy admission after five seconds as pending/ambiguous; a later native record can acknowledge either. Shutdown closes admission synchronously before awaiting cancellation. Explicitly report pending/interrupted mail; no crash-safe delivery promise. Quiet mail, idempotent caller IDs, and per-peer pause/resume can wait. Use FIFO arrival order; per-peer stop closes its admission until the group ends.
- Foreground and peers use native tools; v1 peers inherit cwd and use only configured native/file-backed providers supported by an explicit SDK model runtime. No untrusted project resource discovery, no claim of isolation or complete detached shell cleanup. A provider available only through another foreground extension is a compatibility gate, not silently substituted.
- A minimal human surface is a native status line, `/ap-peers` (names, state, record paths), `/ap-send` and `/ap-stop` (stop plugin-owned peers; native Escape controls foreground). Incoming foreground custom messages display normally. No custom dashboard. Persistent TUI and RPC modes are supported; print, JSON and ephemeral sessions refuse the profile.

See [peer API research](plugin-peer-research.md) for the actual SDK contracts and remaining experimental gates.

## Working context and readings — selected minimum

Native JSONL is the authoritative historical record. Use an opt-in Apple Pi profile with `compaction.enabled:false`, `cacheWarming:"off"`, no competing context transforms or forced system prompt. Check settings rather than mutating global user configuration. Background SDK sessions use explicit settings. If profile requirements are not met, report incompatibility before enabling owned context. Native manual compaction and unsupported native tree/fork navigation are explicitly refused while owned context is active; resume/reload must recover the foreground revision, not peers. Existing native sessions bootstrap from their current canonical projection, not a raw replay of pre-compaction entries.

The agent sees a private per-session `context.json` containing a version, native session ID, base leaf/revision and editable Pi message array. Use the `context_with_system` hook to adopt a valid edit at the next request boundary. Preserve native tool declaration availability; changes are about working conversational context, not capabilities. Native append-only custom metadata anchors accepted revisions to the active branch. Reconstruct previous accepted revision plus subsequent native entries, so later tool results or messages cannot be accidentally dropped by an edit to an earlier prefix. No database, additional transcript format, or automatic summarizer. Refuse stale/malformed edits with visible reasons; do not throw and let Pi fall back silently. A provider refusal is observable; require known-good rollback or explicit repair before further inference, never replay tools. Unexpected native recovery edits must be reconciled or visibly stop owned-context mode (test this).

Readings are a bounded inference-only prefix on a user/tool result carrier, never a new human prompt. Include model/effort, estimated current projected tokens/window, cumulative observed usage and cost, elapsed time and inference count. The count distinguishes the current request-hook attempt from finalized assistant inferences; observed totals include assistant, tool-attributed and standalone native usage records. Native footer may still report canonical context, so label extension estimate separately. Entries present at session start are the inherited baseline, so copied fork history is not new spend. No exact provider-wire representation guarantee or full per-inference snapshots required for v1.

See [stack research](plugin-stack-research.md) for validation, native branch and error handling details. Its more elaborate audit options are not required in the minimum unless needed to preserve the core invariants.

## Packaging and verification

Local repository-root Pi discovery is the first milestone (the repo itself should be loadable with `pi -e <repo>` and installable using `pi install <repo>` after normal repo dependency installation). Root currently declares SDK libraries as standalone dependencies, which Pi package guidance warns against for extensions; prove actual bundled CLI module identity and absence of duplicate registry behavior. A separately publishable native package with host-provided peer dependencies is the fallback/distribution boundary if the root cannot be made clean without disturbing standalone startup. The root is a private local package, with its existing standalone dependencies and the resulting Pi dependency warning. No npm publication or Git dependency installation promise in v1. See [package research](plugin-package-research.md).

The [formal lifecycle note](research/plugin-lifecycle.md) contains a checked TLA+ model of queue admission, run settlement, stop and shutdown. TLC fully explored 1,646 distinct states (2 peers / 3 message IDs) and 61,950 (3 peers / 4 IDs), passing five safety and four temporal claims under cooperative-settlement fairness. This model guides the queue implementation; it does not establish SDK race behavior, dynamic forks, foreground input, crash durability or exactly-once tool effects. Integration tests must cover those relevant to v1. No formal model of the entire plugin is required.
