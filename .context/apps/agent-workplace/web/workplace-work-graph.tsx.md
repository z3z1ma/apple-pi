## file

Knowledge's shared mode picker reveals this view alongside .context and .wiki. Knowledge keys it by workspace so a workspace change drops old data, filters and selection. The read effect also rejects results after a newer refresh, hiding or unmounting. A same-workspace refresh keeps exploration and flags the retained data as refreshing or stale after an error. The relation picker and edge predicate reconcile against the same union of vocabulary and returned edge relations after a successful refresh: retain the selection if either source still contains it; otherwise select All relations.
Why: a vanished definition does not invalidate a recorded relation, but leaving a vanished relation selected in state hid all edges behind an empty picker.

The reader does not subscribe to all runtime events or infer edges from the People or Work History views. An older preload gets an in-mode relaunch message without unmounting Knowledge or the Workplace shell.

Overall uses the full scoped graph. The always-visible search dropdown ranks by the latest creation or resolution of an incident or recorded-by link; unlinked entries follow timestamped ones, with label and ID as deterministic ties. Task and activity exploration use direct endpoint relationships; a Person view also admits records authored by that person without drawing extra provenance edges. Keep the entire anchored graph in view rather than dimming the record-only person's disconnected components. Relationship details preserve first-to-second semantics even when the selected node is the target. The canvas can visually overlap parallel records; the reader lists each stable record independently.
Coupled: apps/agent-workplace/web/knowledge-graph.tsx, apps/agent-workplace/web/workplace-knowledge.tsx, apps/agent-workplace/src/work-graph.ts
Verify: apps/agent-workplace/tests/world-work-graph.test.ts
