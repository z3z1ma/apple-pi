# GitHub Workbench

**Which change broke this build?** Follow a failing Actions job to the checks on its commit. Compare it with the last passing run you can see, read the source at a known revision, then put the evidence in front of an agent. Workbench reads one GitHub.com repository. It doesn't need a checkout, post to GitHub, rerun jobs or edit your files. For a cross-repository review queue and inline feedback, use [GitHub Reviews](../github-reviews/).

![A failing GitHub Actions run, with the integration job and its failed step selected](preview.webp)

## Open a repository

Add **GitHub Workbench** from the app library. Review the page and `shared/github-workbench/github.mjs` before trusting it. Use a **trusted private workspace** with Node.js 26+ and GitHub CLI (`gh`) on the host PATH. Sign in to `github.com` on the host. Environment credentials can override the interactive `gh` login. The helper uses the signed-in account and read access to repository metadata, Contents (including releases), Actions, Checks, Commit statuses, Issues and Pull requests. Grant only what you need. Missing access can leave a partial result.

In **App settings**, choose **Check gh login**. If the account is wrong, switch it on the host before proceeding. **Find repositories** lists up to 1,000 recently pushed repositories, including a recognized checkout origin first. You can also enter `owner/repo`, a GitHub repository URL or SSH clone address. Never paste credentials. **Save settings** opens the repository. The account name and repository are workspace settings; use the gear to change them. Each helper invocation verifies the login before reading. Don't switch accounts mid-read: several independent GETs make up each response. Enterprise hosts, app-only tokens without a user login and some unusual ref names aren't supported.

Press `/` to filter the current list. Use ↑ and ↓ to move focus, Enter to open, Escape to return. On a narrow screen use the section picker and back button. The repository name opens branch information, read warnings and a selectable GitHub URL for the current item.

## Investigate a failure

Open a failed run in **Actions**. The bars show when jobs ran relative to the start, not dependencies. Select a job to see the failing step. **Investigate… → Read failed jobs, checks & patches** collects failure summaries and a comparison with the earlier passing run suggested by **Compare**. Without a candidate it uses the head commit patch. These are excerpts, not logs. Errors and missing data are shown separately. Inspect the exact message, deselect unrelated material, then **Draft to agent…** to choose a recipient in the host roster. Nothing is sent automatically.

- **Code** and **Commits** follow the chosen revision. Other lists cover the repository. Opening a row or detail tab reads missing details, including file contents, patches, jobs and comments. Filtering, moving focus and previewing the first result don't fetch those details. Use **Load…** on a preview or **Refresh detail → Show update** to replace a loaded detail.
- **Refresh** updates lists, keeps filters and returns to the selected item if it's still there. A previously loaded detail, other than a comparison, is read again. A failed snapshot leaves the old one intact. Choose the repository name to read another branch, tag or SHA. Pins and notes survive branch changes, not repository or login changes.
- **Checks** are the check runs and statuses GitHub returned for the SHA, not necessarily the checks for one attempt or all branch protection rules. **Compare** suggests an older passing run of the same workflow on the same branch with a different SHA when available. Verify the base; you can enter another full SHA. GitHub's three-dot file comparison is relative to the merge base. A shared branch name alone doesn't establish common ancestry.
- **Pull requests** includes changed files and ordinary conversation comments, not review threads. If the head or base moves, reload before relying on a patch. **Releases** shows notes and asset metadata, not asset contents. You can read the tag as a new snapshot.

## Work with an agent

**Pin** keeps the current selection locally, up to six. The current subject and checked pins in **Agent brief…** or **Investigate…** form one request. Choose an investigation, proposed change, issue triage or release assessment. Inspect the entire message, including your direction, source URLs, revision identifiers and excerpts. Each text excerpt is limited to 6,000 characters with an omission mark. Reduce the selection if the brief exceeds 30,000 characters.

- **Draft to agent…** offers the message to your composer. Only you send it. Alternatively, **Pins → Attach pins to composer…** previews a text snapshot for your confirmation.
- **Start paid agent** requires a separate acknowledgment and starts work immediately. Editing the brief clears the acknowledgment. The agent is instructed to work only from supplied evidence and reply in Apple Pi, with no tools or writes. **Prepare a change** asks for a proposed patch and validation plan, not a branch, commit or PR. These instructions aren't a sandbox. Only send material authorized for the workspace and model provider.
- **Agents** shows starts from this page, with links to their records. Closing the app doesn't stop agents. Use the roster to find or stop them; if a start wasn't confirmed, check there before retrying.

## Scope and privacy

Returning in the same window restores the repository snapshot, section, filters, current selection, up to five details, pins and notes from memory. A reload, cache eviction or app update loses this session; the saved account and repository still open on the default branch. No worker or background polling. Discovery checks `git config --local --no-includes` for `remote.origin.url` and returns only a validated GitHub.com name, not the raw remote. **It does not erase history.** Reads run the helper as the app owner. Inputs, private metadata, code and comments can remain in workspace command records. Attachments, messages and agent history can persist and be accessible to others. Removing the app doesn't revoke `gh` credentials. Review helper changes too: trusting the page doesn't pin the script's bytes.

The helper calls `gh api` with GET only. One snapshot covers up to 100 branches, 30 commits, 3,000 file paths (source preferred), 30 runs, 50 open issues from the first 300 mixed issue/PR entries, 50 open PRs and 20 releases. Detail lists generally stop at 300; release assets at 100. Blobs must be UTF-8 without NUL bytes; previews stop at 800,000 bytes. Body excerpts, patches and GitHub responses can be incomplete. Large patches are omitted, not split. Each helper response is capped at 1,000,000 bytes and may trim lists. Check warnings before deriving conclusions from missing data. These are snapshots, not an atomic or exhaustive history.
