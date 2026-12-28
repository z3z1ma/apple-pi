# GitHub Reviews

You asked for changes yesterday. The author pushed again. **Which PRs need another look?** This shared desk compares the last commit you reviewed with the current head, alongside direct requests, team requests and drafts. Follow a thread into the diff or send an agent to review a specific range. **Review & comment** lets the agent post directly on GitHub.

![Demo queue with a changed head selected](preview.webp)

## Start without GitHub

Open **Apps → App library → GitHub Reviews → Add to Apps**. That copies one file, `shared/apps/Reviews.html`. It doesn’t run code, start an agent or connect GitHub. Open the app and review the source. Choose **Worker · Off → Enable worker** after inspecting the background code. This lets the worker handle the sample queue and shared marks. On a fresh install it makes no GitHub requests until you choose an account and confirm a read.

Choose **Try 5 sample PRs**. Open _Retry interrupted tile downloads_. Choose **Since your review** and open `src/tiles.ts` to see the one-line fix. Close the diff with Escape and scroll down to read the discussion. Then snooze the PR. Find it under **Snoozed** and restore it. Demo mode keeps local marks in shared app state but disables GitHub links and agent reviews. Choose **Manage → Clear desk** to leave the demo.

## Connect one GitHub.com reviewer

**Use a trusted private workspace.** Only an owner can use the HTML page. Assume the snapshot and triage are accessible to other workspace users and agents. Queue sync reads private PR titles, authors, file paths and stats, checks, reviews and commit metadata. Sync doesn't download code, save credentials or post. Opening files, loading a diff or starting an agent is separate. Code and comments can remain in shared command or agent history.

Sign in with `gh` on the host. The host process needs `gh` on its PATH (`node` too for live details) and access to the intended organizations. Choose a mode below. Reviews asks GitHub.com which account `gh` is using and shows you the login before it reads pull requests. If it’s the wrong account, cancel and use `gh auth switch --hostname github.com` on the host. Never enter a token in Reviews.

- **Read once** saves a snapshot. Choose **Manage → Read once** to refresh it on demand.
- **Keep in sync** reads now and lets the worker check GitHub on host startup and every five minutes, even with the app closed. No agent or model required. **Manage → Stop polling** keeps the snapshot and marks. You can resume with **Keep in sync**.

## Add to navigation

Choose **Add to navigation** for GitHub Reviews. The badge counts **For you**, excluding local reviews and snoozes. It reflects the last snapshot, including sample PRs in demo mode. The worker updates it without an open page; an expired snooze can take until the next tick to appear. A failed sync keeps the last successful queue.

Open the destination to switch queues in the sidebar or choose a repository across all queues. Repository shortcuts show up to 490 repositories; search in **All** for the rest. In the page itself, `repo:owner/name` matches a repository exactly. Clear the search to remove that filter.

## Work through the queue

- **For you** shows direct requests and PRs whose head changed since your review. A different SHA could be a rebase. It doesn't prove your feedback was addressed. Drafts and team-only requests have their own queues. Use **All** to search across queues by repository, title, author or number.
- Select a PR to see why it's here, checks, your review, the current head and base branch. Initial file stats describe the **whole PR**. If the queue changes while you're reading, choose **Show updates** to load the new snapshot.
- **Open PR on host** and **Compare on host** launch GitHub in the host's browser (`open` on macOS or `xdg-open` on Linux). Compare uses the previously reviewed commit and the current head. To open elsewhere, expand **GitHub links** and copy the URL.
- **Mark reviewed locally** and **Snooze** change the shared desk, never GitHub. Snoozes end tomorrow at 09:00 in the host's time zone. A new head, transition out of draft or new direct request clears both marks on the next sync. PRs that leave the snapshot lose local state. The desk rejects local actions on a superseded cached head.

### Read the diff and discussion

Open a file or choose **Load diff & discussion**. Reviews reads GitHub directly; no checkout required. The file picker, unified and split layouts, wrapping and line selection are the native Git controls. The discussion below the files includes PR comments, submitted reviews and inline threads. Filter to open threads, or jump from a current thread to its file. **Reload** fetches new details. Sync refreshes the queue, not the discussion.

**Since your review** compares the reviewed commit with this head. It requires the reviewed commit to be an ancestor; after a rebase try **Show full PR**. The discussion always belongs to the whole PR. Outdated threads aren't pinned to current lines, and old-side threads aren't pinned to a different base.

### Review with an agent

**Review & comment** starts a paid agent immediately, without a composer step. The agent is asked to post actionable findings directly on this PR as the signed-in GitHub account, preferably inline, and report links here. It checks the account and head before posting and is not asked to approve, request changes or resolve threads. These are instructions, not a permissions sandbox. Use only with repositories you're authorized to share with the model provider.

- To decide what gets posted, change **Post directly** to **Choose comments** before starting. The agent is asked to offer a **Post** or **Skip** choice for each finding. Open **Review decision** or go to **Decisions** to answer.
- **Read only** asks for findings in Apple Pi without GitHub writes. Your mode stays selected in this page; changing it doesn't change existing runs.
- To focus on specific lines, click a line number in the diff. Shift-click to extend within the hunk. Choose **Review selection**, optionally add a question, then start the review.

Choose the agent's name to see its status, requests and recent conversation. **Open record** shows the full exchange. The desk matches the first line of the brief to repository, number and head, preferring the newest exact match. If only an earlier head matches, **Draft re-review** prepares a follow-up in the composer using the selected mode (default: **Post directly**).

## Coverage and recovery

The collector unions `user-review-requested:@me`, `reviewed-by:@me` and `review-requested:@me` for open PRs by other authors. It infers team requests by subtracting direct requests. Only the latest submitted review counts, not issue comments. It reads up to 250 recently updated results per query, flags detected truncation and previews the first 20 files per PR.

Detail reads cover up to 100 PR files (300 in a comparison), the latest 50 comments, 50 submitted reviews and 50 threads with the first 20 comments each. The app flags missing patches, detected truncation and omissions needed to keep the result under 1 MiB. It checks the viewer, open PR, head and base around the file read. These checks are not an atomic snapshot.

GitHub indexing can lag. Partial loss of access can look like missing PRs. The collector verifies the viewer on each page. An account mismatch or failed query keeps the previous snapshot. Check `gh` authentication, organization access, network and rate limits. Check the sync time and open **Worker** for run history. The worker serializes settings, sync and triage across pages. A submitted request can finish after you close Reviews. If a run is interrupted, check the saved queue before retrying. A badge interrupted between saving and publishing catches up on the next worker run.

## Pause, update or remove

- **Manage → Stop polling** turns future GitHub checks off and keeps the worker available for local actions. **Pause** in the host’s worker controls suspends the whole worker, including local actions. Check queued work before resuming. Review agents run independently.
- To change accounts, stop polling and choose **Manage → Clear desk**. This clears the current snapshot and marks, not state history, command logs, agents or credentials. Older revisions can contain private metadata.
- **Remove** in the library removes the app and unregisters its worker. Add it again to update. The same app identity retains the saved desk; **enabling the worker again resumes GitHub reads if the desk was in sync mode**.
- Upgrading from the old service-based package? Stop polling **before** removing that copy. If it won’t open, use **Stop service** in its library entry for an unchanged registration. Otherwise move `shared/services/github-reviews` out of `services/` and check Commands for setup and polling to end before moving `shared/github-reviews/.active` aside. The new app doesn’t import the old `shared/github-reviews/desk.json` or restart that service. Preserve or remove that private file separately.

## How it works

`Reviews.html` declares the title, icon and a startup, five-minute and manual worker. The page submits settings and triage with `applePi.worker.run`, then checks the specific run’s receipt. The worker checks the saved desk version for setup and the PR head for local actions. It calls `gh` through `applePi.run` only for GitHub reads. It stores the queue and last successful check in `applePi.app.state` and publishes a badge with `applePi.app.setBadge`. The page watches the saved values, offers queues through `applePi.app.sidebar` and loads details only on demand. The worker never starts reviewers or posts to GitHub.
