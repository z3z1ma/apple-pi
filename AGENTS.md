# Apple Pi · engineering principles

## Liquid software

AI agents implement Apple Pi. Don't defend a weaker design because a better one looks like a lot of work. Ask what scarcity shaped the current design, what we'd do differently with 1,000× more of that resource, and what it actually costs today. Measure the assumptions that matter. Be ambitious about the result, not the amount of code.

Spend implementation effort to save human attention, concepts, context, model turns, latency and long-term maintenance. Respect real constraints: authority, correctness, data integrity, failure recovery and the user's environment. Make the correct thing the natural thing.

## Verify aggressively; retain very little

Testing is an activity, not a deliverable. Default to **no new persistent tests**. Generate fresh probes, differential checks, independent implementations, fixtures, synthetic workloads and benchmarks suited to the change. Exercise the actual paths, including failures, permissions, cancellation, races and runtime variants where relevant. Use isolated disposable hosts and data rather than disturbing the live workspace.

Run the checks, investigate discrepancies, then discard the scaffolding. Don't commit routine tests, fixtures, test runners, package scripts or CI hooks for them. Future agents can regenerate them against current intent. Keep the evidence in the work record: what you checked, how, what passed, what failed and what remains unverified. Run applicable existing quality checks. This is not a reason to skip verification or delete unrelated checks.

Prefer enforcing invariants in the design itself. The exceptional case for durable verification is an enduring state-machine property, especially through deterministic simulation, property-based testing or formal verification. Think about all reachable interleavings: no double admission, conflicting exclusive claims or duplicate delivery on retry; atomic revision guards; no fabricated human decisions; no treating disconnect as completion; no fork beyond its committed cut. These are properties to establish, not assumptions that they already hold.

## One vocabulary, multiple ways to use it

Agents are programmers. They should be able to lift a successful model tool call into a program without learning a translation table. Share definitions, not parallel implementations: identical names, argument schemas, validation, defaults, domain behavior and underlying results. Allow transport-specific presentation, identity checks, recording and continuation. For example, `select` uses the same predicates; a model suspends durably, a script waits on its connection without consuming mail.

- `/api/tools` is the shared model vocabulary. No script-only tools. `bash`, `pipe`, `terminal`, `checkpoint`, `yield` and `exit` are model-only execution and lifecycle primitives.
- `/api/controls` administers the host. Instruments can call ordinary scripts with `applePi.run`; scripts use the full `apple-pi` CLI. Discovery is not authority. Preserve action-level permissions when combining tools; attentiveness is human-managed.
- `apple-pi` means the full CLI. Prepend its host-matched directory to the agent's `PATH`; don't substitute a narrower program of the same name. `"$APPLE_PI_CLI"` is an optional explicit path, not required ceremony. Leave the user's login environment alone.
- Favor clean breaks over defensive compatibility. Migrate first-party callers, UI, examples and generated instructions together. Keep historical records readable without continuing to accept obsolete names or payloads. Don't add live aliases, fallback routes or speculative replacements just to preserve old callers.
