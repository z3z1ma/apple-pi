# Slack personal attention — supported API gap

**Status: blocked; no faithful supported personal Activity adapter identified.** Do not install or enable a Slack source as personal attention using the existing channel-history recipe. Keep Slack personal attention off, not a healthy source that returns no events. The operator can continue reviewing Slack's native Activity and DMs directly.

## What V1 meant by attention

Read-only inspection of sibling V1 `apple-pi/components/session-state/src/activity-sources.ts` (`readSlack`, `SLACK_KINDS`) and `docs/session-state.md` establishes that V1 was built around the signed-in operator's own activity feed (both read and unread notifications), plus unread human and app DMs. It was not a configurable list of channels to scan. V1 used provider-specific feed entries and notification timestamps for identity, grouped messages by thread (DMs by conversation), and classified:

- Personal and user-group mentions, keywords, thread replies, list assignments/mentions and external channel invites as direct.
- Channel-wide mentions and reactions as non-direct.
- Human DMs as direct, app DMs as non-direct; own messages excluded.

V1 intended to respect Slack subscriptions/settings and did not mark source items read. Its feed and unread-count interfaces were undocumented web-client interfaces, not a supported public app integration contract. Its bounded polling and enrichment also did not guarantee lossless coverage. These observations describe semantics, not an implementation contract for V2.

## Supported surfaces considered

References below are known official Slack documentation entry points, not results of live queries or freshly verified documentation. No network, workspace, account, credential or session was accessed for this assessment. Recheck current provider documentation and app approval requirements before proposing a new integration.

| Supported surface | What it can provide | Why it is not V1 personal attention |
|---|---|---|
| [Web API methods](https://docs.slack.dev/reference/methods/) | Documented app API catalog. | No documented equivalent identified for listing the human operator's combined read/unread Activity feed and notification settings. |
| [Events API](https://docs.slack.dev/apis/events-api/), [`app_mention`](https://docs.slack.dev/reference/events/app_mention/) | App-directed mentions; with authorized subscriptions, other documented message/reaction events. | An app mention is addressed to the app, not the human. User-authorized event delivery is determined by app scopes and subscriptions, not the person's native Activity notification decisions, and is not a historical inbox. |
| [`message.im`](https://docs.slack.dev/reference/events/message.im/), [`message.mpim`](https://docs.slack.dev/reference/events/message.mpim/) | Events for authorized DM conversations. | Message arrivals are not unread-only notifications; access for a given app/user grant is not evidence of notification eligibility. No faithful combined Activity + unread DM stream. |
| [`search.messages`](https://docs.slack.dev/reference/methods/search.messages/) | Authorized message search. | Search predicates are not the user's Slack notification policy; do not substitute mention/keyword queries or message scans for personal subscriptions. |
| [`conversations.info`](https://docs.slack.dev/reference/methods/conversations.info/), [`conversations.history`](https://docs.slack.dev/reference/methods/conversations.history/) | Scoped conversation metadata and messages. | Even if a user grant exposes some read state, enumerating and polling conversations is not the operator's notification feed. It misses classes of attention and can include messages the user would never be notified about. |

The Events API could support a separately named **app-addressed inbox** for collaboration with an explicitly installed app, or an expressly scoped event subscription recipe. It would require its own authorization, delivery/deduplication/gap semantics and acceptance criteria. It is not proposed as a replacement here. Slack's human-visible native Activity UI remains the faithful human review surface; no UI automation or private web-client session integration is proposed. User-controlled email notifications, if enabled by the user, would at most be a separately labeled partial delivery channel; they are not equivalent to the native feed either.

## V2 disposition

- `examples/activity/providers/slack.ts` and `slack-read-client.ts` are a **public-channel history** contract, not personal attention; their `directUserId` string match is not evidence that Slack notified the user. Their workspace/channel scope and cursor describe history windows, not an attention cursor.
- `slack-shadow.ts` and the existing Slack session shadow/service recipes consume that history. They are not personal sources even if configured with the user's identity. Do not enable them through a personal attention installer or transfer their history cursor into a future personal source.
- No normalized Slack personal adapter is implemented: a mock claiming a supported feed would fabricate a provider contract. No changes to live collection, authorization, runtime state or services are made here. If a documented personal interface becomes available, require explicit user/admin approval, a stable notification identity and continuation contract, a bounded read-only adapter with deterministic mock tests, and evidence that read/ack state is unchanged. Introduce a distinct source identity and fresh explicitly approved cutoff rather than silently migrating history.
