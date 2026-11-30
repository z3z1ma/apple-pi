## file

Deferred dependencies position cancellation at token acquisition and connection completion; wait for the explicit acquisition marker before calling close. A late session may be closed idempotently more than once, but it must never dispatch a tool after cancellation. Concurrent calls must succeed before their acquired-session cleanup is asserted, so failing before acquisition cannot satisfy an empty cleanup inventory. Both independent and shared-session implementations may satisfy this public lifecycle contract.

Known-token reflection tests require successful tool/status results and preserve the full nonsecret payload. A refusal is not evidence that a successful response was safely redacted.
Why: negative-only or conditional assertions can turn a broken connection into a passing privacy/cleanup test, and exact close counts unnecessarily prescribe the implementation.
Coupled: apps/agent-workplace/src/backend/integrations/mcp-connector.ts, apps/agent-workplace/src/backend/integrations/mcp-call.ts
Verify: apps/agent-workplace/tests/integrations/mcp-lifecycle.test.ts
