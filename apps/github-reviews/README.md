# GitHub review desk

An Apple Pi workspace instrument for the question **what needs another look?** It watches github.com for one reviewer. Open **Reviews** in the workspace, not in a standalone browser. No npm dependencies, webhook, checkout or ongoing model use required.

**For you** puts direct requests and changed heads after your own review ahead of team traffic. Pick a PR to see checks, your previous review, the current head, the base branch and the size of the *whole* PR. Compare the two Git commits on GitHub when the head changed. A changed SHA can mean a rebase; it doesn't prove the author addressed your feedback. Use **All** to search across queues. Drafts have their own queue.

- **Mark reviewed locally** and **Snooze** are shared desk state, never GitHub reviews. Snooze ends at 09:00 tomorrow in the host's time zone. A new head, transition out of draft or new direct request clears both on the next sync. A stale button targeting an older cached SHA is refused. PRs leaving the snapshot lose their local state.
- **Open** and **Compare** launch the host's browser (`open` on macOS, `xdg-open` on Linux). On another machine, use the copyable GitHub links instead.
- **Ask agent to review** proposes a paid agent run for that exact head. The brief asks for a read-only review and a head check before and after, not a GitHub submission. Use only with repositories you're authorized to share with the model provider. It's a prompt, not a permissions sandbox. The latest matching agent is linked from that revision. Review the proposed action in the composer; granting direct actions can skip confirmation.

## Install

From this directory, on the host with Node.js 26+, Apple Pi with `applePi.run` and a **trusted private workspace**. Pick **one** mode. The default profile's shared home is shown here; substitute the real one if different. To inspect the generated files without registering anything, use a fresh temporary directory instead.

```sh
home="$HOME/.apple-pi/shared"
node install.mjs demo "$home"                     # synthetic, no gh or agent reviews
# OR, with gh authenticated to github.com on the host:
node install.mjs snapshot "$home" YOUR_GITHUB_LOGIN # one read
# OR:
node install.mjs live "$home" YOUR_GITHUB_LOGIN     # read now, then every 10 minutes
```

Private PR metadata (titles, authors, file paths and stats, review and commit metadata) is visible to workspace users and agents. The collector never stores credentials or fetches code. `gh` must be on the host service PATH with access to the intended organizations. Each page checks the authenticated viewer against the supplied login. An account mismatch or request failure keeps the previous snapshot and shows an error. Loss of partial access can also look like missing PRs. Check the freshness stamp if a service stops. Like other workspace services, it can require human approval to resume after a crash or Stop all.

## What gets installed

The installer copies the runtime, so the checkout and creating agent can go away. It refuses overwrites. No automatic software updates.

| Relative to the shared home | Role |
| --- | --- |
| `instruments/Reviews.html` | Sandboxed page; reads a local snapshot and looks up matching agent conversations. |
| `services/github-reviews` | Live mode only. Host-managed polling process; a healthy loop emits no agent messages. |
| `github-reviews/` | Local script `desk.mjs`, `desk.json`, writer lock and uninstall records. |

The page asks for confirmation before changing shared triage or opening a host link. It passes `{repo, number, head, action}` to `applePi.run` as a single argument. A fixed command pipes that JSON to `node github-reviews/desk.mjs act` from the shared home; no PR data goes into the command text. This confirmation is part of the page, not an access restriction on the script. Agent reviews still use the composer.

The collector unions `user-review-requested:@me`, `reviewed-by:@me` and `review-requested:@me` for open PRs by other authors; team requests are inferred by subtracting direct requests. It reads up to 250 newest-updated results per query and previews the first 20 files per PR. The desk flags detected truncation. GitHub search indexing can lag. Only the latest submitted review by the viewer counts; issue comments aren't reviews. Team-only requests with no changed review stay outside **For you**. No GitHub notifications are marked read.

## Stop and remove

```sh
node install.mjs remove "$home"
```

After the service stops, delete **only** `$home/github-reviews/` to erase the runtime and snapshot or make room for a fresh install. The command refuses to unlink modified registrations. Removing the app doesn't erase host history, stop separately spawned agents or revoke GitHub credentials.
