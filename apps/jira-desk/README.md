# Jira Desk

Read a Jira Cloud queue, investigate an issue with an agent or prepare changes for review. **Jira Desk never writes to Jira.**

## Connect once

1. Review `Jira Desk.html` and `jira.mjs` before trusting the install. The helper runs with Node.js 26+; trusting the HTML does not pin the helper. Enable and authorize an Atlassian MCP connection for the app owner in Apple Pi. For the hosted service use `https://mcp.atlassian.com/v2/mcp`.
2. In **Jira Desk → App settings**, use `atlassian` or choose another authorized server. **Find Jira sites** lists accessible `*.atlassian.net` sites. Select one and **Save settings**. This saves the server name, hostname and page size for the workspace, not credentials. Clear the site and save to stop opening Jira automatically.
3. Saving a site or opening the configured app without a session resolves that exact hostname and reads open issues assigned to the connected account. Nothing is fetched until a site lookup or a configured open. Missing access or a changed site never selects a different account or site. On failure check the server, approval and Jira scopes. For a large response, reduce issues per page or narrow the search.

Navigation in the same Apple Pi window resumes the loaded results, current issue, filters, checks, JQL, proposals and agent list without a new search. The queue is a snapshot: refresh for changes. This memory is bounded; changing settings, updating the app, eviction or reloading the window can clear it. An issue title can appear in this window’s app switcher. Session queries and proposals are not durable records.

## Work the queue

- Choose a queue in the sidebar or queue selector. **Recent** covers the last seven days; projects are drawn from results seen on this site. A new search replaces the queue on success. **Load more** continues the last submitted query.
- `/` filters loaded issues. **Search Jira** sends that key or text to the whole site. In **JQL**, Enter runs and Shift + Enter inserts a line. Use the bookmark to save and manage session queries. `J` / `K` move between issues; `Esc` returns to the list. `?` lists shortcuts.
- **Load comments** reads the issue again with its environment and returned comment page. **Source** shows the query, read time and normalized fields. Rich text is flattened; attachments and embeds aren’t fetched. Limits are 40,000 characters per description, 3,000 for environment and 30 comments of 5,000 characters each. **Duplicates** compares only loaded titles, labels and components.
- `X` checks an issue. Shift-click extends a range. Hidden checked rows remain included. **Propose** previews changes for one issue or the selection. Drag a board card to a different status for the same draft editor. Proposed owners and transitions aren’t verified. Check drafts against current Jira data before applying anything yourself.

## Work with an agent

Select text in a report or discussion and press `A` or **Ask about text** to focus the brief on that passage. It includes issue metadata, but leaves out the full description and comment thread by default. Or use **Ask agent** on a whole issue or a checked batch. Review the exact outgoing message, including identifiers and any personal data in free text. The implementation assignment requests a read-only plan; requesting local edits needs a repository and explicit scope and is draft-only.

**Draft to agent** offers a message to a chosen agent in the composer. Only you send it. **Start agent** requires confirmation of that message, shares it with the workspace and model provider, and may incur charges. Agents have ordinary workspace permissions, not a sandbox. They keep running when you leave. Reopen runs from the issue or session, or use the Apple Pi roster to review or stop an agent. If startup is unconfirmed, check the roster before retrying.

The helper uses `apple-pi mcp call` for `getAccessibleAtlassianResources`, `searchJiraIssuesUsingJql` and `getJiraIssue`. Reads, errors, messages and agent activity can remain in workspace history. Use only approved accounts and a workspace where these records belong.
