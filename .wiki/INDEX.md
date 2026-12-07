# Index

## Domain language

- [[domain-contexts]]: the two contexts, the Apple Pi harness and Agent World, and how they relate.
- [[agent-world-language]]: Agent World vocabulary: characters, coordinators, workers, headquarters, wings, buildings, hubs, work items; theme-neutral terms with fantasy names in brackets.
- [[agent-world-development]]: hazards found while building Agent World: headless UI tests, world and interface code, place data and art, performance.
- [[domain-language]]: working vocabulary for the active harness; all retained optional modules are outside the domain. Persons, interns, the pair programmer, and the BTW conversation are distinct participant kinds. Task means an undertaking; job means runtime-managed work. Runtime tools, code, and product docs still use the existing names; aligning them is separate work. Context boundaries and unqualified “agent” and “background” conventions remain open.

## Design

- [[apple-pi-agent-direction]]: future agent-contract direction from the ongoing operator interview, including history, tasks, communication and execution; not current behavior.
- [[tui-interaction-model]]: the historical glanceable work-panel design and reusable overlay facts. `/reviews` now replaces that panel; `docs/code-review.md` owns its current contract.
- [[epistemic-grounding]]: why the harness ties beliefs to what actually ran; adopted, tried, untried, and rejected ideas, including what branch search showed.

## Method

- [[session-log-analysis]]: measuring agent behavior from Pi session JSONL (including tool-call counts), and the traps.
- [[closing-tasks]]: closing runtime and ledger tasks in bulk: which tool closes what, and the path upkeep after archiving.

- [[terminal-rendering-visual-checks]]: synthetic ANSI renderer checks with Bun, Rich SVG conversion, and the HTML-embedded SVG screenshot fallback.

## Pi internals

- [[pi-request-internals]]: how Pi builds a provider request, how to capture it exactly without sending it, and how to continue a conversation with an identical one.
