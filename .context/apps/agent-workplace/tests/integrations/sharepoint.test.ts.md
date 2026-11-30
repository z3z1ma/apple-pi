## file

These tests exercise the library backend with fake Microsoft 365 clients, never a live connector or credential store. Assert public read results, recent entries and delegation text rather than allocation or close call counts. The factory mock supplies fakes even for unexpected extra allocations, preventing a failing test from falling through to live credentials.

The document reopen regression creates a second reader against the same private recent file. Page fixtures give `title` and `name` different values.
Why: one reader's in-memory search results can hide lost persisted metadata, and Graph's display heading need not match its filename.

The overlapping-search cases hold an older query until a newer result is displayed, then complete the old query empty or with an obsolete title/URL for the same URI. Check the opened document, persisted recent entry and new-reader reopen. Separately, a subsequent search must refresh metadata for a document already on Recent.
Why: sequential reads cannot expose out-of-order backend effects, while a first-value-wins cache could pass the overlap cases but never update renamed documents.

The connection-lifetime case leaves one read pending until close and continues searches through another Integrations instance.
Why: closing one connection must end its read without cancelling another connection's searches.
Coupled: apps/agent-workplace/src/backend/integrations/sharepoint.ts, apps/agent-workplace/src/backend/integrations/index.ts, apps/agent-workplace/web/overlay/places/library.tsx
Verify: apps/agent-workplace/tests/world-quest-library.test.ts
