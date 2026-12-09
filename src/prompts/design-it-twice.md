---
description: Compare independently designed interfaces before committing to a module boundary.
---

Frame the design problem: expected caller behavior, existing dependencies, domain language, non-negotiable constraints and decisions that remain open. Show the reader a brief common scenario that every candidate should handle. Do not prime alternatives with your preferred solution.

Start fresh trajectories in parallel with the same factual constraints but distinct optimization goals: a minimal surface with substantial behavior behind it, a flexible composable interface, and a design optimized for the most common caller. Add a dependency-isolation design if useful. Give them concrete references and ask for genuinely different interfaces, not cosmetic variations. Have each return a contract sketch, usage for the common scenario and one difficult case, hidden implementation and dependency strategy, invariants, lifecycle and ordering assumptions, error behavior and trade-offs. Keep this exploration at the design level, not competing production edits.

Compare caller examples side by side. Evaluate depth (how much useful behavior is hidden behind how little interface), locality of likely changes, seam placement and the burden each design puts on callers. Expose differences in ownership, initialization, cleanup and failure handling that signatures alone obscure. Identify what would invalidate each design. Recommend the strongest option or a justified hybrid, explaining what you would sacrifice and what evidence is still needed before committing.
