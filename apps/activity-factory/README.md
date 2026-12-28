# Activity Factory

Give incoming activity a first reader. Triage reviews entries and passes routine ones over. When something needs judgment, Coordinator brings a question into Apple Pi Decisions. The inbox shows the original entry, the review, the handoff message and the decision together.

## Try one entry

1. In **Apps → App library**, add Activity Factory. Review the page and its sibling scripts before opening. The sample uses invented data. Try a note, then reload: nothing has been sent to an agent or a provider.
2. On a trusted, single-owner host with Node.js 26+ and a configured model, choose **Set up team**. Leave GitHub off. Review the scope and choose a duration (one hour by default). Starting creates two ordinary agents and a service. Their model use can cost money, even with the page closed.
3. **Add entry** → “Who should review Friday’s release plan? Ownership is unclear.” Refresh after the agent runs. Look for Triage’s reasoning, then open the handoff and any resulting decision. The model chooses how to classify the entry. An answer records your preference; it doesn't authorize or launch work.
4. Choose **Pause**. Check the agents and Services. Start again to reuse the same team and retry unfinished reviews. No background review requires the page to stay open.

## What you're approving

- **Scope.** Each session runs for 1, 8 or 24 hours. The collector offers at most 12 new batches of up to 10 entries each. Recovery can wake agents again. These are **not** limits on turns or money. Collection can continue after the batch limit. Expiry ends collection and collector wakes, not turns already running or independent messages.
- **GitHub, only if selected.** Sign in separately with the host’s `gh`. Enter the exact github.com login, never a token. The collector selects the named credential and verifies `/user` before each read. It reads personal notifications, including read, unread and private repositories, about once a minute. It stores IDs, times, reasons and repository/title previews. No comments, writes or account switching. The inbox keeps one login; start with separate data to change accounts.
- **Coverage.** Each grant starts now, not at the last successful read. Polls overlap to catch late updates and deduplicate by thread and revision. Notifications are a changing feed, not an audit log. A failed read or a window exceeding ten pages stops GitHub reads until a new grant. Check **Team** for last success; an empty inbox alone proves nothing.
- **Privacy.** Entries and questions can reach model providers, transcripts, command logs and shared decisions. The briefs prohibit autonomous work and treating feed text as instructions. They are not a sandbox. Removing the app leaves the agents, their history and `shared/activity-factory-data/` behind. There’s no automatic deletion. After pausing and checking that work stopped, archive or remove that directory separately. This does not erase host history, cancel decisions or revoke provider sign-in.

## How the parts fit

[Activity.html](Activity.html) passes JSON on stdin to [setup.mjs](setup.mjs) via `applePi.run`. Setup uses the host’s `apple-pi` CLI to spawn idle agents, send the [briefs](roles.mjs) and stop the team. A short executable in Triage’s `services/` starts the collector. Its stdout wakes Triage on batches, not empty polls. [sources.mjs](sources.mjs) handles GitHub. [ledger.mjs](ledger.mjs) stores revisions and dispositions in SQLite. The service sends one retry-keyed handoff per actionable batch. Recording Coordinator’s questions publishes a native decision linked to that message. The page reads decision status from Apple Pi, not a second answer store.

**If interrupted:** refresh first. Check the last review, agent records and Services. Pause before starting again. An unconfirmed decision is not automatically resubmitted: check Decisions and the handoff before asking again. If setup lost a spawn reply, an idle agent may remain; inspect it rather than assuming any agent with a similar name belongs to the team.

**If you no longer trust the page:** stop both agents in the roster. Move `trajectories/<Triage UUID>/services/activity-factory` outside `services/`. Verify no commands are running before moving `shared/activity-factory/.active` aside. Keep modified files for inspection. Never rename a service to another visible executable in the same directory: it could run there too.
