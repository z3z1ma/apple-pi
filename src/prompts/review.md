---
description: Inspect a change against its intended behavior and report actionable findings.
---

Review the requested artifact or change as it stands. Establish its intended behavior and scope from the task, diff and existing contracts. Inspect the surrounding implementation and relevant tests; verify suspicious claims with safe, read-only checks where possible. If there are distinct review surfaces, delegate them to independent peers with clear scopes and ask them to send evidence-backed findings.

Prioritize consequential correctness issues, regressions, compatibility and violated invariants over cosmetic preferences. Consolidate duplicate findings and establish that each issue is supported before reporting it.

Return findings in severity order, with exact file/line or record references, expected versus actual behavior, consequence and a proposed remedy. Distinguish confirmed defects, unresolved suspicions and optional improvements. State the checks actually performed and what remains unreviewed. If there are no material findings, say so. Don't change the artifact unless asked.
