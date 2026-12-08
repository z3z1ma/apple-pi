# Activity

Install Apple Pi, then tell an agent:

> Set up the activity factory in this workspace. Read my GitHub notifications, my Slack Activity feed, and my Atlassian notification bell. Do not ask me which repos, channels, projects or spaces to follow. Those settings already live in the products. Store new items, wake a Triage agent, and show me the feed. Do not write back to any provider.

## What it reads

| Feed | How |
|---|---|
| GitHub | The signed-in user's notification inbox. |
| Slack | The signed-in user's Activity feed. One browser sign-in, then the saved session. |
| Jira and Confluence | The signed-in user's Atlassian notification bell. Same feed, product is on each item. |

No second watch list. If you mute something in the product, it stops arriving here.

## Agent steps

1. Create one activity task. Put the inbox database in that task directory.
2. Start one Triage trajectory.
3. Download the recipe at `ee42c3a4` from `https://github.com/z3z1ma/apple-pi` into that task. Use `examples/activity/` (`inbox.ts`, `poll.ts`, `github-attention.ts`, `providers/github-attention*.ts`, `providers/slack-attention*.ts`, `providers/atlassian-attention*.ts`, `slack-session.ts`, `slack-browser-transport.ts`).
4. GitHub: poll `GET /notifications` for the authenticated user. No repository list.
5. Slack: if `~/.apple-pi-activity/slack-session.json` is missing, run `node examples/activity/slack-browser-login.ts` and let the human sign in. Then poll `activity.feed` with `mode=chrono_v1`.
6. Atlassian: poll the persisted notification query `notificationGroupsClientFeedQuery` with the existing Atlassian API token. Page with `pageInfo.endCursor`. Do not scan projects or spaces.
7. Commit observations and the cursor together. A repeated item is not a new item. Print one line when something new is stored. Do not print the item.
8. On that line, Triage reads the inbox and records pass, link, or a draft task. It does not post to Slack, Jira, Confluence or GitHub.

Stop a feed by removing its service file. The inbox stays.
