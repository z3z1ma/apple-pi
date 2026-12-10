---
description: Determine whether stale branch work still belongs in the current system before rebasing or reworking it.
---
Recover the original goal from the branch or pull request, linked issue, decisions and review history. Identify its actual base, remote head and merge base; preserve existing dirty work and use an isolated worktree for experiments. Fetch current upstream state and investigate what has changed since divergence, including behavior and architecture, not just textual conflicts.

Look for superseding implementations, changed contracts and ownership, deliberate deletions, and requirements that no longer hold. Compare the original change with the current base. If the work is large, delegate independent read-only investigations of the original intent and newer upstream behavior; reconcile findings against primary evidence. Decide whether to retain and update the implementation, rework the idea against the new architecture, or retire it. A clean rebase is not evidence that the change is still needed.

If updating is warranted, rebase in isolation, preserve authorship and resolve conflicts against the original intent and current invariants. Use `git range-diff` and inspect the resulting diff to detect lost intent or reintroduced behavior. Verify the actual user-facing change and relevant contracts on the new base. If rework is needed but not authorized, describe the smallest credible alternative without pushing. If the idea is obsolete, recommend retirement and cite the replacement or evidence of obsolescence; do not close or delete it yourself.

Do not change the remote unless explicitly authorized; if updating a rebased remote branch, use a lease tied to the observed remote head and reassess if it moved. Report the disposition first, the evidence for it, the old and new revisions, verification results and remaining decision. Preserve the distinction between an updated local candidate and a published change.
