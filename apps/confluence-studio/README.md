# Confluence Studio

Read pages, compare revisions and draft changes without editing the original.

![Release readiness page with navigation, rendered from synthetic input](preview.webp)

## Connect once

Open **Apps → App library → Confluence Studio**. Review the page and [helper](confluence.mjs) before trusting them. In **App settings**, choose **Find sites**, select the site if needed and **Save settings**. The hostname is a workspace setting, not a credential. The helper resolves it against the host’s authorized Atlassian resources and rejects a missing, ambiguous or mismatched site. Clear the site to stop opening recent pages. **Saved projects** also works without a connection.

Saving a site opens recently updated pages. Returning in this window resumes the reader, search results, draft and checkpoint history without repeating the read. The window’s app list and search can show the active title. This memory belongs to this viewer, is shared across panes and can be evicted; reloading the shell, changing app revision or changing settings can start a new session. **Save** a project explicitly for durable storage. A cold open with a configured site reads recent pages again, never starts an editor or publishes.

## Find a page

Use a workspace where the material belongs. The host’s Atlassian account is used for these reads. **Queries, site names, page contents and commands may enter shared history even without Save.** Typing or pasting alone does not run a search. No model is involved.

- Choose **Recent** or **My pages** (pages you created, newest changes first). Change sites in **App settings**.
- Press `/` to focus the top field. Search by words and press Enter, or paste a full HTTPS page link and press Enter. A link must match the configured site. Supported paths: `/pages/123/Title`, `/pages/viewpage.action?pageId=123`, and `/wiki/x/…` on the content reader. Other query parameters and fragments are removed. Access links, attachments, databases and whiteboards aren't supported.
- Select a result, or use ↓ from the search field and Enter. The search icon returns to that list and position without searching again. **← Page** leaves the list or ignores a pending response; it doesn't cancel a host command. Use **Load more** when the server supplies a cursor. The space picker narrows a search to keys seen in results, not a complete directory.
- The sidebar filters local titles and opened text; Enter opens the first local match. A page already open in a project keeps its draft. **Check latest** compares a fresh source against it. Adopting the new version replaces the draft, clears its stage and retains the old draft and source in Versions. This is a history of observed snapshots and checkpoints, not the site’s full history.
- Use **… → View or copy Markdown** to view or copy a draft, or **… → Attach snapshot to composer** to preview an attachment, not send a message. Page HTML, links, macros and external images aren't executed or loaded. The reader displays a subset of Markdown or a text projection of ADF. Rich formatting and media can be lost; check the source.

### Connection and limits

The host needs Node.js 26+ on PATH, the host-provided `apple-pi` CLI and an authorized Atlassian Cloud MCP server named `atlassian`. Configure `https://mcp.atlassian.com/v2/mcp` on the host, not in Studio. The app neither asks for nor stores tokens. The library installs the page in `shared/apps/` and the helper in `shared/confluence-studio/`. Trust in the page doesn't pin helper contents.

Studio uses `getAccessibleAtlassianResources`, `searchConfluence` and `getConfluenceContent` (full Markdown). It also understands `searchConfluenceUsingCql` and `getConfluencePage`. If the server offers `getConfluenceSpaces` and `getPagesInConfluenceSpace`, **Browse spaces** opens a space-specific project. Its tree shows loaded pages; children with unloaded parents appear at the top. **Load more pages** follows a cursor when available.

Server capabilities vary. Missing page versions cannot ground an editor request. No live publication or model launch was tested.

## Projects and privacy

**Add to project** groups source pages for a review. Editing adds the page automatically. **New page** starts a local draft. In a project that supports staging you can also choose a parent. **Projects → New project** starts a separate working set. A site-wide project can include several spaces and has no publication destination.

Drafts and checkpoints are **in this tab until you save**. Choose **Save** (⌘/Ctrl+S) to store project members, including their source text, draft history, review evidence and queue, in shared Apple Pi app state. Unrelated browsing results aren't saved with the project. Open it again with **Saved projects**, then choose the project. Opening a saved project does not read Confluence. For a space-specific project, run a search on that site to check server capabilities again. Concurrent saves use revision checks: if a save conflicts, open the saved version to compare. Unsaved work remains in a separate local copy. Large projects may exceed the single-save limit; split the working set or copy drafts out first.

Use a workspace where the material belongs. Reads, commands, search terms, publication receipts and editor requests can leave workspace records **even without Save**. Other people and agents may have access. Removing the app doesn't erase earlier records, revoke account access, stop existing agents or remove published pages. There is no worker, polling service or automatic save.

Use **Edit** for Markdown with preview and **Checkpoint** for local history. Compare the draft to a source or checkpoint in **Changes**. **… → Restore** keeps a checkpoint before replacing the working draft. The Apple Pi sidebar lists drafts across open projects when available. In narrow panes, the page browser and editorial margin open in drawers.

## Ask an agent

**Ask agent** prepares a question about selected text, or the changed lines against the chosen baseline, or the page itself. Check the excerpt and edit the question. **Choose agent** opens Apple Pi’s roster. **Open draft** places the request in the composer, addressed but unsent. Nothing is sent until you send it. The app clips long evidence and marks the cutoff.

For a proposed replacement that returns to the page, choose **Request an edit…** instead. This is an optional **paid agent launch** with a separate confirmation. Confirm the exact passage in the source field; ambiguous selections must be reselected there. Choose Fact check, Clarity or Consistency and a published source snapshot. For short drafts, **Select full draft** is also available. The source selection starts with up to 12,000 characters; check or narrow it before **Review request**. Check the packet, including the two page identifiers, before starting one workspace agent. The selected text and instructions enter workspace history and go to the configured model provider.

The editor is asked for one response using only that evidence. This is a request, not a sandbox or hard spending limit. There's no automatic application. Choose **Check again** or **Review → Check editor result**. Studio checks the first run for a proposed replacement and an exact quote from the supplied excerpt. A matching quote establishes provenance, not truth. Inspect the source and run yourself. If the draft changed, a stale suggestion cannot be applied. Identical requests reuse the reservation instead of spending again. If a launch is uncertain, check the named agent in the roster. Clearing the request or closing the app doesn't stop it; use agent controls to stop it.

## Publish with care

A site-wide project or a server with only `createConfluenceContent` does **not** support publishing here. Live publication requires a specific space, `createConfluencePage` with Markdown support, `getConfluencePage` for confirmation, and permission to add and read pages there. Existing pages become separately titled review copies, never in-place edits. Review and authorize each staged page separately. Check the site, parent, title, diff, full Markdown and likely audience. A copy **doesn't carry over restrictions, comments or history** and may be visible to more people than the original. A write may notify readers. Studio won't attempt an in-place update: a last-minute read alone cannot protect someone else's concurrent edit.

Before dispatch, the app reserves the site, space and title in shared app state. It checks the returned page ID, title, space, requested parent (if specified) and initial version by reading back the new page. This doesn't verify visual equivalence. Open the new page to check it. Save again to retain the changed project queue.

If confirmation fails or the app closes mid-write, **don't retry blindly**. Search the destination in Confluence and check the host command record. An uncertain reservation blocks another submission under the same title in this installation. A changed title is a different request and can create a duplicate. No automatic retry or rollback runs.
