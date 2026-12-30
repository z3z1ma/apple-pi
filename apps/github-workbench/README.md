# GitHub Workbench

**Which change broke this build?** Follow a failing Actions job to the checks on its commit. Compare it with the last passing run you can see, read the source at a known revision, then put the evidence in front of an agent. Workbench reads one GitHub.com repository. It doesn't need a checkout, post to GitHub, rerun jobs or edit your files. For a cross-repository review queue and inline feedback, use [GitHub Reviews](../github-reviews/).

![Sample Build & test run 842, with the Integration job selected in the timing diagram and a failed transfer step](preview.webp)

## Try the failure offline

Open **Apps → App library → GitHub Workbench → Add to Apps**. Review the page and `shared/github-workbench/github.mjs` before trusting it. The app starts with the fictional `harbor/relay` project. No setup, worker, network or agent is needed for the sample.

1. In **Actions**, open **Build & test #842**. The bars show when jobs ran relative to the start, not their dependencies. Select **Integration** to inspect its failed transfer step. Choose **Pin**.
2. Choose **Checks**. The second request restarted at byte 0 instead of 4096. Pin that check. In **Compare**, the suggested base is passing run #841. Choose **View diff**, select new line 8, Shift-click line 9, and choose **Review selection**. Check that the brief quotes the two lines and includes both pins. Close without sending anything.
3. Choose **Open source** with `src/upload.ts` selected. Click line 5 and Shift-click line 9. Choose **Agent brief… → Prepare a change**. The sample lets you inspect the exact request, not send it. In **Pull requests → #126 → Changes**, compare the proposed fix with your diagnosis. **Issues → #124** has the reproducer. The sample includes patches for this incident, not every historical commit.

Press `/` to filter the current list. Use ↑ and ↓ to move focus, Enter to open, Escape to return. On a narrow screen use the section picker and back button. The repository name opens branch information, read warnings and, for real data, a selectable GitHub URL for the current item.

## Read a repository

Use a **trusted private workspace**. Install Node.js 26+ and GitHub CLI (`gh`) on the Apple Pi host's PATH. Authenticate `gh` for `github.com` on the host with the account and organization access you intend. Never put a token in this page. Host environment credentials can override the interactive `gh` login. The helper uses the signed-in user and read access to repository metadata, Contents (including releases), Actions, Checks, Commit statuses, Issues and Pull requests. Grant only what you need. A missing or inaccessible section can leave a partial result.

Choose **Connect GitHub**. Workbench checks the active `gh` login and looks for a GitHub.com `origin` in the host working directory. It uses `git config --local --no-includes` and returns only a validated `owner/repo`, not the raw remote. Check the account and repository, then press Enter or **Open repository**. If the account is wrong, close and switch it on the host. The helper rechecks the login before each request. Don't switch accounts mid-read: several independent GETs make up each response. Enterprise hosts, app-only tokens without a user login and some unusual ref names aren't supported.

- No matching origin? Paste a GitHub repository URL, SSH clone address or `owner/repo`, or choose **Browse recent repositories** to read up to 100 accessible repositories ordered by last push. Filter locally and press Enter to select the first match. Open **Branch, tag or commit** to override the default branch.
- **Code** and **Commits** follow the chosen revision. Other lists cover the repository. Opening a row or detail tab reads missing details, including file contents, patches, jobs and comments. Filtering, moving focus and previewing the first result don't fetch those details. Use **Load…** on a preview or **Refresh detail → Show update** to replace a loaded detail.
- **Refresh** updates lists, keeps filters and returns to the selected item if it's still there. A previously loaded detail, other than a comparison, is read again. A failed snapshot leaves the old one intact. Closing the dialog discards the snapshot, not a command already running. Click the repository name to change revision or **Switch repository…**. Pins and notes survive reads under the same login and repository, including branch changes. Switching repositories, accounts or returning to **Use sample** clears them.
- **Checks** are the check runs and statuses GitHub returned for the SHA, not necessarily the checks for one attempt or all branch protection rules. **Compare** suggests an older passing run of the same workflow on the same branch with a different SHA when available. Verify the base; you can enter another full SHA. GitHub's three-dot file comparison is relative to the merge base. A shared branch name alone doesn't establish common ancestry.
- **Pull requests** includes changed files and ordinary conversation comments, not review threads. If the head or base moves, reload before relying on a patch. **Releases** shows notes and asset metadata, not asset contents. You can read the tag as a new snapshot.

## Work with an agent

**Pin** keeps the current selection locally, up to six. The current subject and checked pins in **Agent brief…** form one request. Choose an investigation, proposed change, issue triage or release assessment. Inspect the entire message, including your direction, source URLs, revision identifiers and excerpts. Each text excerpt is limited to 6,000 characters with an omission mark. Reduce the selection if the brief exceeds 30,000 characters.

- **Choose agent… → Draft to …** offers the message to your composer. Only you send it. Alternatively, **Pins → Attach pins to composer…** previews a text snapshot for your confirmation.
- **Start paid agent** requires a separate acknowledgment and starts work immediately. Editing the brief clears the acknowledgment. The agent is instructed to work only from supplied evidence and reply in Apple Pi, with no tools or writes. **Prepare a change** asks for a proposed patch and validation plan, not a branch, commit or PR. These instructions aren't a sandbox. Only send material authorized for the workspace and model provider.
- **Agents** shows starts from this page, with links to their records. Closing the app doesn't stop agents. Use the roster to find or stop them; if a start wasn't confirmed, check there before retrying.

## Scope and privacy

No app state, worker or background polling. Closing the page drops its in-memory snapshot, pins and notes. **It does not erase history.** Reads run the helper as the app owner. Inputs, private metadata, code and comments can remain in workspace command records. Attachments, messages and agent history can persist and be accessible to others. Removing the app doesn't revoke `gh` credentials. Review helper changes too: trusting the page doesn't pin the script's bytes.

The helper calls `gh api` with GET only. One snapshot covers up to 100 branches, 30 commits, 3,000 file paths (source preferred), 30 runs, 50 open issues from the first 300 mixed issue/PR entries, 50 open PRs and 20 releases. Detail lists generally stop at 300; release assets at 100. Blobs must be UTF-8 without NUL bytes; previews stop at 800,000 bytes. Body excerpts, patches and GitHub responses can be incomplete. Large patches are omitted, not split. Each helper response is capped at 1,000,000 bytes and may trim lists. Check warnings before deriving conclusions from missing data. These are snapshots, not an atomic or exhaustive history.
