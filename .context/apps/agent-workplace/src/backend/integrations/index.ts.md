## file

This is a plain Node module with no Electron import. Main wires it to IPC; tests call it with fakes. The runtime does not import this file; it imports `atlassian.ts`, `credentials.ts`, and `jira.ts` by path instead. A sign-in is stored only after the site accepts it. Tests may replace the Slack Web API address; production uses the workspace's own.
Why: importing Electron here would break the plain Node test seam. Storing a rejected sign-in would make later requests fail with a credential the operator thinks is valid.

SharePoint search and page read use an injected client in tests, or a lazily created per-Integrations `openMcpToolClient("microsoft365")` in production. The direct import from `mcp-connector.ts` lets Vite bundle that production path. Closing Integrations closes only its owned SharePoint client, not an injected client or another instance's reads. Credential exchange cleanup remains the connector's responsibility; this owner does not touch tokens.
Why: a process-global client would let closing one connection cancel another connection's read. A variable import can typecheck without including the client in the packaged Electron app.

`libraryRecent` merges the Confluence and SharePoint shelves by `openedAt`, newest first, and keeps at most 30.
Coupled: apps/agent-workplace/src/electron/integrations-ipc.ts, apps/agent-workplace/src/backend/integrations/credentials.ts
Verify: apps/agent-workplace/tests/integrations/atlassian.test.ts, apps/agent-workplace/tests/integrations/slack.test.ts, apps/agent-workplace/tests/integrations/sharepoint.test.ts
