## file

The provider intentionally invalidates bad grants; the desk's stronger contract forbids persisting those invalidations. During native withRefreshLock, a private snapshot receives every provider save. After successful token replacement only, native persistent.save runs under the native backend's file lock, conditioned on the current native-decoded state still matching the baseline. Snapshot decoding uses another instance of the same native store with an in-memory backend, not a copy of Pi's JSON/key parsing. A newer login/logout wins; sibling accounts and coexisting legacy URL records remain under Pi's ownership.

File-lock contention retries the already-issued replacement for five seconds while retaining the refresh lock. It never repeats the token exchange to recover a failed save. A persistence failure is distinguished from OAuth rejection; neither forwards native credential diagnostics. Forced process death after remote rotation is not covered by this wrapper; native persistence and lock implementations remain dependencies, not locally proved guarantees.

Settings uses the native backend lock with a read-only store view, so it can read legacy state without claiming it or refreshing. Missing auth files remain absent; unreadable ones produce a checking error. getAgentDir() normalizes the Pi directory. Selection deliberately ignores projects; one native global definition supplies endpoint, enabled state and OAuth settings. Literal client secrets are supported; dynamically resolved secrets fail safely rather than being sent under a different identity.
Coupled: apps/agent-workplace/src/backend/integrations/pi-mcp.ts, apps/agent-workplace/src/backend/integrations/mcp-connector.ts
Verify: apps/agent-workplace/tests/integrations/mcp-native.test.ts
