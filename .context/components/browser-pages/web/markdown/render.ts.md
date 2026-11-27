## file

Document content is untrusted and must never run script because the page holds the session token. URLs are checked after decoding entities and escapes; raw HTML is displayed as escaped text. Remote images require HTTP(S). Local images render only when the host attached raster data for the exact Markdown target; raw data URLs and unresolved local paths show alt text. Every code fence and highlighted line escapes text.
Why: a document with `<script>` or `javascript:` URLs would otherwise execute inside the review page and read its `/ask` token.
Coupled: components/browser-pages/src/markdown-review.ts
Verify: components/browser-pages/tests/markdown-review.test.ts, components/browser-pages/tests/markdown-render.test.ts
