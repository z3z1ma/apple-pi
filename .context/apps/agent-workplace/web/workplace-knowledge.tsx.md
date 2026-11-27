## file

Knowledge loads on the first visit and remains mounted while hidden. Renderer state retains the graph and current reader across application switches. The .context and .wiki modes request repository data; work requests organization data and has its own refresh counter and workspace key. Changing the workspace does not change the shared repository choice.
Why: repositories and organizations are independent scopes. Changing modes must not send a work read as a repository request or leak the old workspace's retained graph.

Reads begun for superseded roots, modes or node selections cannot settle into the visible reader. A selected node's loaded ID must match before its content or source action is shown. Pending graph state uses the same request key as the loaded graph, so returning A-to-B-to-A while B is pending restores A with an enabled Refresh action. An unkeyed loading flag stranded that control even though stale B data was correctly rejected. There is no backend graph cache or watcher.

Open source in Code uses the shared FileReferenceNavigation provider, not an alternate editor or an external opener. Markdown uses the existing escaped conversation renderer; remote images remain inert. The explicit Links list uses backend graph IDs, including incoming links and unavailable targets.

The component root is wp-knowledge-view; the application shell's view marker is wp-knowledge. Keep these distinct. The first browser run found that sharing wp-knowledge made component flex and button rules style the entire application: the rail filled the viewport and the graph controls fell below it. Viewport-relative geometry and actual pointer actions protect that boundary.
Coupled: apps/agent-workplace/web/workplace.tsx, apps/agent-workplace/web/file-references.tsx, apps/agent-workplace/web/workplace-repository.ts, apps/agent-workplace/web/knowledge-graph.tsx, apps/agent-workplace/web/workplace-work-graph.tsx
Verify: apps/agent-workplace/tests/world-knowledge.test.ts, apps/agent-workplace/tests/world-work-graph.test.ts
