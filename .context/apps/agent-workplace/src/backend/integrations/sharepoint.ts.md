## file

The World library is read-only: search calls `sharepoint_search`, and reads call `read_resource` only for `page:///` or `file:///` URIs. The shared resource tool must not turn this surface into a mail, calendar or Teams reader. Page HTML remains untrusted until RichView sanitizes it; document bodies are capped plain text, never HTML.

The Integrations owner directly imports `openMcpToolClient` so Vite bundles the production path. This module accepts its `McpToolClient` contract and owns no OAuth, token reads or dynamic module loader.
Why: a second connector implementation would bypass the shared credential and lifecycle boundary.

A page read uses Graph's display `title`, not its filename `name`. Search hits can lack a title and fall back to their filename or URL.
Why: using the search normalizer for a page read silently replaces its user-visible heading with its filename.

Document bodies contain no title or browser URL. Preserve search metadata by resource URI for the reader's lifetime, with the persisted recent entry as fallback. Only the latest-started search may update that metadata; an obsolete completion must neither erase other results nor overwrite a newer title/URL for the same URI. A genuinely later search must still refresh a renamed document's metadata.
Why: the UI can discard an obsolete search response without preventing that response's backend effects. Losing metadata here persists Untitled/empty URL on the recent shelf, breaking recognition, browser opening and delegation after reopen.

Recent entries must retain `source: "sharepoint"` and use a private file separate from Confluence's shelf.
Why: the library treats missing source as Confluence, and independent writers to one recent file would drop each other's opens.
Coupled: apps/agent-workplace/src/backend/integrations/index.ts, apps/agent-workplace/src/backend/integrations/credentials.ts, apps/agent-workplace/web/overlay/places/library.tsx, apps/agent-workplace/web/overlay/places/rich-view.tsx
Verify: apps/agent-workplace/tests/integrations/sharepoint.test.ts
