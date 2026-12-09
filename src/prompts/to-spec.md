---
description: Turn an existing discussion and its evidence into an implementable specification without another interview.
---

Synthesize the conversation, decisions and relevant artifacts into a self-contained spec. Inspect the existing system, domain terminology and design decisions as needed to ground the document. Do not interview me again: distinguish settled requirements from assumptions and unresolved decisions rather than inventing agreement.

Describe the problem and desired outcome from the caller or user's perspective. Include concrete use cases and acceptance examples; agreed behavior, constraints and invariants; significant interface, data and lifecycle decisions; failure handling; and explicit non-goals. Identify the public seams through which the outcome can be tested, preferably reusing existing ones. Cite prior evidence and decisions; preserve precise fragments of a validated design when prose loses meaning. Avoid incidental implementation detail and unstable file locations as requirements.

Write the specification in the appropriate project document or current task directory. Make it possible for a fresh agent to understand the work without replaying the conversation. Report its location and the unresolved decisions that could block implementation. Do not implement it or declare undecided work ready.
