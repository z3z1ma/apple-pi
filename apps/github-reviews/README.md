# GitHub Reviews

**What needs another look?** A shared Apple Pi desk for one GitHub.com reviewer. See direct requests, changes since your last review and team requests without opening every pull request. No repository checkout, webhook or ongoing model use is required.

![Demo queue with a changed head selected](preview.webp)

## Add the desk

On the host, open **Instruments → App library → GitHub Reviews**, choose a data source, then choose **Add** and review the confirmation. Choose **Open** to inspect and trust the instrument separately. After that, find **Reviews** in shared Instruments. The page needs Apple Pi; it doesn't run as a standalone website.

All modes need `node` (Node.js 26 or newer) on the host PATH. Pick one:

- **Demo** uses five synthetic PRs. Try marking one reviewed or snoozing it. No GitHub access, host links or agent reviews.
- **Snapshot** reads GitHub once when added. Local triage remains available, but the data doesn't follow later changes.
- **Live** reads now, then polls about every ten minutes, even when nobody has Reviews open.

For Snapshot or Live, sign in to GitHub.com with `gh` on the host. The host service must be able to find `gh` and read the intended organizations. Enter the account's GitHub username, **not a token**. The collector checks the viewer on every page. It doesn't save credentials or fetch code.

**Use a trusted private workspace.** The snapshot includes private PR titles, authors, paths, file stats, checks, review and commit metadata. Only the owner can use this HTML page. Assume the underlying data and local triage are accessible to other workspace users and agents. Verify that sharing this information is allowed before connecting GitHub.

## Work through the queue

- **For you** shows direct requests and PRs whose head changed since your review. Drafts have their own queue. Team-only requests without a changed review stay out of For you. Use **All** to search across queues by repository, title, author or number.
- Select a PR to see why it's here, its checks, your review, the current head and the base branch. The file stats describe the **whole PR**, not just the work since your review. A different SHA could be a rebase; it doesn't prove your feedback was addressed. When the queue changes while you're reading, choose **Show updates** to load the new snapshot.
- **Open PR on host** and **Compare on host** launch GitHub in the host's browser (`open` on macOS or `xdg-open` on Linux). Compare uses the previously reviewed commit and the current head. To open on another machine, expand **GitHub links** and copy the URL.
- **Mark reviewed locally** and **Snooze** change the shared desk, never GitHub. Snoozes end tomorrow at 09:00 in the host's time zone. A new head, transition out of draft or new direct request clears both marks on the next sync. PRs that leave the snapshot lose local state. An action targeting a superseded cached head is refused.
- **Ask agent to review** proposes a paid agent run for this revision. The brief asks for read-only inspection, head checks before and after, and findings in the conversation rather than a GitHub submission. It's a prompt, not a permissions sandbox. Use only with repositories you're authorized to share with the model provider. Review the proposal in the composer; direct actions can skip confirmation. The desk links to the latest matching agent for that head.

## Coverage and failures

The collector unions `user-review-requested:@me`, `reviewed-by:@me` and `review-requested:@me` for open PRs by other authors. It infers team requests by subtracting direct requests. Only the latest submitted review by the viewer counts; issue comments aren't reviews. It reads up to 250 most recently updated results per query, flags detected truncation and previews the first 20 files per PR. It doesn't mark notifications read.

GitHub indexing can lag, and partial loss of access can look like missing PRs. An account mismatch or failed query keeps the previous snapshot and shows an error. Check `gh` authentication, organization access, network and rate limits. Check the sync timestamp if a service stops. Like other workspace services, polling can require human approval to resume after a crash or Stop all.

## Files, removal and updates

The app library installs an independent copy under the shared home. No checkout or creating agent needs to stay around.

| Path | Purpose |
| --- | --- |
| `instruments/Reviews.html` | Sandboxed instrument. Reads the snapshot and looks up matching agent conversations. |
| `services/github-reviews` | Live mode only. Host-managed polling process. |
| `github-reviews/` | Local script `desk.mjs`, snapshot and triage in `desk.json`, and the writer lock. |

The page asks for confirmation before changing shared triage or opening a host link. It calls `applePi.run` with a fixed command, `node github-reviews/desk.mjs act`, passing the install ID, target and action as JSON on standard input. No PR data goes into command text. The command runs with host authority; the page's confirmation isn't an access restriction on the script.

In **App library → GitHub Reviews**, **Remove** stops polling and removes the page and script, keeping the shared snapshot and triage. **Restore** reuses those data with the currently bundled app. Use Remove then Restore to update; installed copies don't update automatically. To change source or account, Remove, **Erase data**, then add again. Erasing is permanent. It doesn't erase host history, stop separately spawned agents or revoke GitHub credentials. The library won't overwrite unrelated files; check any conflicts or modified registrations before moving them aside.
