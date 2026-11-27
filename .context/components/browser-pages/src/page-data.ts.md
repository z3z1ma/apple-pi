## file

This is the only server module the page imports. Keep it free of Node imports, and put here every type the page shares with the server.
Why: `tsconfig.web.json` resolves each module the page imports, also for `import type`. A type import from a server module pulls that module's Node dependencies into the web check.

MarkdownBlock images attach host-approved image data separately from the source block; images supplied by document text do not grant filesystem access.
Why: annotation anchors and rewrites still refer to the original Markdown, while the same block data can be rendered in a saved copy with no host.
Coupled: tsconfig.web.json, components/browser-pages/src/markdown-review.ts, components/browser-pages/web/markdown/render.ts
Verify: components/browser-pages/tests/markdown-review.test.ts
