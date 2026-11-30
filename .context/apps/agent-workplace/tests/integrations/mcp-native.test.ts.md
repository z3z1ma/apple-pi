## file

These production-boundary tests call openMcpToolClient and microsoft365Status against temporary config/auth files with intercepted fetch; they never use the operator's grant. The test host is pinned to Pi 1.6.1 even when the repository's general SDK tests use another version. Native-backend fault injection is fixture setup for an actual failed save; assertions concern caller refusal and the surviving credential records, not which helper implements persistence.

A newer-sign-in fixture must be a usable grant, including a future expiry. Assert both preservation on disk and the credential carried by the subsequent tool request. Failed-refresh preservation compares the stored records, not JSON indentation. Native-export inventories do not prove either behavior and are covered only through supported/unsupported host outcomes.
Why: a test that merely observes a preserved token can pass while the connector refuses to use the newer sign-in; a constructor/function inventory can pass while all refresh behavior is broken.
Coupled: apps/agent-workplace/src/backend/integrations/mcp-connector.ts, apps/agent-workplace/src/backend/integrations/mcp-auth.ts, apps/agent-workplace/src/backend/integrations/pi-mcp.ts
Verify: apps/agent-workplace/tests/integrations/mcp-native.test.ts
