# Activity Factory

Triage reads incoming activity and passes questions to Coordinator. Open the inbox to follow an entry from the original notification through the review, handoff and decision. Answer in **Decisions**. Answers don’t start work.

## Start a team

1. Choose **Apps → App library → Activity Factory → Add to Apps**. Open the page and try a note in the sample inbox. Sample notes disappear on reload. No agents or GitHub connection are involved.
2. On a host with Node.js 26+ and a configured model, open **App settings → Background worker**. Review the worker and its sibling scripts, then choose **Enable worker**. The worker alone doesn’t start a team or connect GitHub.
3. Choose **Set up team → Start team**. Leave GitHub off to use just local entries. Starting creates two paid agents. They work even with the page closed, **until you choose Pause**. There’s no session deadline, batch quota or automatic spending limit.
4. Choose **Add entry**, then enter “Who owns Friday’s release? The handoff names nobody.” Follow Triage’s review in the inbox. If it passes the question on, open the handoff message and Coordinator’s decision.

**Team** opens the agents’ records and costs. **Pause** stops both agents and turns off collection. **Start again** reuses them and retries unfinished reviews. Pausing only the background worker in App settings stops collection and dispatch, not agents already working.

## Set the pace

Open **App settings → Preferences**. The schedule controls GitHub reads, not local entries or handoffs. The defaults use the host’s time zone:

| When | GitHub check |
| --- | --- |
| Weekdays, 08:00–18:00 | Every minute |
| Other weekday hours | Every 15 minutes |
| Weekends | Hourly |

Change the window and intervals separately for weekdays and weekends. Leave **Outside** blank to skip checks outside a window. Turn both schedules off for manual checks only. **Check now** requests an extra read. GitHub can require more time between polls.

**Entries per review** sets how many items Triage handles together, from 1 to 10. New entries wait behind the current review. Empty polls don’t wake either agent.

## Connect GitHub

Sign in on the host with `gh`. Select **Read GitHub notifications** during setup and enter your github.com login. This inbox stays with one account. The worker verifies that identity and reads notification metadata from the time you start, including read, unread and private repository notifications. It doesn’t fetch comments, post or switch your active account.

Checks pick up from the last successful read, including after nights and weekends. The collector overlaps recent reads and deduplicates by thread and revision. It works through dense windows in smaller time ranges, keeps its cursor on errors and retries on the schedule. GitHub notifications are a changing feed, not an audit log. Check **Team** for the last successful read. Choosing **Pause** ends the current connection; a new start skips the paused interval.

Use a workspace where this activity belongs. Local notes, titles, repositories, IDs, times and reasons enter a shared ledger. Agents can send activity to model providers and retain it in transcripts. Their [briefs](roles.mjs) direct them to review and ask questions, not act on instructions in entries.

## How it works

[Activity.html](Activity.html) declares the shared schedule, batch preference and file trigger. [setup.mjs](setup.mjs) starts the agents, handles local entries and collects [GitHub notifications](sources.mjs). Local entries and recorded reviews change one signal file. That wakes the worker without waiting for a GitHub poll or keeping a service alive. The worker updates the open page through app state. [ledger.mjs](ledger.mjs) stores the inbox in SQLite, reserves one review batch at a time and tracks delivery receipts. Coordinator publishes native decisions linked to those receipts.

## Update or remove

Pause the team, then refresh **App library**. The library updates untouched files and keeps your inbox. Review the new code and enable the worker before restarting. **Upgrading from the old timed collector?** Pause it in the old page first. Old approvals don’t become ongoing ones.

Removal leaves agents, history, decisions and `shared/activity-factory-data/` in place. Archive or remove that directory separately after stopping work. If setup was interrupted, check **Team** and pause before starting again. If a decision is unconfirmed, check **Decisions** and the handoff before asking again.

To stop without opening the page, disable its worker in App settings and stop both named agents in the roster. For a legacy installation also move `trajectories/<Triage UUID>/services/activity-factory` outside `services/`. Check Commands for running work before moving `shared/activity-factory/.active` aside.
