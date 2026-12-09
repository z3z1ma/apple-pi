# Architecture and ownership map

Baseline: repository `c69caab7`, static inspection (not a fresh runtime verification). The host, native extension, desktop shell and activity example are distinct runtime boundaries, not four implementations of the same product. See [README](../../README.md), [host spec](../spec.md), [design rules](../design.md), [native capabilities](../plugin-capabilities.md), and [desktop](../desktop.md).

## Dependency graph

Arrows mean invokes or imports; dashed descriptions denote process/protocol boundaries. This is a subsystem graph, not a complete import graph.

```text
bin/apple-pi.js / native executable / Tauri sidecar launcher
  -> src/main.ts -> host.ts -> Pi SDK (inference/session manager)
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
  ui/main.tsx -> ui/api.ts -> changes.ts (state delta application)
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
| Context (`context.ts`, `stack.ts`, `ambient.ts`) | Accepted versions in store + historical entries; editable `context.json`, `model.json`, ambient rules as inputs; transcript JSONL is an inspection projection | `stack`, `record`, `ambient`, `long-history`, `forgiving` tests |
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
| SQLite + JSONL + ordinary files | Host authoritative database and projections, native SDK history and task files, activity inbox transactions. Ownership boundaries intentionally differ. |
| Two context validators | `src/stack.ts` and `extensions/context.ts` validate editable context and preserve tool history; candidate for shared pure validation rules, not shared persistence. |
| Two peer/task implementations | `src/host.ts`/`src/tasks.ts` vs `extensions/peers.ts`/`extensions/tasks.ts`. Contracts intentionally not equivalent: mailbox durability, routing, fork cuts and storage differ. Share only proven common semantics. |
| Frame and top-level CSS import order | `ui/main.tsx` and `ui/views/frame.tsx` list overlapping style entry points explicitly to preserve cascade; candidate for shared ordered stylesheet with visual equivalence tests. |
| UI DTOs | `ui/api.ts` derives many types directly from `Host`/`Store` return types; type-only dependency avoids runtime DB in browser but couples client evolution to implementation shape. |
| Formal engines | Already shared through `src/verify.ts`; no duplicate native backend needed. |

The existing `check:duplicates` gate detects token clones, not conceptual overlap. An architectural overlap is not itself a violation.

## Observed deviations and open boundaries

- `docs/spec.md` explicitly records historical deviations; its claim of no schema migrations is no longer accurate: `store.ts` has `beforeMessageRefs`, `beforeBudgets`, and `beforeObservationsAndDeadlines` upgrade branches. Unknown schema IDs still refuse. Decide supported upgrade/restore policy before adding further branches.
- `spec.md` describes a bearer held in memory; `ui/api.ts` currently keeps the tab token in session storage. Update the current contract, not historical prose by stealth.
- Shared browser-facing types are inferred from host/store implementation (`ui/api.ts`); a stable versioned wire boundary is not yet independently defined. This is coupling, not evidence of a broken API.
- `host.ts` and `store.ts` are broad coordination and persistence modules, respectively. Their size is not proof that splitting helps; isolate boundaries only with contract and performance evidence.
- `docs/plugin-spec.md` initial minimal scope has been superseded by `plugin-capabilities.md`; native task/record functionality is not drift against the current capability map. No evidence supports making it an HTTP client or forcing host database parity.
- Current strictness exceptions and complexity debt are documented in `docs/code-quality.md`; a passing quality gate is not proof of behavioral equivalence or useful ownership separation.
