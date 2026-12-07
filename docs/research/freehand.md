# Freehand: what the system prompt takes from it

Source: "Freehand: The Bitter Lesson Comes to Agent Harnesses", arXiv 2612.02442, Section 3 and Appendix B (the verbatim ~200-word prompt, the bash tool, the editable `transcript.json`, the status footer).

Taken, adapted to what is true of this host (`systemPrompt` in `src/host.ts`):

- The order and voice of the prompt: a minimal loop; "Nothing else is decided for you"; approach and context use are the model's to manage; the aim is to finish as efficiently and accurately as possible; the context is a file the model edits, and its version is what is sent next; good context management lowers overhead and keeps the model focused; an image is seen by adding a native image block; one status line per request; a reply without a tool call ends the work, so say what was produced and where.
- The terse footer style for the readings line: `[host] inference <n> | <model> | context <c> of <w> tokens | total in <i> (cached <r>, written <w>) out <o> | $<d> | <m> min elapsed since <start> | bash <reserved>/<total>, <queued> queued`.

Kept from this host: the multi-agent facts (messages, requests to the human, scripts that call the host's HTTP API, views, operations and services), host facts on adopted or rejected edits, and the wake: an idle trajectory costs nothing and a waking message or host fact starts it again. Freehand has one agent and no wake; in this host a `monitor` command, or a service, wakes its agent with each line it prints.

The tool: `bash` is Freehand's `bash(command, timeout_s?)` plus `load` and `expect`; line-steered commands and terminals are the separate tools `monitor` and `terminal`.

The paper's numbers:

- Models edit their context rarely on short tasks and often on long ones: about 0.2% of AutomationBench tasks (about 14 turns), against 59–64% on Terminal-Bench Science (63–110 turns) and 78–92% on OSWorld 2.1 (about 60 turns), where the same file also attaches and prunes screenshots.
- Removing self-management and compacting at a fixed 90% did not change accuracy but cost 1.07–1.19× more ($3.12 → $3.35 on Terminal-Bench 4, $1.92 → $2.28 on ALE).
- Adding Codex's large prompt and tool set to Freehand cost 1.5–1.7× more ($3.12 → $4.78, $1.92 → $3.23) and lowered accuracy by 2.5–3.8 points.
