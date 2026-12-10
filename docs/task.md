**Frozen historical planning record**, 2026-12-03 to 2026-12-06, written before the build. Not an active task or current tool contract. The system is now built; start with [README](../README.md), [task execution](task-execution.md) and [current schemas](reference-schemas.md). The original plan below and [spec](spec.md) preserve historical provenance.

Status: built
Created: 2026-12-03
Updated: 2026-12-06

# Clean-room agent harness

## Read this first

At the time of planning, [spec.md](spec.md) was the proposed V2 contract, tool inventory and acceptance direction. It stands alone: implementation does not depend on private mail or a V1 checkout. [composable-workspace.md](composable-workspace.md) explains the interface rationale; [json-render.md](json-render.md) is dated research and its reported validation caveat. Both are optional context, not separate contracts.

Build a small portable agent harness with one headless-capable Pi SDK owning host, local web UI and terminal launcher. Preserve explicit human authority, inspectable history, task and communication semantics, bounded formal evidence, shared Bash admission and portable checkpoints. The [settled-fork](spec.md#a-fork-can-settle-without-ending-its-history) and [reactive-intake](spec.md#reactive-intake-with-a-durable-cursor) addendum distinguishes host guarantees from optional workflows; its [walkthrough](composable-workspace.md#scene-a-replay-safe-reactive-inbox) illustrates the cursor and inbox. The spec includes one public host seam and a separate real-browser journey; neither had yet been run against V2 when this record was written. In particular, protection against underestimated host load, private PTY isolation, actual SDK restoration and the json-render validation-to-render path remained to be demonstrated at that time.

## Current state

Historical planning state: Wati reports the operator directed reconciliation of the contract and a clean-room handoff, followed by a bounded settled-fork and reactive-intake addendum; Wati owns verification and the replacement standalone handoff. The spec integrates that reported direction, including task attention, portable directories and deliberate attributed links. Earlier sign-off covered earlier wording, not every later amendment. This document update does not authorize cutover, code, tickets, a commit or a Git layout. Historical approval and research provide context only.

## Outcome and provenance

The earlier approval with notes was reported by Wati in `communication:abf006634a0e3bf93489bc4863105f15550b6dd5b1c6f20fb344b6d98176cac0`. His report of the reconciliation and handoff direction is `communication:4d4c5cbcaf0adec52506e2fc5954bcd921294d2df88f1479f70ff5f2e5e58b16`, 2026-12-05; his report of the addendum is `communication:2c7f78f3463b9d22701a6471852e527036f79b7506a507ea5ccab7950c9fda06`, 2026-12-06. The writer did not see the operator exchange directly. The [spec](spec.md) owns the historical plan rather than relying on those messages.
