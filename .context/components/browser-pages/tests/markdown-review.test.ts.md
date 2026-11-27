## file

The document review test captures the live page from the tool's browser opener before that same opener submits the verdict. Then it checks the saved file returned by the tool using the document renderer and no remaining source screenshot.
Why: submission closes the page server, and the saved file must show the same image without the checkout. A parser-only test would miss dropping image data when opening or saving the review.

The fixture uses a document-relative screenshot with a same-named working-directory decoy, an absolute alias into the repository, and a symlink out of it.
Why: image lookup starts at the document, and the resolved target determines containment. A test with only the escaping symlink would also pass if the reader rejected every alias.
Coupled: components/browser-pages/src/index.ts, components/browser-pages/src/saved-page.ts, components/browser-pages/web/markdown/render.ts
Verify: components/browser-pages/tests/markdown-review.test.ts
