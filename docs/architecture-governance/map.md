# Architecture and ownership map

Initial baseline: repository `c69caab7`; task 18 review at `7878e2f5` with concurrent worktree changes. Static inspection unless otherwise noted. The host, native extension, desktop shell and activity example are distinct runtime boundaries, not four implementations of the same product. See [README](../../README.md), [host spec](../spec.md), [design rules](../design.md), [native capabilities](../plugin-capabilities.md), and [desktop](../desktop.md).

## Dependency graph

Arrows mean invokes or imports; dashed descriptions denote process/protocol boundaries. This is a subsystem graph, not a complete import graph.

```text
bin/apple-pi.js / native executable / Tauri sidecar launcher
  -> src/main.ts / startup-config.ts -> host.ts -> Pi SDK (inference/session manager)
                          -> store.ts -> node:sqlite
                          -> context.ts / stack.ts -> store.ts + files
                          -> tasks.ts / budgets.ts / time.ts -> store.ts
                          -> admission.ts / bash.ts / pty.ts -> OS processes
                          -> checkpoint.ts -> store.ts + filesystem
                          -> extensions.ts -> workspace operations/services
                          -> verify.ts -> local formal engines
  -> src/server.ts -> host.ts (operation and state endpoints)
                   -> instruments/files.ts + sources.ts -> run.ts
                   -> reader.ts (via host) -> read-only SQLite worker
Browser (HTTP/NDJSON) -> server.ts
  ui/main.tsx -> ui/api.ts -> browser-contract.ts / changes.ts
              -> UI places/components -> ui/views/registry.tsx
  sandboxed frame -> ui/views/frame.tsx -> frame-shim.ts (parent bridge)
  instruments/catalog.ts + components/* -> Zod schemas
  instruments/validate.ts -> catalog + json-render + TypeBox operations
  ui/views/registry.tsx -> catalog + React renderers
Native Pi session -> extensions/apple-pi.ts
  -> peers.ts / context.ts / readings.ts / profile.ts -> native SDK
  -> tasks.ts / records.ts / human.ts -> group files + native UI
  -> verify.ts -> src/verify.ts (shared local engine adapter)
Activity example -> examples/activity/{collect,inbox,adapter}.ts + providers/*
  -> separate inbox SQLite + files; stdout wakes host-owned trajectory
  -> installed view reads inbox; no host import required by recipe
```

## Contracts and state owners

| Boundary | Authoritative state / responsibility | Consumers and regression anchors |
|---|---|---|
| Host execution (`host.ts`, `admission.ts`, `bash.ts`, `pty.ts`, `pty-adapter.ts`) | Live SDK sessions, admission, cancellation, process ownership and terminal hold; not recoverable live execution | `stop`, `bash`, `terminal`, `pty-adapter`, `commands-scale` tests |
| Durable store (`store.ts`) | SQLite host/trajectory identities, entries, stack revisions, inferences, tasks, participation/focus, messages/deliveries, links, observations, deadlines, budgets, process records; derived aggregates are rebuildable | `state`, `derived`, `tasks`, `links`, `observations`, `budgets`, `sql`, `scale` tests |
| Context (`context.ts`, `stack.ts`, `ambient.ts`) | Accepted versions in store + historical entries; editable `context.json`, `model.json`, ambient rules as inputs; history is queried from SQLite | `stack`, `record`, `ambient`, `long-history`, `forgiving` tests |
| Task semantics (`tasks.ts`) | DB task metadata and delivery; `task.md` and task-directory artifacts are ordinary files; closing is distinct from leaving | `tasks`, `inbox`, `attention`, `choices` tests |
| Checkpoint (`checkpoint.ts`, `store.ts`) | Checkpoint database plus captured files and external dependency list, not resumed processes | `checkpoint`, `journey`, `stop` tests |
| Operations (`operations.ts`, `parameters.ts`, `server.ts`) | Typed operation definition, coercion and caller identity shared by model tools and HTTP callers; HTTP manages launch/session authority | `operations`, `main`, `extensions`, `browser` tests |
| Browser (`ui/api.ts`, `changes.ts`, `ui/main.tsx`) | Client projection and partial streams, routing, local presentation state; host remains record owner | `browser`, `places`, `attention`, `timeline`, `composer` tests |
| Instruments (`instruments/*`, `ui/views/*`) | Authored JSON/HTML files, catalog schemas, source contracts, ephemeral view state, human-authorized actions | `instruments`, `instruments-validate`, `view-sources`, `live-views`, `view-forms`, `proposals`, `pages`, `drawing` tests |
| Native (`extensions/*`) | Native session JSONL is history; per-session accepted context revisions and editable files; group/mailbox live memory; group task/link files durable | `plugin-context`, `plugin-peers`, `plugin-tasks`, `plugin-records`, `plugin-package`, `plugin-human`, `plugin-verify` tests |
| Activity (`examples/activity/*`) | Separate inbox DB with cursor/observations/review history; host messages/tasks separately authoritative | `activity-inbox`, `activity-collect`, `activity-review-queue`, `activity-service`, `activity-view` tests |
| Packaging (`bin/`, `scripts/build-runtime.mjs`, `scripts/build-native.ts`, `src-tauri/`) | Launch and bundle assets, not a second host database or inference owner | `main`, `plugin-package`, native smoke and Rust checks |

Test names refer to `test/<name>.test.ts`; they identify existing coverage seams, not proof of every invariant.

## Technology and overlap inventory

| Solution | Current usage / assessment |
|---|---|
| TypeScript, Node 26 ESM | Primary host, tools, UI and native plugin language; Node built-in SQLite, HTTP and test runner. Bun builds optional standalone executable; Rust/Tauri packages desktop shell. Distinct roles, not duplicate runtimes to consolidate blindly. |
| Pi SDK and pi-ai | Both standalone host and native extension use SDK sessions, but host owns lifecycle/storage while native Pi owns its foreground lifecycle. |
| TypeBox + Zod | TypeBox declares model/HTTP operations and native tools; Zod defines instrument catalog/data constraints, json-render compatibility. Cross-schema validation in `instruments/validate.ts` is a deliberate seam. |
| React + json-render | React hand-built host places plus dynamic agent views; `views/registry.tsx` maps schema families to renderers. HTML frame is separate presentation option. |
| xterm | Headless terminal emulation, serialization and browser terminal display; node-pty provides process transport. Roles are complementary. |
| Vega/Vega-Lite, Mermaid, KaTeX | Separate chart, diagram and mathematical expression formats, loaded by drawing modules; review bundle costs before replacing. |
| RE2JS | `src/sql-regex.ts` registers RE2 search, extraction and replacement for isolated SQL readers without loading native extensions. |
| SQLite + JSONL + ordinary files | Host authoritative database and projections, native SDK history and task files, activity inbox transactions. Ownership boundaries intentionally differ. |
| Two context validators | `src/stack.ts` and `extensions/context.ts` share field checks and token estimates through `stack-validation.ts`; replay/branch policies and persistence remain distinct. |
| Two peer/task implementations | `src/host.ts`/`src/tasks.ts` vs `extensions/peers.ts`/`extensions/tasks.ts`. Contracts intentionally not equivalent: mailbox durability, routing, fork cuts and storage differ. Share only proven common semantics. |
| Frame and top-level CSS import order | `ui/component-styles.ts` is the canonical ordered shared entry; app and frame retain their own additional styles with byte-identical compiled CSS. |
| UI DTOs | `browser-contract.ts` owns explicit state/stream types shared lockstep by server and client; other read models can retain type-only inferred DTOs. |
| Formal engines | Already shared through `src/verify.ts`; no duplicate native backend needed. |

The existing `check:duplicates` gate detects token clones, not conceptual overlap. An architectural overlap is not itself a violation.

## Observed deviations and open boundaries

- `store.ts` supports `beforeMessageRefs`, `beforeBudgets`, and `beforeObservationsAndDeadlines`; unknown schema IDs still refuse. The historical spec is now annotated; [ADR-005](decisions.md) bounds support without a breaking migration.
- Browser token retention differs from the historical memory-only wording; the current contract is below.
- The explicit `browser-contract.ts` state/stream slice preserves the lockstep wire payload and shared delta behavior; independent API versioning is not required by ADR-004.
- `host.ts` and `store.ts` are broad coordination and persistence modules, respectively. Their size is not proof that splitting helps; isolate boundaries only with contract and performance evidence.
- `docs/plugin-spec.md` initial minimal scope has been superseded by `plugin-capabilities.md`; native task/record functionality is not drift against the current capability map. No evidence supports making it an HTTP client or forcing host database parity.
- Current strictness exceptions and complexity debt are documented in `docs/code-quality.md`; a passing quality gate is not proof of behavioral equivalence or useful ownership separation.

## Current browser identity contract

- The host issues single-use launch codes, without a time-based expiry, in the URL fragment. The browser removes the fragment and exchanges the code once for a human bearer (`src/server.ts`, `src/ui/api.ts:signIn`). A failed exchange does not overwrite an already-held bearer.
- Human and trajectory authority belongs to the running host; server-side identity records are process-local. Human-only endpoints and shared operations remain distinct. The browser retains its bearer in memory and session storage scoped to the origin (including port) and page session; reload preserves it. An independently opened fresh tab does not automatically sign in. This is not a universal guarantee about browser session restoration or tab duplication.
- Requests carry the bearer in the authorization header, not as a cookie or URL parameter. A restart invalidates old bearers. A protected request returning 401 clears the browser's memory and session storage token and invokes the signed-out callback (`request`, `onSignedOut`, `main.tsx:App`). Connection loss alone is not sign-out; no separate explicit sign-out/revocation operation is defined by this client. A new valid launch link can sign in again.
- Regression evidence in `test/identity.test.ts` directly asserts one-time exchange, human/trajectory separation, invalidation on restart, absent durable secrets, fragment removal, storage, reload, fresh-tab refusal and header transport. `test/browser.test.ts` exercises active views and reload; it is not the direct storage/identity suite. Client-side 401 clearing and signed-out callback are additionally verified in `test/ui-subscriptions.test.ts`; the full rendered screen following a server restart is not a separate end-to-end assertion.

## Additional semantic ownership findings (task 18)

| Candidate | Evidence and boundary | Assessment |
|---|---|---|
| Reference grammar (AG-10) | `src/references.ts:reference`, `extensions/records.ts:nativeReference`, `src/ui/words.tsx:parseFile`, `src/ui/evidence.tsx:FileEvidence` | Host and native now share `parseReference` and `formatAgentReference`, retaining different identity/history owners. UI has a narrower duplicate file parser that treats every `@` as a revision delimiter, unlike canonical grammar for scoped paths. Explicit UI selection interpretation remains a separate follow-up; do not change accepted references silently. |
| Draft ownership (AG-11) | Previously `src/ui/composer.tsx` and `src/ui/palette.tsx` separately declared the shape and key. Now `src/ui/drafts.ts` owns the schema, default, key and codec. | Composer owns writes; palette reads the shared contract. Tab/place scope retained, distinct from host-authoritative messages and local-storage read marks. |
| Browser preference decoding (AG-12) | `attention.ts`, `layout.tsx`, `record-model.ts`, `rail.tsx`, `palette.tsx`, `composer.tsx` parse locally persisted JSON | `src/ui/preferences.ts` validates JSON preference shapes and recovers invalid data to caller defaults without a read-time rewrite. Drafts and credentials remain separate contracts. |

AG-10 and AG-11 are concrete cross-consumer ownership gaps, not line-count findings. AG-12 now has bounded malformed-presentation-data recovery tests; malformed draft recovery is outside this scope.

## Enforced ownership and startup

- `scripts/check-architecture.mjs` checks runtime imports against host, browser, pure, SDK-contract, engine, native and example layers. See its actual policy and `test/architecture.test.ts`; a type-only edge is not necessarily a runtime edge. The quality gate now includes this check.
- `scripts/build-ui.mjs` owns generated browser asset build options; app, isolated frame and on-demand drawing assets retain separate entry points.
- `src/startup-config.ts` validates startup configuration before durable state is opened or restored; host lifetime is cleaned up on bind failure. `src/task-description.ts` retains last observed metadata on transient file-read failure, and treats actual absence differently. The DB still owns the observed projection and the file remains the source of the description.
