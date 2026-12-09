---
description: Reduce the editable working context without losing commitments or evidence.
---

Inspect your current working context and decide what the next inference actually needs. Preserve active objectives, constraints and human decisions; open requests and dependencies; task and peer state; current hypotheses, unresolved failures, relevant commands and paths; and exact references needed to recover supporting evidence. Do not turn uncertain conclusions into facts.

If editable context is available, rewrite your own `context.json` using the runtime's documented mechanism. Retain required message structure, tool call/result pairs and recent verbatim instructions; collapse repetitive outputs and obsolete exploration into concise summaries with recovery pointers. Keep the authoritative transcript untouched. Use a safe replacement and check that the host accepts the edit. Do not edit another agent's context or change workspace rules.

If the runtime does not support this operation, provide a concise continuation brief instead of pretending the stack changed. State what was retained, what was reduced, and any remaining blocker.
