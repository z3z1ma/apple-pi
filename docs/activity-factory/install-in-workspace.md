# Install the Activity Factory

Use a running Apple Pi **workspace** with services and instruments, and Node 26+. This installs files in that workspace, not another host. Nothing is enabled by downloading the example.

> Set up the [Activity Factory](../../examples/activity/README.md). Create one durable activity task and two named trajectories, Triage and Coordinator. Use my approved personal notification feeds, not a second list of repos, channels or projects. Tell me which feeds actually committed a poll.

## 1. Place the files

Use `task_create` and `spawn`; get the **actual** task directory, task ID and Triage trajectory home from the host. Don't guess a UUID or assume the default state directory. Copy `examples/activity/` from a reviewed Apple Pi revision into `recipe/` in the task directory. If all you have is the installed host, fetch just that directory:

```sh runnable
# Set TASK, TASK_ID, TRIAGE_HOME to the absolute directories and numeric ID above.
# Set REV to the full commit SHA you reviewed. Use a fresh destination.
set -eu; umask 077
mkdir -m 700 "$TASK/recipe"
archive=$(mktemp); trap 'rm -f "$archive"' EXIT
curl -fsSL "https://codeload.github.com/z3z1ma/apple-pi/tar.gz/$REV" -o "$archive"
tar -xzf "$archive" -C "$TASK/recipe" --strip-components=3 "apple-pi-$REV/examples/activity"
cp "$TASK/recipe/config.example.json" "$TASK/activity.json"
```

## 2. Bind the account and the pilot

Set `inbox` to `"<absolute task directory>/inbox.sqlite"`. `sources: {}` installs a working empty inbox and view. Add **only** approved source entries. Example entry inside `sources` (replace placeholders, including the two UTC timestamps):

```json fragment
"github": {
  "sourceKey": "github-personal", "policyVersion": "1",
  "initialCutoff": "<approved lookback start>", "approvedUntil": "<pilot end>",
  "pageSize": 50, "maxPages": 5, "timeoutMs": 30000,
  "account": "<approved github.com login>", "gh": "/absolute/path/to/gh"
}
```

Each feed has those first three lines of fields. `initialCutoff` and `approvedUntil` are ISO timestamps such as `2030-01-01T00:00:00.000Z`; choose actual dates with the operator. Use a different `sourceKey` per feed and account. When rotating credentials, verify they still name the approved user; changing users needs a new source and approval. Keep service polling at 60 seconds and local inbox retention at 30 days. Get approval for the account, reviewer/model access, time window, retention and Coordinator's authority **before** enabling collection.

| Entry | Account settings (instead of GitHub's `account` and `gh`) | What is read |
|---|---|---|
| `github` | `gh` must have a GitHub.com credential for `account` with notification access. The collector verifies the token’s login; it does not switch accounts. | Unread ordinary issue/PR/discussion notifications, not PR bodies. |
| `slack` | Absolute `sessionPath` to an already authorized owner-only (0600) Slack session and `browserProfilePath` to its dedicated private Chrome profile. Use `pageSize: 50` or less. | Chronological Activity; title, author and excerpt from the exact referenced message when available. No channel scans. |
| `atlassian` | `site: "https://<tenant>.atlassian.net"` (no trailing slash); `JIRA_EMAIL` and `JIRA_API_TOKEN` in the **service** environment. Use `pageSize: 20` or less. | One personal notification bell for Jira **and** Confluence. |

Slack alone needs Chrome and `playwright-core` resolvable from `recipe/` (for the standalone copy: `npm install --prefix "$TASK/recipe" --ignore-scripts --save-exact playwright-core@1.65.2`). Use the session and profile explicitly provisioned for this purpose, not someone else's browser profile. The example doesn't obtain credentials. Slack Activity and the Atlassian bell use native web-client endpoints, not guaranteed public notification APIs. Respect the organization’s access policy. If an endpoint or approved session is unavailable, omit that feed. Don't paste tokens into JSON, wrappers, chat or logs.

## 3. Start the owners, then install

Give **Triage** and **Coordinator** the decision and handoff rules in the [recipe](../../examples/activity/README.md). Give Triage the actual inbox and recipe paths and Coordinator's actual trajectory name. Have Coordinator link work from this activity task. Pin both trajectories if you want them at hand.

```sh runnable
node "$TASK/recipe/install.ts" "$TASK/activity.json" "$TRIAGE_HOME" "$TASK_ID"
```

The installer initializes SQLite, writes the workspace `instruments/activity.json`, and publishes one executable per configured source plus `services/inbox-retention`. Apple Pi starts discovered executable services automatically while their owner is active and not held. After a crash or restore, services may be waiting in Needs You for the human to start them. The startup guard also applies to never-run workspace-owned revisions; installing a new executable in a running host can start it immediately. The GitHub wrapper, for example, just runs `node <recipe>/collect.ts <config> github`. Services start in the owner's home, not your terminal. If Atlassian credentials live only in Fish, run that wrapper's existing `exec …` command under the approved Fish login environment rather than copying secrets. Review the wrapper before making it executable.

Triage's local commands are `node <recipe>/review-queue.ts <inbox> list 100` and `node <recipe>/review-queue.ts <inbox> record '<JSON>'`. The record takes `source_key`, `event_id`, `revision`, `disposition` (`pass`, `consider` or `ask`), and `note`. Drain until empty; send handoffs/questions **before** recording them. No additional queue service is required.

## 4. Check it, stop it, keep the inbox

Open **Activity** in workspace navigation. A running wrapper isn't proof of ingestion: inspect Health for a successful committed poll, select an observation, and verify Triage's note. An empty mutable feed does not prove complete history. A permanent hold needs investigation, not a cursor reset. Reviews and tasks are separate: the Related work page shows routed tasks, not a claim that every selected item produced one.

```sh runnable
sqlite3 -readonly "$TASK/inbox.sqlite" \
  'SELECT source_key,cursor_version,last_success_at,consecutive_errors,error_code FROM sources;'
# Stop just Slack; its rows and reviews stay in the inbox.
rm "$TRIAGE_HOME/services/activity-slack"
```

At expiry, acquisition stops; the local hourly retention service continues aging rows by receipt time while the host is running. It does not purge host transcripts, tasks or backups. To upgrade, stop old collectors first, preserve the database and its source identities, check for pending work, and deliberately replace service/view files. The installer refuses to overwrite them. Don't reinstall a second writer against the same source, silently extend a pilot or copy someone else's cursor. A restored task needs its trajectory-owned files reinstalled; check Needs You and the service states before restarting collection.

From a source checkout, `node --test test/activity-*.test.ts` exercises the recipe against fixtures, including a real host wake and restart; no provider credentials are needed.

**Slack paging:** a DM bundle can point at a new message without changing its feed timestamp. Each poll checks pages back to the approved `initialCutoff` or the end of the feed, even when ordinary rows on a page fall outside the five-minute overlap. If `maxPages` cannot cover that range, the collector holds the cursor and reports `cursor_gap` instead of claiming success. Size the page budget and pilot window together.
