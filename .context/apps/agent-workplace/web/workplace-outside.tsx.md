## file

Outside activity reads its page on demand (`readOutside`), again on every snapshot and mode change, rather than riding the snapshot: items carry excerpts, and the snapshot is sent on every change. Rows group items by conversation and show the newest, with the desk's decision or "With the desk" once delivered. Opening an item goes through `openLink`, the main process's checked link opener. `placeOf` here must match `activity.ts`: a `teams:` conversation is the place whole, because a chat id contains colons, and an Outlook or Outlook calendar conversation is also the place whole, so a rule made from one of those items matches that conversation only.
Coupled: apps/agent-workplace/src/backend/workplace.ts, apps/agent-workplace/web/workplace-desk.tsx, components/session-state/src/activity.ts
Verify: apps/agent-workplace/tests/world-desk.test.ts
