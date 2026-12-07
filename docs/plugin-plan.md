# Native extension implementation plan (draft)

Read [specification](plugin-spec.md) first. These are gated implementation slices, not a commitment to a parallel product. No implementation until the design is reviewed.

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

Add a consistent snapshot at a documented boundary. Fork from the caller's native history and accepted stack, not the mutable working directory or an in-flight tool execution. Preserve conversation pairing, change agent identity, use independent session history/files and do not copy mailbox or runtime handles. Test diverging context and history, pending calls, model changes if supported, parent and child independence. Add historical cuts only if they fall out naturally from native APIs and do not complicate the core contract.

## 4. Human control and usability

Use only native Pi commands/status/notifications for peer overview, record locations, direct human send and stop. Ensure foreground transcript remains normal Pi. Verify shutdown/reload/session switch removes subscriptions, disposes background sessions and prevents delayed wakeups. Document any unavoidable restrictions on other extensions or native commands. Provide a brief README install and usage section and a minimal example. Real provider smoke test is opt-in and only after deterministic tests pass.

## Acceptance and non-goals

- Native Pi package loads and can be removed without affecting web harness.
- The first-class primitives, context ownership and readings function with no SQLite, HTTP server or custom TUI.
- Idle recipients wake, active recipients get messages at settlement or an earlier safe boundary and no session runs twice concurrently. Forked history is coherent and separately owned.
- Human can inspect records and stop all plugin-owned work. Errors and interrupted operations are explicit.
- Existing web build, typecheck and relevant tests remain green; extension typechecked as part of repository checks.
- No effort to attain feature parity. Defer task system, arbitrary queries, PTYs, background monitoring, instruments, checkpointing, durable mailbox recovery and arbitrary historical fork until a concrete need appears.

## Suggested validation commands (once implemented)

`npm run check`, focused `node --test test/plugin*.test.ts`, package/discovery smoke under an isolated Pi agent directory, then existing host regression suite. The lifecycle model, if adopted, checks abstract invariants separately; it does not substitute for SDK integration tests.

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
| [Lifecycle model](research/plugin-lifecycle.md) | TLC bounded finite-state exhaustive checks passed in both configurations | Queue invariants reflected in tests; real foreground/native settlement remains unproven |

Keep the model and research as design evidence, not runtime dependencies. Do not expand the implementation to cover optional research suggestions unless a core acceptance test demands it. The first implementation PR should focus on slice 0 and report its results before committing to remaining seams.
