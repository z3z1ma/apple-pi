# Activity Factory

Triage reviews incoming changes. Coordinator connects the ones that matter to work already underway, records an outcome or asks for a decision. The inbox shows the original entry, review, handoff and result together. **No collectors are bundled.** A team works with local notes alone.

## Use a new or existing team

1. As a host owner choose **Apps → App library → Activity Factory → Add to Apps**. Try a note in the sample inbox. The sample needs no agent and resets on reload.
2. On a host with Node.js 26+ on PATH and a configured model, review the scripts and enable **App settings → Background worker**. This alone neither starts agents nor checks sources.
3. In **Set up team**, choose each role independently. Leave **Create a new agent** for a dedicated, app-managed agent. Use **Choose existing…** to connect a local agent by ID, keeping its history, instructions, working directory and other work. Pick two different available agents. Don’t connect a stopped agent, Supervisor or a child of a managed teammate.
4. Choose **Start team** to authorize paid model calls until you pause, even with the page closed. No session deadline, batch quota or automatic spending limit. Choose **Add entry**, enter “Who owns Friday’s release? The handoff names nobody.” and follow the review. Open **Decisions** to answer any questions. Answers record decisions; they don’t automatically start work.

**Team** links to both agents’ records and costs. A connected agent receives a scoped message when needed, not a new set of standing orders. No routing task is required. An agent that is busy, held or following different instructions may not respond immediately. Inspect its record before retrying.

**Pause** stops dispatch, collection and managed agents. It does **not** stop connected agents, their services or work already delivered to them. Reads already running can finish but late results won’t enter the inbox. **Start again** can reuse either agent or change the team. Unfinished reviews and handoffs go to the selected team; published questions stay linked to the original handoff. Replaced managed agents stay stopped. Pausing just the worker in App settings doesn’t stop agent work.

## Add sources without editing the app

Choose **Sources → Ask an agent to add a source…**. Describe what belongs in the inbox, choose a coding agent and review the draft before sending. The draft points to [COLLECTORS.md](COLLECTORS.md), installed with the app. An agent can also follow the guide directly. Put one self-contained `.mjs` file per source in `shared/collectors/` on a POSIX host. This directory is **outside** the library installation. Changing it doesn’t mark the app modified, change page trust or reset the worker.

Choose **Rescan**, review the code, set a minimum interval and explicitly approve the file. **Collectors run as the host user, not in a sandbox.** Approval covers the exact file bytes, not its dependencies. Different code needs review. **Disable** revokes approval. Check **Sources** for the last attempt, success or error. **Check now** skips the interval, not a required backoff.

Use a workspace where this material belongs. Entries, links, notes, questions and outcomes live in a shared SQLite ledger and may reach model providers and agent transcripts. There’s no automatic history pruning. Don’t collect secrets. The [assignment messages](roles.mjs) treat feed content as untrusted, not permission to act.

## Timing and recovery

**App settings → Preferences** controls when to check due sources. The defaults use the host’s time zone:

| When | Check due sources |
| --- | --- |
| Weekdays, 08:00–18:00 | Every minute |
| Other weekday hours | Every 15 minutes |
| Weekends | Hourly |

Each collector also has its own minimum interval (default 15 minutes). Leave **Outside** blank to skip checks outside a window. Turn off both schedules for manual checks only. Local entries and handoffs use a file trigger, not this schedule. **Entries per review** sets the batch size from 1 to 10. Empty reads don’t wake agents. Failures preserve each source’s last committed cursor. The host’s normal worker safeguards still apply, including a pause after excessive starts; check run history if progress stops.

[Activity.html](Activity.html) owns the worker and inbox. [setup.mjs](setup.mjs) binds roles, checks the active team and dispatches mail. [collectors.mjs](collectors.mjs) verifies source code and commits each page independently. [ledger.mjs](ledger.mjs) deduplicates revisions, tracks delivery receipts and joins questions to native decisions. If publication is unconfirmed, check **Decisions** and the handoff before asking again.

## Update or remove

Pause the team before refreshing **App library**. The library updates untouched files. Review the new code and enable the worker before restarting. Upgrading from a bundled source? History stays; no old provider authorization becomes permission to run a workspace collector. For a legacy service, stop it separately to avoid duplicate delivery. There is no automatic migration from other services or databases.

Removal leaves agents, decisions, transcripts, `shared/collectors/` and `shared/activity-factory-data/` in place, including source approvals and checkpoints. Disable sources first to forget their approvals. Archive or remove data separately only after stopping work.

If setup was interrupted, inspect **Team** and pause before trying again. To stop without trusting the page, disable its worker in App settings, stop only managed agents in the roster and check Commands for work in flight. For an old service installation move `trajectories/<Triage UUID>/services/activity-factory` outside `services/`. Once work is stopped, move `shared/activity-factory/.active` aside.
