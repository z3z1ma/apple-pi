# Pi SDK notes (1.8.0)

Observed facts about how `@earendil-works/pi-coding-agent` 1.8.0 builds provider requests, established with the faux provider from `@earendil-works/pi-ai`. Each finding names its evidence. "Journey" means `test/journey.test.ts`; the other experiments were throwaway scripts whose output is quoted here.

## How a request is built

1. Pi keeps the conversation as session entries in a `SessionManager`. The request for each turn is derived from the active branch of those entries (`buildSessionContext`), not from `session.agent.state.messages`.
2. The pipeline per model request is: `transformContext` (the `context` hooks, then the `context_with_system` hooks, then Pi's hidden-declaration and forced-prompt projections) → `convertToLlm` → `normalizeContext` → provider. Source: `pi-agent-core/dist/agent-loop.js` lines 268–273 and `pi-coding-agent/dist/core/agent-session.js` `_install*Projection`.
3. The system prompt and tool declarations are ordinary session entries: a `system` message with `sections` and `toolsAdded`, persisted before the first request. Later changes are appended as patch system messages; the request replays all of them in order.
4. `DefaultResourceLoader({ systemPrompt })` becomes the `preamble` section. Pi adds a `cwd` section itself. With `noExtensions`, `noSkills`, `noPromptTemplates`, `noContextFiles`, `noThemes` nothing else is added. Journey asserts the first request's sections are exactly `preamble, cwd` and the tools exactly `bash, send, start, workspace_sql`.
5. `noTools: "all"` also disables custom tools (experiment: the model's `echo` call returned `Tool echo not found`). Use the `tools` allowlist with `customTools` instead.

## Restart: what the next request contains

- Constructing a session with `SessionManager.inMemory(cwd, { id }, [header, ...entries])` replays the stored entries; the next request is the old context plus the new message. Journey: after host stop and a new host on the same state directory, Mira's next request begins with exactly the messages of her last request before the stop (compared after a JSON round trip), followed by her last answer and the new message. Repeated with a real model (`google/gemini-3.5-flash-lite`): after restart Mira answered from prior context without tools.
- If the system prompt differs after restart, Pi does not rewrite the head. It appends a system message patching only the changed sections. Experiment output (prompt `PROMPT-A`, restart with `PROMPT-B`): the request ends `["system", sections {"preamble":"PROMPT-B"}], ["user","second"]` while the original head with `PROMPT-A` stays.
- If the tool set differs after restart, Pi restores the loadout from the transcript's system messages and appends a patch. Experiment output: restart with tools `a,b` appended `toolsAdded: ["b"]`; restart with only `b` appended `toolsRemoved: ["a"]`.
- No `model_change` entry is appended on restore, even when the restored session is given a different model (experiment: `m1` then `m2`, appended only `system`, `user`, `assistant`). Only the first session start appends `model_change` and `thinking_level_change`. The model that answered is on each assistant message, and the host records model and effort per inference.

Consequence: anything that changes in the host's prompt (for example the hostname) reaches the agent as an appended system patch at the tail, which is a natural carrier for a host-change fact.

## How the host can control the request

- `context_with_system` receives the full message list, including system messages, and its return value is sent as is. Experiment: returning `[{role:"system",content:"HOST BUILT"},{role:"user",content:"only this"}]` made the faux provider receive exactly those two messages and no tool declarations. So the host can build the whole request from its own database rows; it must then also supply the system message that carries `toolsAdded`.
- `context` (without system) can replace the conversation part; Pi then re-adds one system head with the current prompt and tools.
- Messages seen in `context_with_system` are `AgentMessage`s: host messages sent with `sendCustomMessage` appear as `role: "custom"` with `customType` and `details`. The provider receives them as `role: "user"` with text content; `details` are not sent. To record what the provider received, apply `normalizeContext({ messages: convertToLlm(messages) })`. Journey asserts the recorded stack equals the faux provider's `TranscriptContext.messages`.
- `before_provider_request` does not fire for the faux provider. It fires for real providers: both the OpenAI and the Gemini runs stored a payload for every inference.
- After `session.abort()`, Pi still runs the context hooks once more for a turn that is never dispatched; `ctx.signal.aborted` is then `true`. The host skips recording such a turn. Found in the journey (a fourth Sol inference with no provider call).

## Delivery and abort

- `sendCustomMessage(message, { deliverAs: "steer" })` during a run is delivered after the current assistant message and its tool results. Journey: Sol's second request ends with his `bash` tool result and then the human message sent while that bash was running.
- A steer has a gap: `_startRun` checks `agent.hasQueuedMessages()` for the last time, then needs a few microtasks before `_emitAgentSettled` clears `isStreaming`. A steer queued in that gap stays in Pi's queue until some later run, so it wakes no one (`agent-session.js` `_startRun`, `_runBeforeSettleBoundary`, `_emitAgentSettled`; found by reading, not observed in a test). The host therefore does not steer. It appends every pending delivery as an entry in `context_with_system`, the same boundary a steer would reach, and on `agent_settled` (not aborted) starts a new run if a waking message is still pending.
- `sendCustomMessage(message)` while idle appends without a turn; `{ triggerTurn: true }` starts a run and resolves when the run settles.
- On `abort()`, queued steer custom messages are still appended as entries, and an empty assistant message with `stopReason: "aborted"` is persisted. The faux provider received that empty assistant message in the next request; whether real providers accept it was not tested.
- Pi's own bash tool untracks the shell pid as soon as the shell exits, so `cmd &` children survive a later abort, and Pi's process-wide kill list is not exported. The host supplies its own `BashOperations` to Pi's `createBashToolDefinition` and kills tracked process groups itself.

## What the host stores

`entries` keeps every Pi session entry verbatim (JSON) in append order, and a restart rebuilds the `SessionManager` from these rows only. `inferences` keeps, for every dispatched turn, the provider-facing stack, the provider payload when the transport exposes it, model, effort and the leaf entry at dispatch. Pi's JSONL session files are never written (in-memory managers).

Each entry row also carries `stack_version_id`, and each inference its `stack_version_id`, `stop_reason` and `error` (see "The host builds every request" below).

## The host builds every request

- The host's `context_with_system` handler returns the accepted stack version from SQLite followed by the messages of every entry after that version's `base_seq` (`sessionEntryToContextMessages` then `convertToLlm`, both exported). Pi's `SessionManager` keeps the full original history; the handler ignores Pi's projection. Evidence: with a temporary check in the handler, all 29 requests of the journey and tasks tests (no edits) were equal to `convertToLlm(event.messages)`; `test/stack.test.ts` fails when the handler returns nothing (Pi's projection is then sent and the trimmed tool result reappears).
- The system head is an ordinary part of the stack (the first stack message), so an edit can change it. Pi's prompt diffing works from its own history, so a changed prompt (a fork's name, a restored host's paths) still reaches the request as a system patch in the tail. Order observed after a restore: entries appended to the manager before `createAgentSession`, then custom messages delivered without a turn, then Pi's system patch, then the message that triggered the turn.
- `appendCustomMessageEntry` inside `context_with_system` is safe: the new entry is synced to SQLite before the stack is built, so it is in that same request. A note there cannot split a tool call from its result, because all results of the previous assistant message are entries by then.
- A provider error (`stopReason: "error"`, faux `errorMessage` "invalid_request_error: …") is persisted as an assistant entry and is not retried by Pi; `agent_settled` follows, and `sendCustomMessage(..., { triggerTurn: true })` from inside that event handler starts a new run (stack test).
- Real providers (pi-ai `api/transform-messages.js`) drop assistant messages whose `stopReason` is `error` or `aborted`, and insert a synthetic `isError` tool result "No result provided" for a tool call with no result before the next user message or at the end. So the empty aborted assistant message is not sent to real providers, and a fork cut at a pending call is sent with that synthetic error result at the provider layer. The faux provider receives the transcript before that transform; the host's records hold neither synthetic message.
- `estimateTokens(message)` (exported) is the size estimate used for oversized edits, against `model.contextWindow` (faux default 128000).
- Pi has its own `context_edit` session entry, applied by `buildSessionProjection`. The host does not use it.

## Faux provider concurrency

The faux provider takes the next queued response synchronously when a request starts and runs a response factory later in a microtask. Two trajectories that request in the same tick need two queued responses, or the second gets "No more faux responses queued" as an error response. Found when two forks started at once.
