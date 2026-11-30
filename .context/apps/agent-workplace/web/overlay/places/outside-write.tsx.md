## file

Ignore a late write-description result after decline, and after a newer ask has started. A generation on the request, not only the phase, decides that: cancel and a new ask both retire the older request. An already-sending write is not retired. Focus the safe confirmation action and restore its connected trigger when the confirmation closes.
Why: a stale response must not reopen a declined write, and removing the confirmation must not leave focus on a removed control.

## symbol:useOutsideWrite

`confirm` passes back the token and the intent exactly as `describeWrite` got them; the gate refuses any other pairing, so the intent must not be rebuilt from the form between asking and confirming (an edited draft would be a different write). A sent entry reaches `chatLines.write` both from the answer and from the gate's announcement; `chatLines` keeps one line per entry.
Coupled: apps/agent-workplace/src/backend/integrations/gate.ts, apps/agent-workplace/web/overlay/interface/chat-lines.ts
Verify: apps/agent-workplace/tests/world-forge.test.ts, apps/agent-workplace/tests/integrations/github.test.ts
