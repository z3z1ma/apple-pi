---
description: Refine a prompt or steering document so each instruction earns its context cost.
---
Review the specified agent-facing document against the behavior it should produce. Identify instructions that alter a capable model's likely default, and remove no-ops, duplicated meaning, stale assumptions and facts cheaply discoverable from authoritative files or commands.

Separate ordered actions from reference material. Put universally needed instructions together; move substantial branch-specific detail behind precise pointers that state when to read it. Keep related rules, definitions and exceptions together. Replace vague process aspirations with observable completion criteria. Prefer concise established concepts that recruit the model's existing knowledge over new jargon. Avoid adding prohibitions where a positive target suffices.

Compare the revision with the original using representative requests: which choices, actions or checks should actually differ? Preserve real constraints and call out any proposed policy change instead of silently changing it. Show the proposed edit and why it earns its place; do not change AGENTS.md without human approval.
