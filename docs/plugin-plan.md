# Native extension implementation and verification plan

> **Historical foundation record.** This describes the original implementation and evidence at that milestone, not the current extension contract. Use the [current native Pi reference](native-reference.md) for setup, tools, commands, lifecycle and checks.

Read [specification](plugin-spec.md) first. These are the implementation slices and acceptance criteria for the experimental native package, not a commitment to a parallel product. The original research gates are retained below; current evidence is recorded in the verification section.

## 0. Confirm feasibility with focused SDK probes

- Load a standalone extension into Pi 1.8.0 without starting the web harness. Check module identity, default tools, lifecycle, native settings and shared model runtime availability.
- Create an independent persistent SDK session from an extension and verify it accepts the same three peer primitives without rediscovery or recursive extension startup.
- Exercise an actual native foreground `fork` call, including pending tool result pairing; inspect the first provider request of the child.
- Establish the safe foreground wake mechanism through the SDK hooks; test an arriving message during every settlement gap. If there is no reliable documented mechanism, isolate and document the minimal compatibility shim or revisit the architecture before implementation.
- Confirm stack edits, appended deltas, prompt changes, native branch and compaction behavior using real SDK context events and faux requests.

Deliverable: precise API choices and tests demonstrating the hard seams. No broad abstractions before these succeed.

## 1. Minimal package and single-agent philosophy

Add manifest and extension entry; keep standalone startup and existing package scripts intact. Add a minimal preamble, per-session context materialization/adoption and readings with native status. Preserve native session history. Include file lifecycle, invalid-edit behavior, and explicit branch/resume policy. Validate clean load with no browser/host, and clean unload. Gate on faux provider request equality and regression tests for the existing harness. Require explicitly configured Apple Pi profile (auto-compaction/cache warming off); use native custom entries for revision anchors. Test that hook errors cannot silently dispatch canonical history. Native navigation that cannot preserve accepted context must be visibly refused.

## 2. Peer group and `start` / `send`

Add the smallest registry of peer handles, names and state. Native SDK peers share the workspace filesystem, have separate records and stack files, and use exactly one run at a time. Implement nonblocking start and asynchronous attributed send; delivery must not depend on the sender's next inference or wait for a recipient's final response. Bind native idle/busy boundaries and add a minimal peer discovery primitive. Provider errors and stop must be visible, not silent. Test nested peer creation, peer-to-peer messages, simultaneous sends, busy/idle/wake races and shutdown. No task database, polling daemon or global scheduling architecture.

## 3. `fork`

Add a consistent snapshot at a documented boundary. Fork from the caller's native history and accepted stack, not the mutable working directory or an in-flight tool execution. Preserve conversation pairing, change agent identity, use independent session history/files and do not copy mailbox or runtime handles. Rebind copied revision session IDs while retaining copied entry IDs/ancestry; never copy the parent's mutable context file. Test an edited parent projection, a diverging child edit, pending calls, and parent/child history and usage independence. Add historical cuts only if they fall out naturally from native APIs and do not complicate the core contract.

## 4. Human control and usability

Use only native Pi commands/status/notifications for peer overview, record locations, direct human send and stop. Ensure foreground transcript remains normal Pi. Verify shutdown/reload/session switch removes subscriptions, disposes background sessions and prevents delayed wakeups. Document any unavoidable restrictions on other extensions or native commands. Provide a brief README install and usage section and a minimal example. Real provider smoke test is opt-in and only after deterministic tests pass.

## Acceptance and non-goals

- Native Pi package loads and can be removed without affecting web harness.
- The first-class primitives, context ownership and readings function with no SQLite, HTTP server or custom TUI.
- Idle recipients wake, active recipients get messages at settlement or an earlier safe boundary and no session runs twice concurrently. Forked history is coherent and separately owned.
- Human can inspect records and stop all plugin-owned work. Errors and interrupted operations are explicit.
- Existing web build, typecheck and relevant tests remain green; extension typechecked as part of repository checks.
- Historical foundation scope: the initial slice did not include tasks, arbitrary queries, PTYs, background monitoring, instruments, checkpointing, durable mailbox recovery or arbitrary historical forks. This is not the endpoint for the native edition; see [capability map](plugin-capabilities.md) for the ongoing expansion.

## Validation commands

`npm run check`, focused `node --test test/plugin*.test.ts`, package/discovery smoke under an isolated Pi agent directory, then existing host regression suite. The lifecycle model, if adopted, checks abstract invariants separately; it does not substitute for SDK integration tests.

## Current context and readings verification

The focused SDK/faux-provider tests inspect actual provider-bound logical contexts, not just hook return values:

- `test/plugin-context.test.ts` covers edit adoption with subsequent tool-tail preservation, native-history retention, malformed/stale/orphaned/symlink candidate rejection, resume with an unaccepted draft, deterministic provider refusal and explicit repair, bootstrap from a pre-existing canonical compaction, native compaction/tree/fork and cache-warming gates, and fail-closed handling of an unexpected native edit to an owned prefix.
- `test/plugin-readings.test.ts` covers one transient readings prefix on user and tool-result carriers, editable/native records free of readings, model/window/effort/elapsed/request counts, observed usage after a response, inherited-usage exclusion, and assistant plus tool and standalone usage accounting.
- `test/plugin-peers.test.ts` covers the general fork cut and peer lifecycle. The context suite’s real tool-fork case additionally verifies an edited parent projection, child session-ID/path rebinding, inherited usage exclusion, independent child edits, and unchanged parent history/context.

These tests establish the pinned Pi 1.8.0 profile only. They do not claim provider-wire exactness, compatibility with other context-transforming extensions, durable mailbox recovery, or support for native tree/fork navigation while owned context is active.

## Peer, package and regression verification

The native package lives at the repository root (`package.json` → `extensions/apple-pi.ts`); the extension and its tests have no dependency on the web runtime. The supported profile is persistent TUI or RPC, Pi 1.8.0, with automatic compaction and cache warming disabled. Other modes refuse the profile. The peer registry and mailboxes are in memory; each peer owns its native persistent session manager. Native message records acknowledge envelope IDs, not the completion of a run. An ambiguous delivery is retained and reported rather than retried automatically. Peer cancellation is cooperative with a bounded teardown wait, not a process-tree kill.

- `test/plugin-peers.test.ts`: fresh and nested peer creation, peer-to-peer and foreground wakes, FIFO and native envelope acknowledgements, name reservation and schema refusal, fork through a complete batch with an independently edited child, provider failure, human commands, busy-stop and shutdown (including admission in progress and foreground pending mail), foreground delivery rejection, and a deferred foreground preflight held past the acknowledgement deadline without a false failure.
- `test/plugin-package.test.ts`: actual bundled Pi CLI, isolated HOME/profile, one-shot and installed discovery, removal, all four commands, and a real in-process SDK peer using a file-configured loopback model provider with a dummy key. The test checks native JSONL and attributed human send/stop via RPC. The CLI peer test also passed twelve consecutive stress repetitions. No real credentials or paid models needed.
- Local root discovery works despite Pi's documented host-dependency warning. The root remains a private standalone application; npm packing/publication is not supported. No packaging dependency changes were needed.
- `npm run check`, `npm run build`, `git diff --check`, and the final focused native test run (25 passed, 0 failed) passed. Full repository regression runs are recorded below rather than claiming an entirely green browser suite.

### Web regression results

Three full `npm test` runs were performed during implementation. Run 1: 247 passed, 2 failed, 1 skipped; both failures (attention stop timeout and cross-port identity assertion) passed in isolation. Run 2: 258 passed, 4 failed, 1 skipped; composer browser startup and reading timeout passed in isolation, the native fork test assertion was corrected (it had matched a tool declaration instead of a historical call), and the unrelated web timeline score drag test (`test/timeline.test.ts`, waitForURL around line 245) still failed in isolation. Run 3 (final native implementation): 263 passed, 3 failed, 1 skipped; all native plugin tests passed. The remaining failures were browser tests for composer long draft, instruments task draft, and timeline score. These results do not establish an all-green web suite. No unrelated web test or runtime changes are part of the native plugin work. A paid-provider smoke run was not requested and was not performed.

## Decision records to carry into implementation

- A local package entry at the repository root is the desired experience; distribution dependency layout is a separate gate. Do not change web runtime dependencies merely to appease plugin packaging without testing standalone startup and lockfile behavior.
- Native foreground does not expose its mutable `AgentSession`; never depend on undocumented private fields. Use native extension boundaries; background sessions have public SDK handles. Begin with the smallest common agent behavior, not a general session abstraction.
- Fork previous completed batch rather than replicating the web host's synthetic tool-result repair initially. Refuse when history and accepted snapshot cannot be paired.
- Make accepted mail a level-triggered condition rather than hoping a native steer edge wakes a session. Test exact acknowledgement by envelope ID and actual request content. Separate acceptance, delivery and completion.
- Stop cancellation is cooperative and must distinguish detached arbitrary shell descendants from plugin-owned session handles. This is not an OS process supervisor.

## Research evidence and checkable artifacts

| Area | Evidence | Implementation gate |
|---|---|---|
| [Native peer sessions](plugin-peer-research.md) | Installed 1.8.0 source/declarations; existing web SDK experiments | Actual foreground + SDK peer run, legal fork, settlement and cleanup |
| [Editable stack](plugin-stack-research.md) | Installed hooks and native persistence contracts | Actual projected requests, fail-closed behavior, supported profile and resume |
| [Packaging](plugin-package-research.md) | Real bundled CLI local package install/list/RPC discovery/removal passed on stock example | Root repository discovery, public imports, independent model runtime and no dependency duplication |
| [Lifecycle model](research/plugin-lifecycle.md) | TLC bounded finite-state exhaustive checks passed in both configurations | Queue invariants reflected in tests; SDK/CLI settlement tests supplement the model |

Keep the model and research as design evidence, not runtime dependencies. Do not expand the implementation to cover optional research suggestions unless a core acceptance test demands it. The implementation uses the public SDK hooks and native session records; the tests, rather than the research alone, establish which seams are supported.
