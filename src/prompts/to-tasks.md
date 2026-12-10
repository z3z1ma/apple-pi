---
description: Decompose a specification into runnable vertical tasks with explicit dependencies.
---

Read the agreed spec, relevant decisions and existing task graph. Break the outcome into small, independently demonstrable behavior slices that cross whatever layers they need and include their own verification. Prefer an early thin end-to-end path to separate database, service and UI tasks. Size each slice for one focused trajectory. Separate necessary enabling work only when it is a genuine prerequisite.

For each slice, write a short title, intended outcome, acceptance checks, relevant spec references and explicit blockers (or none). Distinguish hard dependencies from work that can proceed concurrently. For a wide incompatible change, prefer expand–migrate–contract: introduce a compatible new form, migrate bounded groups of callers, then remove the old form only after all migrations pass. If integration is required for verification, make that dependency and verification task explicit.

Use Apple Pi tasks for the breakdown, under the parent task when applicable, with self-contained descriptions referencing actual blocker task IDs. Check the dependency graph for cycles and avoid duplicate tasks. Mark only actionable, unblocked work ready; mark work with a concrete blocker blocked, giving a reason and references to the actual dependency; leave unplanned or not-yet-authorized work draft. Explain what releases each blocked task. If the breakdown depends on an unsettled choice, surface it rather than quietly assigning incompatible work. Report the ready frontier, dependency graph and identified risks; do not start implementation unless asked.
