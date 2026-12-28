# GitHub Reviews

You asked for changes yesterday. The author pushed again. **Which PRs need another look?** This shared desk compares the last commit you reviewed with the current head, alongside direct requests, team requests and drafts. You can pick up an agent's earlier review without leaving the queue.

![Demo queue with a changed head selected](preview.webp)

## Start without GitHub

Open **Apps → App library → GitHub Reviews → Add to Apps**. That copies the page and scripts to the shared home. It doesn't run them, start an agent or connect GitHub. Choose **Open**, inspect the app and decide whether to trust it. All modes need Node.js 26+ on the host PATH.

Choose **Try 5 sample PRs**. Open _Retry interrupted tile downloads_. Compare the commit under **Your review** with the new head, then snooze the PR. Find it under **Snoozed** and restore it. Demo mode keeps local marks in the shared home but disables GitHub links and agent reviews. Choose **Manage → Erase desk data** to leave the demo.

## Connect one GitHub.com reviewer

**Use a trusted private workspace.** Only an owner can use the HTML page. Assume the snapshot and triage are accessible to other workspace users and agents. The collector reads private PR titles, authors, file paths and stats, checks, reviews and commit metadata. It doesn't download code, save credentials, post reviews or mark notifications read.

Sign in with `gh` on the host. The host process needs `gh` on its PATH and access to the intended organizations. Enter that account's username, **not a token**, and confirm the connection in Reviews:

- **Read once** saves a snapshot. Choose **Manage → Read once** to refresh it on demand.
- **Keep in sync** reads now and registers a host service to poll about every ten minutes, even with the app closed. No agent or model required. **Manage → Stop polling** keeps the snapshot and marks. You can resume with **Keep in sync**.

## Work through the queue

- **For you** shows direct requests and PRs whose head changed since your review. A different SHA could be a rebase. It doesn't prove your feedback was addressed. Drafts and team-only requests have their own queues. Use **All** to search across queues by repository, title, author or number.
- Select a PR to see why it's here, checks, your review, the current head and base branch. File stats describe the **whole PR**. If the queue changes while you're reading, choose **Show updates** to load the new snapshot.
- **Open PR on host** and **Compare on host** launch GitHub in the host's browser (`open` on macOS or `xdg-open` on Linux). Compare uses the previously reviewed commit and the current head. To open elsewhere, expand **GitHub links** and copy the URL.
- **Mark reviewed locally** and **Snooze** change the shared desk, never GitHub. Snoozes end tomorrow at 09:00 in the host's time zone. A new head, transition out of draft or new direct request clears both marks on the next sync. PRs that leave the snapshot lose local state. The desk rejects local actions on a superseded cached head.

### Ask for another pair of eyes

**Ask agent to review** proposes a paid agent run for this revision. Review the brief in the composer; direct actions can skip confirmation. It asks for read-only inspection, head checks before and after, and findings here rather than a GitHub submission. That's a prompt, not a permissions sandbox. Use only with repositories you're authorized to share with the model provider.

Choose the agent's name to see its live status and recent conversation here. **Open record** takes you to the full exchange. The desk matches the first line of the brief to the repository, PR number and head. If only an earlier head matches, **Draft re-review** asks that agent what changed since its last pass. Drafts go to the composer for you to edit and send.

## Coverage and recovery

The collector unions `user-review-requested:@me`, `reviewed-by:@me` and `review-requested:@me` for open PRs by other authors. It infers team requests by subtracting direct requests. Only the latest submitted review counts, not issue comments. It reads up to 250 recently updated results per query, flags detected truncation and previews the first 20 files per PR.

GitHub indexing can lag. Partial loss of access can look like missing PRs. The collector verifies the viewer on each page. An account mismatch or failed query keeps the previous snapshot. Check `gh` authentication, organization access, network and rate limits. Check the sync time and **Manage** for service status. After a crash or Stop all, polling may wait for human approval. If setup was interrupted, reopen Reviews and choose **Stop polling** to clear the unfinished registration before retrying.

## Remove or update

**Stop polling first.** If Reviews won't open, look for **Stop service** in its app library entry. This only works for an unchanged registration. Otherwise check `shared/services/github-reviews` on the host and move it outside `services/`. Verify setup and polling have ended in Commands before moving `shared/github-reviews/.active` aside. Review agents run independently.

- To update, **Remove** the app in the library and **Add to Apps** again. Removing only unregisters unchanged code. The new copy opens the saved queue without restarting polling.
- To switch account or start over, **Manage → Erase desk data** permanently deletes the snapshot and marks. This doesn't erase host history, stop agents or revoke GitHub credentials.

## How the pieces fit

| Path under the shared home | Purpose |
| --- | --- |
| `apps/Reviews.html` | Reads the snapshot through `applePi.files`, checks service and agent state with `applePi.sql`, and embeds native Agent and Conversation views. |
| `github-reviews/setup.mjs` | Handles confirmed setup, refresh, stop and erase. The library never runs it. |
| `github-reviews/desk.mjs` | Collects the queue and handles local actions. |
| `github-reviews/desk.json` | Snapshot and marks. SQLite files serialize writers and watchers. `.epoch` rejects stale setup requests; `.active` prevents removal during setup or polling. |
| `services/github-reviews` | Live only. Apple Pi runs this polling service and stops it when unregistered. |

`applePi.run` uses fixed commands and passes requests as JSON on standard input. Scripts run with host authority. Trusting the HTML doesn't pin external files; inspect local changes before running them. The setup and action confirmations are part of the page, not access controls on the scripts.
