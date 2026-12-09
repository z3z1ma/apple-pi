# Pi SDK notes (1.8.0)

Observed facts about how `@earendil-works/pi-coding-agent` 1.8.0 builds provider requests, established with the faux provider from `@earendil-works/pi-ai`. Each finding names its evidence. "Journey" means `test/journey.test.ts`; the other experiments were throwaway scripts whose output is quoted here.

## How a request is built

1. Pi keeps the conversation as session entries in a `SessionManager`. The request for each turn is derived from the active branch of those entries (`buildSessionContext`), not from `session.agent.state.messages`.
2. The pipeline per model request is: `transformContext` (the `context` hooks, then the `context_with_system` hooks, then Pi's hidden-declaration and forced-prompt projections) → `convertToLlm` → `normalizeContext` → provider. Source: `pi-agent-core/dist/agent-loop.js` lines 268–273 and `pi-coding-agent/dist/core/agent-session.js` `_install*Projection`.
3. The system prompt and tool declarations are ordinary session entries: a `system` message with `sections` and `toolsAdded`, persisted before the first request. Later changes are appended as patch system messages; the request replays all of them in order.
4. `DefaultResourceLoader({ systemPrompt })` becomes the `preamble` section. Pi adds a `cwd` section itself. With `noExtensions`, `noSkills`, `noPromptTemplates`, `noContextFiles`, `noThemes` nothing else is added. `test/compose.test.ts` asserts the first request's sections are exactly `preamble, cwd` and the tools exactly the eleven in the README.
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

- `sendCustomMessage(message, { deliverAs: "steer" })` during a run is delivered after the current assistant message and its tool results. Observed in an earlier journey, when the host still steered: Sol's second request ended with his `bash` tool result and then the human message sent while that bash was running. The host now gets the same order without a steer (next point).
- A steer has a gap: `_startRun` checks `agent.hasQueuedMessages()` for the last time, then needs a few microtasks before `_emitAgentSettled` clears `isStreaming`. A steer queued in that gap stays in Pi's queue until some later run, so it wakes no one (`agent-session.js` `_startRun`, `_runBeforeSettleBoundary`, `_emitAgentSettled`; found by reading, not observed in a test). The host therefore does not steer. It appends every pending delivery as an entry in `context_with_system`, the same boundary a steer would reach, and on `agent_settled` (not aborted) starts a new run if a waking message is still pending.
- `sendCustomMessage(message)` while idle appends without a turn; `{ triggerTurn: true }` starts a run and resolves when the run settles.
- On `abort()`, queued steer custom messages are still appended as entries, and an empty assistant message with `stopReason: "aborted"` is persisted. The faux provider received that empty assistant message in the next request. Real providers never see it (next point and "Real providers" below).
- Pi's own bash tool untracks the shell pid as soon as the shell exits, so `cmd &` children survive a later abort, and Pi's process-wide kill list is not exported. The host runs Bash itself; every process it starts carries the host's id (and a command's trajectory id, a terminal's id) in its environment, and stopping finds and kills the processes by that marker.

## What the host stores

`entries` keeps every Pi session entry verbatim (JSON) in append order, and a restart rebuilds the `SessionManager` from these rows only. `inferences` keeps, for every dispatched turn, what its request is rebuilt from (the stack version, the last transcript entry it included, the readings text), the sha256 of the messages dispatched, model, effort and the leaf entry at dispatch. Showing an inference's stack rebuilds it and checks it against that sha256; a mismatch is shown as such. The provider payload is not kept: it is Pi's conversion of those messages for the model's API. Pi's JSONL session files are never written (in-memory managers).

Each entry row also carries `stack_version_id`, and each inference its `stack_version_id`, `stop_reason` and `error` (see "The host builds every request" below).

## The host builds every request

- The host's `context_with_system` handler returns the accepted stack version from SQLite followed by the messages of every entry after that version's `base_seq` and retained readings at their respective inference boundaries (`sessionEntryToContextMessages` then `convertToLlm`, both exported). Pi's `SessionManager` keeps the full original history; the handler ignores Pi's projection. Evidence: with a temporary check in the handler, all 29 requests of the journey and tasks tests (no edits, before readings retention) were equal to `convertToLlm(event.messages)`; `test/stack.test.ts` fails when the handler returns nothing (Pi's projection is then sent and the trimmed tool result reappears).
- The system head is an ordinary part of the stack (the first stack message), so an edit can change it. Pi's prompt diffing works from its own history, so a changed prompt (a fork's name, a restored host's paths) still reaches the request as a system patch in the tail. Order observed after a restore: entries appended to the manager before `createAgentSession`, then custom messages delivered without a turn, then Pi's system patch, then the message that triggered the turn.
- `appendCustomMessageEntry` inside `context_with_system` is safe: the new entry is synced to SQLite before the stack is built, so it is in that same request. A note there cannot split a tool call from its result, because all results of the previous assistant message are entries by then.
- A provider error (`stopReason: "error"`, faux `errorMessage` "invalid_request_error: …") is persisted as an assistant entry and is not retried by Pi; `agent_settled` follows, and `sendCustomMessage(..., { triggerTurn: true })` from inside that event handler starts a new run (stack test).
- Real providers (pi-ai `api/transform-messages.js`) drop assistant messages whose `stopReason` is `error` or `aborted`, and insert a synthetic `isError` tool result "No result provided" for a tool call with no result before the next user message or at the end. So the empty aborted assistant message is not sent to real providers. The faux provider receives the transcript before that transform. A fork cut at a pending call no longer depends on the synthetic result: the host answers each such call itself before the fork's first inference ("Real providers" below).
- `estimateTokens(message)` (exported) is the size estimate used for oversized edits, against `model.contextWindow` (faux default 128000).
- Pi has its own `context_edit` session entry, applied by `buildSessionProjection`. The host does not use it.

## Faux provider concurrency

The faux provider takes the next queued response synchronously when a request starts and runs a response factory later in a microtask. Two trajectories that request in the same tick need two queued responses, or the second gets "No more faux responses queued" as an error response. Found when two forks started at once.

## Real providers

Observed on 2026-12-06 with the keys of this machine, driving the real host (`createHost` with a real model, the real server for `agent`) through throwaway scripts and `test/real.test.ts`. Three provider APIs: `google-generative-ai` (`google/gemini-3.5-flash-lite`), `openai-completions` (`fireworks/accounts/fireworks/models/glm-5p3-flash`, `.../kimi-k3p1-pro`) and `anthropic-messages` (`fireworks/accounts/fireworks/models/deepseek-v4p1-flash`, `.../ember-1`). A `FIREWORKS_API_KEY` reaches both the OpenAI-compatible and the Anthropic-format Fireworks endpoints; the catalog gives each Fireworks model one of the two APIs.

### Accounts and limits

- `openai/*`: every request ends with `stopReason: "error"`, "You have no credits remaining." The launcher does not contact the provider, so this error now surfaces at a trajectory's first inference.
- `google/*`: the key is on the free tier. `gemini-3.5-flash-lite`, `gemini-3.5-flash`, `gemini-3.8-flash` and `gemini-4-hydrogen` answer; `gemini-pro-latest`, `gemini-3.1-pro-preview`, `gemini-4-carbon` and `gemini-4-neon` return 429 "exceeded your current quota"; `gemini-4-argon` returns 404 "no longer available to new users". The limit is 15 requests per minute per model ("generate_content_free_tier_requests, limit: 15"). Two journeys run at once exceeded it.
- Pi does not retry that 429: its message says "exceeded your current quota", and `isRetryableAssistantError` treats quota wording as a lasting account limit. A run that meets it ends with an error entry. Pi does retry plain rate limits, overloads and 5xx errors (default `retry`: enabled, 3 retries, 2 s base delay) within one run, without `agent_settled` in between (by reading `agent-session.js`; the faux rate-limit test shows one retry).
- `before_provider_request` fired and the payload was stored for every inference on all three APIs.

### Message order and pairing

All three APIs accepted every request shape the host built in these runs (no refusal except the deliberate bad image below):

- Two consecutive user messages, and a user message right after tool results (a delivered message, a host note, the restored pending message after the host-change note).
- The aborted turn after a stop during a tool call (tool result "Command N aborted.", `isError`) and after a stop during streaming: Pi's transform drops the aborted assistant message, so the partial text is not sent. The next message was answered normally on each API.
- System patches in the middle of the stack (a fork's new name, a restored host's paths): Pi folds every later system message into the leading one for Google, and for Anthropic-format and OpenAI Responses models unless `compat.supportsMidConvoSystemMessages` (`utils/transcript.js` `collapseSystemMessages`, `google-shared.js`; by reading).
- Parallel tool calls in one assistant message, each answered by its own result.
- A model change between inferences on one trajectory, in both orders tried (GLM, DeepSeek, Gemini, GLM; DeepSeek, GLM, Gemini): tool call ids made under one API were accepted by the next; Pi normalizes ids and drops other models' thinking.

### Readings must not be a message of their own

- Sent as a separate trailing user message, readings were answered as if the human had written them. After a tool result, `glm-5p3-flash` replied "Acknowledged — context ~3.3k/1.05M tokens, usage 7702 in / 17 out, cost $0.0012, no bash budget reserved." three times instead of doing what the human asked; `gemini-3.5-flash-lite` replied "readyReadings" to "Reply with exactly the word: ready".
- Appended after the text of the last message, `gemini-3.5-flash-lite` echoed them in 5 of 5 direct trials ("recovered[Host readings at this inference, ..."), and once in a host run.
- Put first in the last message, the same trials gave "recovered" 4 of 4, and no later host run on any API echoed or answered them, while models still used them when asked ("My context is now about 13,118 tokens, and this trajectory has cost approximately $0.1018 so far.", `kimi-k3p1-pro`).
- A trailing system message is no better carrier: for most APIs Pi would fold it into the leading system prompt, which changes that prompt on every request.

The host therefore puts the readings text block first in the last message of each request (a tool result or a user message). Each reading is a snapshot at that inference boundary: it remains in the editable working stack rather than disappearing when a later request receives its own reading. This avoids rewriting the otherwise unchanged request prefix. Historical snapshots are not current measurements; the newly supplied reading is authoritative for the current inference. An agent may edit or remove old snapshots like other editable context; `inferences.readings` retains the exact original block independently. A historical request is reconstructed with only the retained snapshots preceding that request, plus its own reading, respecting the accepted stack version and the boundary it covered. Distinct attempts at the same transcript sequence are ordered by inference identity. A fork inherits snapshots present in the working stack at its cut, not later ones. Records written before readings retention remain transient and reconstruct as originally dispatched.

### Stack edits

- Adopted edits (tool results replaced by "[removed]", a span replaced by a summary note) were accepted by all three APIs, and the summary was understood. `kimi-k3p1-pro` and `ember-1`, asked only to shrink their own stack, wrote a valid candidate with Bash on the first try.
- An orphan tool result is caught by host validation before any request.
- An image block with valid fields and bytes that are not an image passes validation and is refused by every API: Fireworks OpenAI-compatible `400: {"message":"Invalid image or video input","type":"invalid_request_error","code":400}`, Fireworks Anthropic-format `400 {"error":{"type":"invalid_request_error","message":"Invalid image or video input"},"type":"error"}`, Gemini `400 ... "Unable to process input image" ... INVALID_ARGUMENT`. The rollback to the known-good stack plus later events was then accepted on each.
- A 429 after an adopted edit rolled the edit back, because every error counted as a refusal. The host now rolls back only when `isRetryableAssistantError` is false (`test/stack.test.ts`, rate-limited retry).

### Forks, restore, tools and usage

- A fork cut after a call and before its result was accepted with Pi's synthetic "No result provided", but models read it as a failed call: `kimi-k3p1-pro` answered that their "execution status is unconfirmed" and that it "should rerun the commands". The host now records a result for each such call before the fork's first inference ("No result in this fork: ... It was not run here; whatever it did happened in Mira."); `gemini-3.5-flash-lite` then answered that the fork was made before the call finished.
- After a checkpoint taken during a running command and a restore into an empty directory, the interrupted-call result, the host-change note and the pending message were accepted on all three APIs; `glm-5p3-flash` and `gemini-3.5-flash-lite`, asked, named both the interruption and the pending note. The command did not rerun.
- All eleven tool schemas were accepted by all three APIs, and each tool was called for real on each, including `verify` with TLC and with Apalache's nested `mode` union, `bash` with `terminal: "new"`, a line-steered watcher that woke the idle agent, and `agent send` and `agent introspect` from the agent's Bash.
- Every assistant entry carries real token counts and cost; the `usage` view sums them and the readings report them. Fireworks and Gemini report cache-read tokens; neither reported cache-write tokens.

`APPLE_PI_REAL_MODEL=provider/id[,provider/id...] node --test test/real.test.ts` reruns a short version of the fragile journeys; later models take over the same trajectory. On the Gemini free tier it exceeds 15 requests per minute and fails; pass a Gemini model after a Fireworks one, or use a paid key.
