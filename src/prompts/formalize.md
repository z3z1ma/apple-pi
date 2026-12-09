---
description: Make a critical invariant precise and check it with an appropriate formal engine.
---

Choose the smallest useful slice of the system and make its intended guarantees explicit. Establish state, transitions, inputs, assumptions, safety invariants and any progress properties separately. Inspect the implementation or specification for where the model might diverge from reality.

Select a suitable engine supported by `verify` (TLC or Apalache for state machines, Alloy for bounded relational structures, Lean for proofs). If formal checking is warranted, write a minimal model in an appropriate task or scratch artifact; reuse existing specifications where possible. Check representative reachable behavior so a vacuous property cannot pass by construction, then run the relevant checks. Investigate counterexamples rather than weakening the property merely to pass.

Report the modeled scope, assumptions and property, exact artifact and engine options, verdict, and what the result does and does not establish. Distinguish bounded evidence from unbounded proof, model correctness from implementation correctness, and engine failure from a property violation. If no engine is available, provide a candidate formalization and mark it unverified.
