## file

This is a deliberate bridge to two Pi-internal modules, not another MCP implementation. getPackageDir() or the spawner's PI_HOST_PACKAGE_DIR locates the active host package; only dist/extensions/mcp/oauth.js and config.js may be imported. lint/path-contracts.mjs admits this exact pair here and refuses other computed imports. Pi's package exports do not expose these modules, so a normal literal package subpath fails with ERR_PACKAGE_PATH_NOT_EXPORTED. The bridge validates store, backend locking, refresh locking, auth provider and config exports without reading credentials; missing or incompatible APIs yield an unsupported-version refusal. Remove this bridge when upstream exports these APIs publicly.
Coupled: lint/path-contracts.mjs, apps/agent-workplace/src/backend/integrations/mcp-auth.ts
Verify: tests/path-contracts.test.ts, apps/agent-workplace/tests/integrations/mcp-native.test.ts
