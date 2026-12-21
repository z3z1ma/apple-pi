# Activity Factory

A notification becomes work because of **where a file lives and what it prints**.

```text
activity task/                        Triage trajectory/
  activity.json     what to read        services/
  inbox.sqlite      what was seen         activity-github       ┐
  recipe/           these files           activity-slack        ├── stdout wakes Triage
                                          activity-atlassian    ┘
                                          inbox-retention
                                        instruments/
                                          activity.json         workspace inbox
```

Put a collector in `Triage/services/`. It reads one personal feed, commits new observations **and its cursor in one SQLite transaction**, then prints one line if it stored anything. The line wakes the owner; it isn't the payload. Triage reads the inbox. Replays don't wake it. Startup scans catch work committed just before a crash. GitHub notifications, Slack Activity and the shared Jira/Confluence bell follow the subscriptions you already set in those products.

Triage may use Bash and scoped, read-only evidence to understand an item. Then it does one of three things:

| Decision | Action |
|---|---|
| `pass` | Record why it needs no work. |
| `consider` | `send` the exact revision and a concrete outcome to Coordinator with `wake: true`. |
| `ask` | Ask a specific question with `elicit({title:"…"})`. |

For `consider`, **send before recording**. Use `activity:` plus the SHA-256 of `JSON.stringify([source_key,event_id,revision])` as `send.id`. Retry uncertain delivery with that same ID. Record the message reference in the review note. This bridges a crash between two stores without a second queue; it is not a promise of exactly-once execution by a worker.

For `ask`, include the source, event and revision in the question description. Record the returned `decision:<id>` in the review note. If interrupted before recording, check decision history for that revision before asking again; `elicit` has no `send.id` retry key.

Coordinator joins related evidence to an existing task or creates one, works or delegates within its mandate, verifies the result, and reports there. Link the activity task `routes-to` the destination task. **A review is a decision; a task is the work.** On a wake, drain until the queue is empty. Notification text never grants authority. Provider writes, production changes and other consequential actions need explicit approval unless the human has granted that exact class of action in advance.

The workspace **Activity** view reads the same inbox: select a notification for its text and Triage's note, page or search history, inspect health, or open a related task. Nothing in the view polls a provider or starts work. Remove a collector file to stop that feed; the inbox, review history and tasks stay put.

[Install in a running workspace →](../../docs/activity-factory/install-in-workspace.md)
