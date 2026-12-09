---
description: Turn a successful way of working into a reusable prompt.
---

Distill the completed work into a prompt that would help an agent repeat the useful method on a new problem. Examine the actual record: which instructions, questions, checks and handoffs produced valuable results? Which were unnecessary, or worked only because of this particular project? Ground the template in that evidence rather than summarizing the conversation.

Inspect the existing prompt libraries for overlap: bundled core (in `src/prompts/` of the source or installed package, not necessarily a regular filesystem path in a standalone executable), workspace `.pi/prompts/`, the host state directory’s `prompts/`, and `~/.pi/agent/prompts/`, wherever available. Prefer improving a relevant custom prompt or drafting one genuinely distinct template over collecting near-duplicates. Propose variants of core prompts in a custom scope rather than editing bundled assets. Write a concise, standalone Markdown draft with a descriptive name, one-line `description` frontmatter, clear purpose, practical instructions and a stopping condition. Remove task-specific facts, paths, secrets and brittle assumptions; keep the essential method. Use literal text, not substitution placeholders.

Show the proposed prompt and explain why it deserves reuse, citing the relevant work. Ask before adding or changing library files. Suggest durable observations separately if warranted; don't rewrite workspace rules as part of this exercise.
