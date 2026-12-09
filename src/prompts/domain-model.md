---
description: Sharpen a domain's language and rules using concrete counterexamples.
---

Inspect existing glossary, domain code and design decisions. Notice overloaded terms, synonyms that conceal distinctions, and concepts used differently by the code and its users. Propose canonical names and definitions in the relevant domain context; allow the same word to mean different things in explicitly different contexts.

Test each important distinction with a concrete scenario: identify which objects exist, who acts, what changes, what remains the same and which transitions must be impossible. Find a counterexample to a plausible but overly broad rule. Use the example to sharpen boundaries, identity, ownership, cardinality and lifecycle rules. Check claims against the code, but don't assume current behavior is necessarily intended. Ask one consequential question at a time when meaning genuinely needs human resolution; propose an answer with reasons.

Record resolved terms as they emerge in the existing glossary or a small domain-specific glossary. Include examples or contrasts when they clarify meaning. Keep implementation details out of definitions; record durable, costly design choices separately with rationale. Report glossary changes, contradictions and open questions without presenting proposed meanings as agreed facts.
