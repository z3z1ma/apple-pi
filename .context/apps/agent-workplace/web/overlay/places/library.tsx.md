## file

The library catalog defaults to Confluence on first load so the existing search box and signed-out Settings path stay as they were. Catalog and query are retained across reader transitions; Back returns to the same catalog, so a SharePoint open does not land on the Confluence shelf. Changing catalog invalidates in-flight search responses before dispatching the next query. SharePoint is the other button on the same panel. A recent item with no `source` is shown on the Confluence shelf; SharePoint rows must set `source: "sharepoint"` or they appear under Confluence. A page panel without `catalog` is read with `confluencePage`.
Why: both catalogs share one recent list and one reader. A missing source or catalog would open a SharePoint URI as a Confluence page id.
Coupled: apps/agent-workplace/web/overlay/places/atlassian-state.ts, apps/agent-workplace/src/backend/integrations/sharepoint.ts, apps/agent-workplace/web/overlay/places/rich-view.tsx
Verify: apps/agent-workplace/tests/world-quest-library.test.ts
