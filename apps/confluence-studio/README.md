# Confluence Studio

Read a page against its sources, try an edit and decide what to publish. **Live publication creates new pages only.** A revision of an existing page becomes a separately titled review copy. Studio never overwrites, moves or deletes the original.

![Fictional night ferry plan with two editorial suggestions and a route chart](preview.webp)

## Try it without an account

Open **Apps → App library → Confluence Studio** and review the page and [helper](confluence.mjs) before trusting them. The first screen is always the fictional **Harbour ops** space. Opening it makes no Confluence or model calls.

1. On **Night ferry pilot**, select the first highlighted time. In **Review**, open **Sailing times · v12** to check the quoted departure. Accept or dismiss the suggestion. Accepting changes just that passage, not the boarding table.
2. Choose **Edit** to fix the table. The source is Markdown; use the toolbar or ⌘/Ctrl+B and ⌘/Ctrl+I. A live preview appears alongside the draft, or in the notes drawer on smaller screens. **Checkpoint** keeps a named point in the draft history.
3. Compare the draft with its source in **Changes**. Choose **Versions** for another baseline. In Changes, **… → Restore** replaces the draft with that baseline and keeps a checkpoint of the previous draft.
4. Choose **Stage** and inspect the diff. Stage another page to build a queue. Editing a staged page unstages it. Open the project name or staged count to return to the queue. **Simulate publish** only advances the sample version in this tab.

**Projects → Fresh sample** opens another copy. `/` focuses page search. On narrow screens use the left drawer for pages and the right drawer for suggestions, preview and versions. Escape closes dialogs.

## Read a real space

The host needs Node.js 26+ on PATH, the host-provided `apple-pi` CLI and an authorized Atlassian Cloud MCP server named `atlassian`. Configure `https://mcp.atlassian.com/v2/mcp` on the host, not in the page. The app neither asks for nor stores a token. The App library puts the page in `shared/apps/` and the helper in `shared/confluence-studio/`. Trust in the page doesn't pin helper contents.

- **Connect → List sites** uses the host's signed-in account. Select a site, then a space. Reading requires Confluence access and the server tools `getAccessibleAtlassianResources`, `getConfluenceSpaces`, `getPagesInConfluenceSpace` and `getConfluencePage`. **Search Confluence** additionally uses `searchConfluenceUsingCql`. The helper discovers argument names and formats at runtime. Missing tools, incompatible schemas and authorization errors can prevent these operations.
- The tree covers loaded pages. Children whose parents haven't loaded appear at the top level. Load more where a cursor is available. Typing filters loaded titles and open bodies locally. **Search Confluence** explicitly sends a query scoped to this space. Opening a page fetches a snapshot, not a subscription.
- **Check latest** compares a fresh source with your draft. Adopting it replaces the working draft, clears its stage and retains the draft and old source in Versions. Versions is a history of snapshots observed or checkpointed in this project, not the site's complete history.
- The reader supports a subset of Markdown and a text projection for ADF-only reads. Page HTML, links, macros and external images aren't executed or loaded. Rich structures, nested lists, formatting and media may be missing or simplified. Inspect the source before relying on a conversion. **… → View or copy Markdown** works without publishing. **Attach snapshot to composer** asks Apple Pi to preview an attachment, not to send a message.

## Projects and privacy

**Add to project** groups source pages for a review. Editing adds the page automatically. **New page** starts a draft with a title and optional parent; it doesn't make an external write. **Projects → New project** starts a separate working set in this space. Choose a different space through **Spaces**.

Drafts and checkpoints are **in this tab until you save**. Choose **Save** (⌘/Ctrl+S) to store project members, including their source text, draft history, review evidence and queue, in shared Apple Pi app state. Unrelated browsing results aren't saved with the project. Open it again with **Projects → Open saved project**. Concurrent saves use revision checks: if a save conflicts, open the saved version to compare. Unsaved work remains in a separate local copy. Large projects may exceed the single-save limit; split the working set or copy drafts out first.

Use a workspace where the material belongs. Reads, commands, search terms, publication receipts and editor requests can leave workspace records **even without Save**. Other people and agents may have access. Removing the app doesn't erase earlier records, revoke account access, stop existing agents or remove published pages. There is no worker, polling service or automatic save.

## Ask an editor

This is a **real, optional paid action even in the sample**. Select text in Read or Edit, then **Ask editor**. Confirm the exact passage in the source field; ambiguous selections must be reselected there. Choose Fact check, Clarity or Consistency and a published source snapshot. The entire source is initially selected; narrow it before **Review request**. Check the packet, including the two page identifiers, before starting one workspace agent. The selected text and instructions enter workspace history and go to the configured model provider.

The editor is asked for one response using only that evidence. This is a request, not a sandbox or hard spending limit. There's no automatic application. Choose **Check again** or **Review → Check editor result**. Studio checks the first run for a proposed replacement and an exact quote from the supplied excerpt. A matching quote establishes provenance, not truth. Inspect the source and run yourself. If the draft changed, a stale suggestion cannot be applied. Identical requests reuse the reservation instead of spending again. If a launch is uncertain, check the named agent in the roster. Clearing the request or closing the app doesn't stop it; use agent controls to stop it.

## Publish with care

Live publication requires `createConfluencePage` with Markdown support, permission to add pages at the destination and read access for confirmation. Review and authorize each staged page separately. Check the site, parent, title, diff, full Markdown and likely audience. A copy **doesn't carry over restrictions, comments or history** and may be visible to more people than the original. A write may notify readers. Studio won't attempt an in-place update: a last-minute read alone cannot protect someone else's concurrent edit.

Before dispatch, the app reserves the site, space and title in shared app state. It checks the returned page ID, title, space, requested parent (if specified) and initial version by reading back the new page. This doesn't verify visual equivalence. Open the new page to check it. Save again to retain the changed project queue.

If confirmation fails or the app closes mid-write, **don't retry blindly**. Search the destination in Confluence and check the host command record. An uncertain reservation blocks another submission under the same title in this installation. A changed title is a different request and can create a duplicate. No automatic retry or rollback runs.
